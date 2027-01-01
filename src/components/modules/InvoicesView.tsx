import { Fragment, MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useVirtualWindow, VirtualTableSpacerRow } from '../ui/VirtualRows';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import {
  AlertTriangle,
  Barcode,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileUp,
  History,
  MessageCircle,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  Search,
  Settings2,
  StickyNote,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { cleanPhoneForSave, getCountryPrefix, getDefaultPhonePrefix } from '../../lib/whatsapp';
import { amountToArabicWords } from '../../lib/arabicTafqeet';
import { OperationTimeBadge } from '../OperationTimeBadge';
import {
  clearInvoiceDraft,
  loadInvoiceDraft,
  saveInvoiceDraft,
} from '../../lib/appStability';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';
import {
  detectBelowCostItems,
  detectFutureDateWarning,
  roundMoney,
  safeMul,
  safeSum,
} from '../../lib/accountingMath';
import { setUnsavedDraft } from '../../lib/unsavedDraftGuard';
import { focusAndSelectField, focusErpSelector } from '../../lib/enterKeyNavigation';
import { computeWeightedAverageCost } from '../../lib/weightedAverageCost';
import {
  buildProductSearchIndex,
  matchesProductWordTokens,
  normalizeProductSearchText,
  scoreIndexedProductMatch,
  toUpperEnglishProductName,
} from '../../lib/productSearch';
import {
  resolveLatestSellingPriceBase,
  resolveLatestSellingPriceInCurrency,
} from '../../lib/pricing';

const MAX_INVOICE_ITEMS = 150;

function sanitizeLineQty(raw: unknown, imei?: string | null): number {
  if (imei && String(imei).trim()) return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(999999, Math.max(0.001, Number(n.toFixed(4))));
}
import {
  detectConnectedBixolonPrinter,
  downloadWindowsSilentPrintBridge,
  getSilentPrintTransportStatus,
  loadAutoPrintSettings,
  loadBixolonPreferences,
  pairBixolonPrinterInteractive,
  printInvoiceThermalBixolon,
  probeLocalRawBridgeNow,
  saveBixolonPreferences,
  sendSilentTestPrintToBridge,
  subscribeAutoPrintSettings,
  subscribeBixolonBridgeStatus,
  subscribeBixolonPreferences,
} from '../../lib/bixolonThermalPrinter';
import {
  canRunInvoicesVouchersAutoSendOnThisDevice,
  subscribeDesktopOnlyInvoicesAutoSendSetting,
} from '../../lib/appMode';
import { getPhoneOperationLabel } from '../../lib/syncEngine';
import {
  Account,
  addDaysISO,
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CashboxType,
  CATEGORY_LABELS,
  convertBaseToForeign,
  convertBaseToForeignExact,
  convertToBase,
  convertToBaseExact,
  CURRENCY_NAMES,
  CURRENCY_SYMBOLS,
  CurrencyCode,
  DEBT_CHANNEL_LABELS,
  DEBT_FREQUENCY_LABELS,
  DebtReminderChannel,
  DebtReminderFrequency,
  DEFAULT_CUSTOMER_CATEGORIES,
  DEFAULT_SUPPLIER_CATEGORIES,
  exportToCsv,
  formatExactCost,
  formatMoney,
  getCashboxAccountCode,
  getCashboxByAccountCode,
  getEffectiveRates,
  getEffectiveRatesForDate,
  ImeiRecord,
  INVOICE_TYPE_LABELS,
  Invoice,
  InvoiceItem,
  InvoiceTemplateStyle,
  InvoiceType,
  normalizeExchangeRateValue,
  Party,
  PartyType,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  PRICE_TIER_LABELS,
  PriceTier,
  Product,
  ProductCategory,
  Quotation,
  QuotationStatus,
  resolveCurrencyCreditLimit,
  roundExact,
  sanitizeCreditLimits,
  StaffActionPermissions,
  subscribePinnedTransactionDate,
  todayISO,
  Voucher,
  WAREHOUSE_LABELS,
  WarehouseCode,
  WorkspaceSettings,
} from '../../types/amh';
import {
  computePartyMultiCurrencyStatement,
  formatInvoiceRemainingAccountBalanceLabel,
} from '../../lib/multiCurrencyStatement';
import { compareDocsNewestFirst } from '../../lib/docSorting';
import {
  CameraBarcodeScannerModal,
  ScanDetectionFeedback,
} from '../CameraBarcodeScannerModal';
import {
  InvoiceImportedLinePayload,
  PdfProductImportModal,
} from '../PdfProductImportModal';
import { QuotationsPanel } from '../QuotationsPanel';
import {
  loadPurchaseOrders,
  PurchaseOrder,
  PurchaseOrdersPanel,
} from '../PurchaseOrdersPanel';
import { SearchableSelect, SearchableSelectHandle } from '../SearchableSelect';
import { ContactPickerButton } from '../ContactPickerButton';
import {
  normalizeScannedBarcode,
  playBarcodeBeep,
  useHardwareBarcodeScanner,
} from '../../hooks/useHardwareBarcodeScanner';

interface InvoiceMutationInput {
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  partyId?: string;
  partyName: string;
  partyPhone?: string;
  partyEmail?: string;
  warehouse: WarehouseCode;
  cashbox?: CashboxType;
  paymentAccountCode?: string;
  currency?: CurrencyCode;
  exchangeRate?: number;
  items: InvoiceItem[];
  discount: number;
  taxRate: number;
  paidAmount: number;
  templateStyle?: InvoiceTemplateStyle;
  notes?: string;
  date?: string;
}

interface Props {
  invoices: Invoice[];
  products: Product[];
  parties: Party[];
  accounts?: Account[];
  vouchers?: Voucher[];
  imeis: ImeiRecord[];
  settings: WorkspaceSettings;
  prefillPurchaseProduct?: Product | null;
  onClearPrefill?: () => void;
  onCreateInvoice: (input: InvoiceMutationInput) => Promise<Invoice | null>;
  onUpdateInvoice: (
    existingInvoice: Invoice,
    input: InvoiceMutationInput
  ) => Promise<Invoice | null>;
  onDeleteInvoice: (invoice: Invoice) => Promise<void>;
  onQuickCreateParty: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onUpdateParty?: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onQuickCreateProduct?: (
    input: Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Product | null>;
  onUpdateProduct?: (
    id: string,
    patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onPreviewInvoice: (invoice: Invoice) => void;
  onPrintInvoiceDirect?: (invoice: Invoice) => void;
  onWhatsAppInvoice: (invoice: Invoice, autoTriggered?: boolean) => void;
  onSaveSettings?: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  quickAction?: { kind: InvoiceType; nonce: number } | null;
  openInvoiceAction?: { invoice: Invoice; nonce: number } | null;
  scannedBarcodeAction?: { code: string; kind: 'sale' | 'purchase'; nonce: number } | null;
  quotations?: Quotation[];
  staffPermissions?: StaffActionPermissions;
  onCreateQuotation?: (input: {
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
  onUpdateQuotationStatus?: (
    id: string,
    status: QuotationStatus,
    convertedInvoiceNo?: string
  ) => Promise<void>;
  onDeleteQuotation?: (quotation: Quotation) => Promise<void>;
}

export function InvoicesView({
  invoices,
  products,
  parties,
  accounts = [],
  vouchers = [],
  imeis,
  settings,
  prefillPurchaseProduct,
  onClearPrefill,
  onCreateInvoice,
  onUpdateInvoice,
  onDeleteInvoice,
  onQuickCreateParty,
  onUpdateParty,
  onQuickCreateProduct,
  onUpdateProduct,
  onPreviewInvoice,
  onPrintInvoiceDirect,
  onWhatsAppInvoice,
  onSaveSettings,
  quickAction,
  openInvoiceAction,
  scannedBarcodeAction,
  quotations = [],
  staffPermissions,
  onCreateQuotation,
  onUpdateQuotationStatus,
  onDeleteQuotation,
}: Props) {
  const canDelete = staffPermissions?.canDelete ?? true;
  const canEditPosted = staffPermissions?.canEditPosted ?? true;
  const canViewCost = staffPermissions?.canViewCostAndProfit ?? true;

  const [mode, setMode] = useState<'list' | 'create' | 'quotations' | 'purchase_orders'>('create');
  const poOwnerKey = invoices[0]?.ownerId || parties[0]?.ownerId || products[0]?.ownerId || 'local';
  const [poCount, setPoCount] = useState<number>(() => loadPurchaseOrders(poOwnerKey).length);
  useEffect(() => {
    setPoCount(loadPurchaseOrders(poOwnerKey).length);
  }, [poOwnerKey]);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [deleteConfirmInvoice, setDeleteConfirmInvoice] = useState<Invoice | null>(null);
  const [deletingInvoice, setDeletingInvoice] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    kind: 'success' | 'warning' | 'error';
    text: string;
    showBridgeActions?: boolean;
    fallbackInvoice?: Invoice;
  } | null>(null);
  const [cashCustomerNotice, setCashCustomerNotice] = useState<{
    title: string;
    detail?: string;
  } | null>(null);
  const cashNoticeTimerRef = useRef<number | null>(null);
  const showCashCustomerNotice = (title: string, detail?: string) => {
    setCashCustomerNotice({ title, detail });
    if (cashNoticeTimerRef.current) {
      window.clearTimeout(cashNoticeTimerRef.current);
    }
    cashNoticeTimerRef.current = window.setTimeout(() => {
      setCashCustomerNotice(null);
      cashNoticeTimerRef.current = null;
    }, 4500);
  };
  useEffect(() => {
    return () => {
      if (cashNoticeTimerRef.current) {
        window.clearTimeout(cashNoticeTimerRef.current);
      }
    };
  }, []);
  const [filterType, setFilterType] = useState<'all' | InvoiceType>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const directPrintAfterSaveRef = useRef(false);
  const bixolonThermalAfterSaveRef = useRef(false);
  const invoiceSubmitLockRef = useRef(false);
  const [bixolonTransport, setBixolonTransport] = useState(() => getSilentPrintTransportStatus());
  const [bixolonPrefs, setBixolonPrefs] = useState(() => loadBixolonPreferences());
  const [testingSilentPrint, setTestingSilentPrint] = useState(false);
  const [checkingBridge, setCheckingBridge] = useState(false);
  useEffect(() => {
    const unsubBridge = subscribeBixolonBridgeStatus((st) => setBixolonTransport(st));
    const unsubPrefs = subscribeBixolonPreferences((prefs) => setBixolonPrefs(prefs));
    return () => {
      unsubBridge();
      unsubPrefs();
    };
  }, []);
  const silentBridgeReady =
    bixolonTransport.bridgeAvailable ||
    bixolonTransport.usbConnected ||
    bixolonTransport.serialConnected;
  const [autoPrintOnSave, setAutoPrintOnSave] = useState<boolean>(
    () => loadAutoPrintSettings().autoPrintInvoicesOnSave
  );
  useEffect(() => {
    return subscribeAutoPrintSettings((next) => {
      setAutoPrintOnSave(next.autoPrintInvoicesOnSave);
    });
  }, []);

  const handleDownloadSilentBridge = () => {
    downloadWindowsSilentPrintBridge();
    setActionNotice({
      kind: 'success',
      text: 'تم تحميل AMH-Direct-Print.bat — اضغط عليه مرتين مرة واحدة فقط لتشغيل جسر الطباعة الصامتة مباشرة على BIXOLON SRP-350V بدون نافذة المتصفح أبداً!',
      showBridgeActions: true,
    });
  };

  const handleCheckSilentBridgeConnection = async () => {
    setCheckingBridge(true);
    try {
      const st = await detectConnectedBixolonPrinter();
      setActionNotice({
        kind: st.silentReady ? 'success' : 'warning',
        text: st.message,
        showBridgeActions: !st.silentReady,
      });
    } finally {
      setCheckingBridge(false);
    }
  };

  const handleToggleNeverShowDialog = () => {
    const next = {
      ...bixolonPrefs,
      neverShowBrowserDialog: !bixolonPrefs.neverShowBrowserDialog,
    };
    saveBixolonPreferences(next);
    setBixolonPrefs(next);
    setActionNotice({
      kind: 'success',
      text: next.neverShowBrowserDialog
        ? 'تم تفعيل «منع ظهور نافذة الطابعة نهائياً» — لن تفتح نافذة المتصفح أبداً وسيتطلب الطباعة الصامتة تشغيل الجسر.'
        : 'تم السماح بنافذة المتصفح كبديل احتياطي عند عدم توفر الجسر الصامت.',
      showBridgeActions: !silentBridgeReady,
    });
  };

  const handlePairUsbBixolon = async () => {
    try {
      const st = await pairBixolonPrinterInteractive('webusb');
      setActionNotice({
        kind: st.silentReady ? 'success' : 'warning',
        text: st.message,
        showBridgeActions: !st.silentReady,
      });
    } catch (err) {
      setActionNotice({
        kind: 'warning',
        text: err instanceof Error ? err.message : 'تعذر الاقتران بطابعة USB.',
        showBridgeActions: true,
      });
    }
  };

  const handleRunSilentTestPrint = async () => {
    setTestingSilentPrint(true);
    try {
      const res = await sendSilentTestPrintToBridge(settings.companyName);
      setActionNotice({
        kind: res.ok ? 'success' : 'warning',
        text: res.message,
        showBridgeActions: !res.ok || res.modeUsed === 'auto_driver',
      });
    } finally {
      setTestingSilentPrint(false);
    }
  };

  // Full-Properties Customer / Supplier Add & Edit Modal State
  const [quickPartyOpen, setQuickPartyOpen] = useState(false);
  const [editingPartyTarget, setEditingPartyTarget] = useState<Party | null>(null);
  const [partyManagerOpen, setPartyManagerOpen] = useState(false);
  const [partyManagerSearch, setPartyManagerSearch] = useState('');
  const [partyManagerFilter, setPartyManagerFilter] = useState<'all' | 'customer' | 'supplier'>('all');
  const [qpName, setQpName] = useState('');
  const [qpType, setQpType] = useState<PartyType>('customer');
  const [qpCategory, setQpCategory] = useState('عام');
  const [qpPriceTier, setQpPriceTier] = useState<PriceTier>('retail');
  const [qpPhone, setQpPhone] = useState('');
  const [qpEmail, setQpEmail] = useState('');
  const [qpAddress, setQpAddress] = useState('');
  const [qpCreditLimits, setQpCreditLimits] = useState<Record<CurrencyCode, number>>({
    YER: 0,
    SAR: 0,
    USD: 0,
  });
  const [creditLimitConfirmModal, setCreditLimitConfirmModal] = useState<{
    partyName: string;
    currency: CurrencyCode;
    currentBalance: number;
    invoiceAdded: number;
    projectedBalance: number;
    limit: number;
    overrideDate?: string;
  } | null>(null);
  const [qpOpeningAmounts, setQpOpeningAmounts] = useState<Record<CurrencyCode, number>>({
    YER: 0,
    SAR: 0,
    USD: 0,
  });
  const [qpOpeningDirections, setQpOpeningDirections] = useState<
    Record<CurrencyCode, 'debit' | 'credit'>
  >({
    YER: 'debit',
    SAR: 'debit',
    USD: 'debit',
  });
  const [qpNotes, setQpNotes] = useState('');
  const [qpDebtReminderEnabled, setQpDebtReminderEnabled] = useState(false);
  const [qpDebtReminderFrequency, setQpDebtReminderFrequency] =
    useState<DebtReminderFrequency>('weekly');
  const [qpDebtReminderChannel, setQpDebtReminderChannel] =
    useState<DebtReminderChannel>('whatsapp');
  const [qpDebtReminderNote, setQpDebtReminderNote] = useState('');
  const [qpSaving, setQpSaving] = useState(false);
  const [qpError, setQpError] = useState<string | null>(null);

  // Quick-add Product Modal State (inside Invoices)
  const [quickProductOpen, setQuickProductOpen] = useState(false);
  const [qprName, setQprName] = useState('');
  const [qprSku, setQprSku] = useState('');
  const [qprBarcode, setQprBarcode] = useState('');
  const [qprCategory, setQprCategory] = useState<ProductCategory>('smartphone');
  const [qprBrand, setQprBrand] = useState('');
  const [qprUnit, setQprUnit] = useState('قطعة');
  const [qprCostPrice, setQprCostPrice] = useState<number>(0);
  const [qprRetailPrice, setQprRetailPrice] = useState<number>(0);
  const [qprWholesalePrice, setQprWholesalePrice] = useState<number>(0);
  const [qprStockQty, setQprStockQty] = useState<number>(0);
  const [qprRequiresImei, setQprRequiresImei] = useState(false);
  const [qprAutoInsert, setQprAutoInsert] = useState(true);
  const [qprInsertQty, setQprInsertQty] = useState(1);
  const [qprSaving, setQprSaving] = useState(false);
  const [qprError, setQprError] = useState<string | null>(null);
  const [editProdError, setEditProdError] = useState<string | null>(null);

  // Create / Edit Invoice Form State
  const [invoiceType, setInvoiceType] = useState<InvoiceType>('sale');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const manualPaymentChosenRef = useRef(false);
  const [partyId, setPartyId] = useState('');
  const [partyName, setPartyName] = useState('عميل نقدي');
  const resolveEffectivePartyId = (pId?: string, pName?: string) => {
    const cleanId = String(pId || '').trim();
    if (cleanId) return cleanId;
    const cleanName = String(pName || '').trim().replace(/\s+/g, ' ');
    if (!cleanName || cleanName === 'عميل نقدي' || cleanName === 'مورد نقدي') return '';
    const exactMatch = parties.find(
      (p) => String(p.name || '').trim().replace(/\s+/g, ' ') === cleanName
    );
    return exactMatch?.id || '';
  };
  const isCashWalkInCustomer = (pId?: string, pName?: string) => {
    const cleanName = String(pName || '').trim().replace(/\s+/g, ' ');
    if (cleanName === 'عميل نقدي' || cleanName === 'مورد نقدي') return true;
    return !resolveEffectivePartyId(pId, pName);
  };
  const [partyPhone, setPartyPhone] = useState(() =>
    getDefaultPhonePrefix(settings.whatsappCountryCode)
  );
  const [warehouse, setWarehouse] = useState<WarehouseCode>('main');
  const [cashbox, setCashbox] = useState<CashboxType>('main');
  const [purchasePaymentAccountCode, setPurchasePaymentAccountCode] = useState<string>('');
  const [priceTierOverride, setPriceTierOverride] = useState<
    'auto' | 'retail' | 'semi_wholesale' | 'wholesale' | 'cost'
  >('auto');
  const [invoiceCurrency, setInvoiceCurrency] = useState<CurrencyCode>(settings.baseCurrency);
  const [exchangeRate, setExchangeRate] = useState<number>(1);
  const [exchangeRateDraft, setExchangeRateDraft] = useState<string>('1');
  const [quickUsdDraft, setQuickUsdDraft] = useState<string>('533');
  const [quickSarDraft, setQuickSarDraft] = useState<string>('140');
  const [date, setDate] = useState(todayISO());
  useEffect(() => {
    return subscribePinnedTransactionDate(() => {
      if (!editingInvoice) {
        setDate(todayISO());
      }
    });
  }, [editingInvoice]);
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [discount, setDiscount] = useState(0);
  const [taxRate, setTaxRate] = useState(settings.taxRate);
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [templateStyle, setTemplateStyle] = useState<InvoiceTemplateStyle>(
    settings.invoiceTemplate || 'crystal'
  );
  const [notes, setNotes] = useState('');
  const [autoSendWhatsapp, setAutoSendWhatsapp] = useState(
    () => canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendInvoices ?? true)
  );
  useEffect(() => {
    return subscribeDesktopOnlyInvoicesAutoSendSetting(() => {
      setAutoSendWhatsapp(
        canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendInvoices ?? true)
      );
    });
  }, [settings.whatsappAutoSendInvoices]);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const itemsRef = useRef<InvoiceItem[]>(items);
  itemsRef.current = items;
  const [showAdvancedHeader, setShowAdvancedHeader] = useState(false);
  const [pdfImportOpen, setPdfImportOpen] = useState(false);
  const [expandedItemIdx, setExpandedItemIdx] = useState<number | null>(null);
  const [openNoteItemIdx, setOpenNoteItemIdx] = useState<number | null>(null);
  const [itemOptionDiscount, setItemOptionDiscount] = useState<Record<number, number>>({});
  const [itemCatalogSavedIdx, setItemCatalogSavedIdx] = useState<number | null>(null);
  const [showHiddenCostField, setShowHiddenCostField] = useState(false);
  const [revealedCostRowKey, setRevealedCostRowKey] = useState<string | number | null>(null);
  const [editingCostRowIdx, setEditingCostRowIdx] = useState<number | null>(null);
  const invoiceGridScrollRef = useRef<HTMLDivElement | null>(null);
  const [gridScrollOverflow, setGridScrollOverflow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [autoSavingForNew, setAutoSavingForNew] = useState(false);
  const [keptDataNotice, setKeptDataNotice] = useState<string | null>(null);
  const [autoSavePrompt, setAutoSavePrompt] = useState<{
    savedInvoice: Invoice | null;
    nextType: InvoiceType;
  } | null>(null);

  // Item Adder State
  const [selectedProductId, setSelectedProductId] = useState('');
  const [itemQty, setItemQty] = useState(1);
  const [itemPrice, setItemPrice] = useState(0);
  const itemPriceEditedRef = useRef(false);
  const barcodeBurstRef = useRef<{ lastTs: number; rapidCount: number; lastLen: number }>({
    lastTs: 0,
    rapidCount: 0,
    lastLen: 0,
  });
  const [itemNote, setItemNote] = useState('');
  const [itemImei, setItemImei] = useState('');

  // Onyx Pro Direct Inline Column Search, Barcode & F9 Lookup State
  const [barcodeScanInput, setBarcodeScanInput] = useState('');
  const [newRowBarcodeInput, setNewRowBarcodeInput] = useState('');
  const [autoAddOnBarcodeMatch, setAutoAddOnBarcodeMatch] = useState(true);
  const [scanFeedback, setScanFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [cameraScannerTarget, setCameraScannerTarget] = useState<
    'invoice_pos' | 'item_imei' | 'quick_product_barcode' | 'edit_product_barcode' | null
  >(null);
  // Quick Edit Product & Link Barcode Modals (directly from Sales/Purchase Invoice)
  const [editProdModal, setEditProdModal] = useState<Product | null>(null);
  const [editProdName, setEditProdName] = useState('');
  const [editProdBarcode, setEditProdBarcode] = useState('');
  const [editProdSku, setEditProdSku] = useState('');
  const [editProdCost, setEditProdCost] = useState(0);
  const [editProdRetail, setEditProdRetail] = useState(0);
  const [editProdSemiWholesale, setEditProdSemiWholesale] = useState(0);
  const [editProdWholesale, setEditProdWholesale] = useState(0);
  const [editProdMinStock, setEditProdMinStock] = useState(2);
  const [savingEditProd, setSavingEditProd] = useState(false);

  const [linkBarcodeModal, setLinkBarcodeModal] = useState<{ barcode: string } | null>(null);
  const [linkBarcodeTargetProdId, setLinkBarcodeTargetProdId] = useState('');
  const [linkingBarcode, setLinkingBarcode] = useState(false);
  const [inlineItemMenuOpen, setInlineItemMenuOpen] = useState(false);
  const [highlightedProdIdx, setHighlightedProdIdx] = useState(0);
  // Direct inline search & barcode edit inside any existing invoice row column
  const [editingRowIdx, setEditingRowIdx] = useState<number | null>(null);
  const [rowSearchQuery, setRowSearchQuery] = useState('');
  const [rowHighlightIdx, setRowHighlightIdx] = useState(0);
  const [editingBarcodeRowIdx, setEditingBarcodeRowIdx] = useState<number | null>(null);
  const [rowBarcodeQuery, setRowBarcodeQuery] = useState('');
  // Onyx Pro F9 / Enter Dedicated Product Search & Selection Modal Window
  const [onyxPickerModal, setOnyxPickerModal] = useState<{
    targetRowIdx: number | 'new';
  } | null>(null);
  const [onyxModalQuery, setOnyxModalQuery] = useState('');
  const [onyxModalCategory, setOnyxModalCategory] = useState<'all' | ProductCategory>('all');
  const [onyxModalInStockOnly, setOnyxModalInStockOnly] = useState(false);
  const [onyxModalHighlightIdx, setOnyxModalHighlightIdx] = useState(0);
  const [onyxModalScrollPct, setOnyxModalScrollPct] = useState(0);
  const onyxPickerScrollRef = useRef<HTMLDivElement | null>(null);
  const [saveDateConfirmOpen, setSaveDateConfirmOpen] = useState(false);
  const [saveDateDraft, setSaveDateDraft] = useState(() => todayISO());
  const saveDateDayInputRef = useRef<HTMLInputElement | null>(null);
  const [itemSalesHistoryMenu, setItemSalesHistoryMenu] = useState<{
    productId: string;
    productName: string;
    sku?: string;
    targetRowIdx: number | 'new' | null;
    x: number;
    y: number;
  } | null>(null);
  // Negative-Stock Quick Product Import Prompt & Compact Modal
  const [negStockPrompt, setNegStockPrompt] = useState<{
    product: Product;
    qtyNeeded: number;
    saleUnitPrice: number;
    imei?: string;
    imeiId?: string;
    note?: string;
    insertTargetRowIdx?: number;
  } | null>(null);
  const [quickImportModal, setQuickImportModal] = useState<{
    product: Product;
    supplierId: string;
    date: string;
    qty: number;
    unitPrice: number;
    currency: CurrencyCode;
    paymentMethod: PaymentMethod;
    saleUnitPrice: number;
    imei?: string;
    imeiId?: string;
    note?: string;
    insertTargetRowIdx?: number;
  } | null>(null);
  const [savingQuickImport, setSavingQuickImport] = useState(false);

  useMobileBackHandler(Boolean(creditLimitConfirmModal), () => setCreditLimitConfirmModal(null), 55);
  useMobileBackHandler(Boolean(negStockPrompt), () => setNegStockPrompt(null), 41);
  useMobileBackHandler(Boolean(quickImportModal), () => setQuickImportModal(null), 42);
  useMobileBackHandler(Boolean(itemSalesHistoryMenu), () => setItemSalesHistoryMenu(null), 39);
  useMobileBackHandler(saveDateConfirmOpen, () => {
    bixolonThermalAfterSaveRef.current = false;
    directPrintAfterSaveRef.current = false;
    setSaveDateConfirmOpen(false);
  }, 38);
  useMobileBackHandler(inlineItemMenuOpen, () => setInlineItemMenuOpen(false), 35);
  useMobileBackHandler(editingRowIdx !== null, () => setEditingRowIdx(null), 35);
  useMobileBackHandler(editingBarcodeRowIdx !== null, () => setEditingBarcodeRowIdx(null), 35);
  useMobileBackHandler(Boolean(cameraScannerTarget), () => setCameraScannerTarget(null), 26);
  useMobileBackHandler(Boolean(linkBarcodeModal), () => setLinkBarcodeModal(null), 24);
  useMobileBackHandler(Boolean(onyxPickerModal), () => setOnyxPickerModal(null), 22);
  useMobileBackHandler(Boolean(editProdModal), () => setEditProdModal(null), 22);
  useMobileBackHandler(Boolean(autoSavePrompt), () => setAutoSavePrompt(null), 22);
  useMobileBackHandler(quickProductOpen, () => setQuickProductOpen(false), 20);
  useMobileBackHandler(quickPartyOpen || Boolean(editingPartyTarget), () => {
    setQuickPartyOpen(false);
    setEditingPartyTarget(null);
  }, 20);
  useMobileBackHandler(partyManagerOpen, () => setPartyManagerOpen(false), 18);
  useMobileBackHandler(pdfImportOpen, () => setPdfImportOpen(false), 18);
  useMobileBackHandler(mode === 'quotations', () => setMode('list'), 9);
  useMobileBackHandler(mode === 'purchase_orders', () => setMode('list'), 9);
  useMobileBackHandler(mode === 'list', () => setMode('create'), 7);
  const onyxModalSearchRef = useRef<HTMLInputElement | null>(null);
  const partySelectRef = useRef<SearchableSelectHandle | null>(null);
  const currencySelectRef = useRef<HTMLSelectElement | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const newRowBarcodeRef = useRef<HTMLInputElement | null>(null);
  const newRowQtyRef = useRef<HTMLInputElement | null>(null);
  const newRowPriceRef = useRef<HTMLInputElement | null>(null);
  const newRowNoteRef = useRef<HTMLInputElement | null>(null);
  const inlineItemContainerRef = useRef<HTMLDivElement | null>(null);
  const activeRowSearchRef = useRef<HTMLDivElement | null>(null);

  const focusPartySelector = (openDropdown = true) => {
    window.setTimeout(() => {
      if (openDropdown) {
        partySelectRef.current?.openAndFocus();
      } else {
        partySelectRef.current?.focusTrigger();
      }
    }, 65);
  };

  const focusCurrencySelector = () => {
    window.setTimeout(() => {
      const el = currencySelectRef.current;
      if (!el) return;
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      el.focus();
    }, 20);
  };

  const isHardwareScanBurst = (nextVal: string): boolean => {
    const trimmedLen = nextVal.trim().length;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = barcodeBurstRef.current;
    const deltaMs = now - prev.lastTs;
    const lenDiff = nextVal.length - prev.lastLen;
    if (trimmedLen === 0) {
      barcodeBurstRef.current = { lastTs: now, rapidCount: 0, lastLen: 0 };
      return false;
    }
    const nextRapidCount =
      lenDiff >= 4 && prev.lastLen === 0
        ? trimmedLen
        : lenDiff > 0 && deltaMs > 0 && deltaMs <= 70
        ? prev.rapidCount + lenDiff
        : 1;
    barcodeBurstRef.current = {
      lastTs: now,
      rapidCount: nextRapidCount,
      lastLen: nextVal.length,
    };
    return trimmedLen >= 4 && nextRapidCount >= 4;
  };

  const resetDraftEntry = () => {
    setSelectedProductId('');
    setItemQty(1);
    setItemPrice(0);
    itemPriceEditedRef.current = false;
    barcodeBurstRef.current = { lastTs: 0, rapidCount: 0, lastLen: 0 };
    setItemImei('');
    setItemNote('');
    setBarcodeScanInput('');
    setNewRowBarcodeInput('');
    setInlineItemMenuOpen(false);
    setHighlightedProdIdx(0);
  };

  const focusProductEntry = () => {
    window.setTimeout(() => {
      const input = barcodeInputRef.current;
      if (!input) return;
      input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      input.focus();
      input.select();
      setInlineItemMenuOpen(false);
      setHighlightedProdIdx(0);
    }, 20);
  };

  const openOnyxPickerModal = (targetRowIdx: number | 'new', initialQuery = '') => {
    setInlineItemMenuOpen(false);
    setEditingRowIdx(null);
    setEditingBarcodeRowIdx(null);
    setOnyxModalQuery(initialQuery);
    setOnyxModalHighlightIdx(0);
    setOnyxModalScrollPct(0);
    setOnyxPickerModal({ targetRowIdx });
    setTimeout(() => {
      onyxModalSearchRef.current?.focus();
      onyxModalSearchRef.current?.select();
    }, 30);
  };

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        inlineItemContainerRef.current &&
        !inlineItemContainerRef.current.contains(e.target as Node)
      ) {
        setInlineItemMenuOpen(false);
      }
      if (
        activeRowSearchRef.current &&
        !activeRowSearchRef.current.contains(e.target as Node)
      ) {
        setEditingRowIdx(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const resetInvoiceFormFresh = (initialType: InvoiceType = 'sale') => {
    setEditingInvoice(null);
    setInvoiceType(initialType);
    manualPaymentChosenRef.current = false;
    setPaymentMethod('cash');
    setPartyId('');
    setPartyName(
      initialType === 'purchase' || initialType === 'purchase_return' ? 'مورد نقدي' : 'عميل نقدي'
    );
    setPartyPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
    setWarehouse('main');
    setCashbox('main');
    setPurchasePaymentAccountCode('');
    setPriceTierOverride('auto');
    setTaxRate(settings.taxRate);
    setTemplateStyle(settings.invoiceTemplate || 'crystal');
    setInvoiceCurrency(settings.baseCurrency);
    setExchangeRate(1);
    setDate(todayISO());
    setDiscountMode('amount');
    setDiscountPercent(0);
    setDiscount(0);
    setPaidAmount('');
    setNotes('');
    setItems([]);
    setSelectedProductId('');
    setItemQty(1);
    setItemPrice(0);
    itemPriceEditedRef.current = false;
    barcodeBurstRef.current = { lastTs: 0, rapidCount: 0, lastLen: 0 };
    setItemImei('');
    setItemNote('');
    setBarcodeScanInput('');
    setNewRowBarcodeInput('');
    setInlineItemMenuOpen(false);
    setExpandedItemIdx(null);
    setOpenNoteItemIdx(null);
    setItemOptionDiscount({});
    setRevealedCostRowKey(null);
    setEditingCostRowIdx(null);
    setEditingRowIdx(null);
    setEditingBarcodeRowIdx(null);
    setScanFeedback(null);
    setAutoSendWhatsapp(
      canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendInvoices ?? true)
    );
    setHasUnsavedChanges(false);
    setKeptDataNotice(null);
    clearInvoiceDraft(settings.ownerId || 'default');
    setMode('create');
    focusPartySelector(true);
  };

  // Restore any unfinished invoice draft automatically when returning from background / reload
  const draftRestoredRef = useRef(false);
  useEffect(() => {
    if (draftRestoredRef.current) return;
    draftRestoredRef.current = true;
    if (quickAction || prefillPurchaseProduct) return;
    const saved = loadInvoiceDraft(settings.ownerId || 'default');
    if (!saved || saved.mode !== 'create') {
      if (!scannedBarcodeAction?.code) {
        focusPartySelector(true);
      }
      return;
    }
    setInvoiceType(saved.invoiceType);
    const savedIsCashWalkIn = isCashWalkInCustomer(saved.partyId, saved.partyName);
    setPaymentMethod(
      savedIsCashWalkIn && saved.paymentMethod !== 'card' ? 'cash' : saved.paymentMethod
    );
    manualPaymentChosenRef.current = !savedIsCashWalkIn;
    setPartyId(saved.partyId);
    setPartyName(saved.partyName || 'عميل نقدي');
    setPartyPhone(saved.partyPhone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setWarehouse('main');
    setCashbox(saved.cashbox);
    const restoredCur = saved.currency || settings.baseCurrency;
    setInvoiceCurrency(restoredCur);
    setExchangeRate(
      restoredCur === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(saved.exchangeRate, restoredCur, settings.baseCurrency)
    );
    if (saved.date) setDate(saved.date);
    setDiscount(saved.discount || 0);
    setTaxRate(saved.taxRate ?? settings.taxRate);
    setPaidAmount(saved.paidAmount > 0 ? String(saved.paidAmount) : '');
    setNotes(saved.notes || '');
    setItems(saved.items || []);
    setMode('create');
    if (saved.items.length > 0) {
      setKeptDataNotice('تم استرجاع فاتورتك المفتوحة تلقائياً كما تركتها قبل الخروج.');
    } else if (saved.invoiceType === 'sale' && !saved.partyId && !scannedBarcodeAction?.code) {
      focusPartySelector(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode === 'list' && !editingInvoice && !hasUnsavedChanges) {
      setInvoiceCurrency(settings.baseCurrency);
      setExchangeRate(1);
    }
  }, [settings.baseCurrency, mode, editingInvoice, hasUnsavedChanges]);

  // Continuously persist open new-invoice draft so switching apps never loses progress
  useEffect(() => {
    const draftOwner = settings.ownerId || 'default';
    if (mode !== 'create' || editingInvoice) {
      if (mode === 'list') {
        clearInvoiceDraft(draftOwner);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      saveInvoiceDraft(draftOwner, {
        mode: 'create',
        invoiceType,
        paymentMethod,
        partyId,
        partyName,
        partyPhone,
        warehouse,
        cashbox,
        currency: invoiceCurrency,
        exchangeRate,
        date,
        discount,
        taxRate,
        paidAmount: Number(paidAmount) || 0,
        notes,
        items,
        savedAt: Date.now(),
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    settings.ownerId,
    mode,
    editingInvoice,
    invoiceType,
    paymentMethod,
    partyId,
    partyName,
    partyPhone,
    warehouse,
    cashbox,
    invoiceCurrency,
    exchangeRate,
    date,
    discount,
    taxRate,
    paidAmount,
    notes,
    items,
  ]);

  const buildCurrentPayload = (): InvoiceMutationInput => {
    const resolvedPartyId = resolveEffectivePartyId(partyId, partyName);
    const matchedPartyForPhone = parties.find(
      (p) =>
        p.id === resolvedPartyId ||
        normalizeProductSearchText(p.name) === normalizeProductSearchText(partyName)
    );
    const cleanedPhone =
      cleanPhoneForSave(partyPhone, settings.whatsappCountryCode) ||
      cleanPhoneForSave(matchedPartyForPhone?.phone, settings.whatsappCountryCode);
    const curSubtotal = safeSum(items.map((it) => it.total), 2);
    const curDiscount =
      discountMode === 'percent'
        ? roundMoney((curSubtotal * Math.min(100, Math.max(0, discountPercent))) / 100, 2)
        : Math.min(curSubtotal, Math.max(0, Number(discount) || 0));
    const curTaxable = Math.max(0, roundMoney(curSubtotal - curDiscount, 2));
    const curTax = roundMoney((curTaxable * (Number(taxRate) || 0)) / 100, 2);
    const curGrand = roundMoney(curTaxable + curTax, 2);
    const isCashCustomer = isCashWalkInCustomer(resolvedPartyId, partyName);
    const effectivePaymentMethod: PaymentMethod = isCashCustomer
      ? paymentMethod === 'card'
        ? 'card'
        : 'cash'
      : paymentMethod;
    const effectiveCashbox: CashboxType =
      effectivePaymentMethod === 'card' ? cashbox || 'bank' : cashbox || 'main';
    const isCreditReturn =
      (invoiceType === 'sale_return' || invoiceType === 'purchase_return') &&
      !isCashCustomer &&
      (effectivePaymentMethod === 'credit' || effectivePaymentMethod === 'installment');
    const curPaid = isCashCustomer
      ? curGrand
      : isCreditReturn
      ? 0
      : paidAmount === ''
      ? effectivePaymentMethod === 'credit'
        ? 0
        : curGrand
      : Math.min(curGrand, Math.max(0, Number(paidAmount) || 0));

    const syncedItems =
      invoiceType === 'sale' || invoiceType === 'sale_return'
        ? items.map((it) => {
            if (Number(it.costPrice) > 0) {
              return { ...it, costPrice: roundExact(Number(it.costPrice), 6) };
            }
            const p = products.find((prod) => prod.id === it.productId);
            return p && Number(p.costPrice) > 0
              ? { ...it, costPrice: roundExact(Number(p.costPrice), 6) }
              : it;
          })
        : items;

    return {
      invoiceType,
      paymentMethod: effectivePaymentMethod,
      partyId: resolvedPartyId || undefined,
      partyName:
        partyName ||
        (invoiceType === 'purchase' || invoiceType === 'purchase_return'
          ? 'مورد نقدي'
          : 'عميل نقدي'),
      partyPhone: cleanedPhone || undefined,
      warehouse,
      cashbox: effectiveCashbox,
      ...(invoiceType === 'purchase' || invoiceType === 'purchase_return'
        ? purchasePaymentAccountCode
          ? { paymentAccountCode: purchasePaymentAccountCode }
          : {}
        : {}),
      currency: invoiceCurrency,
      exchangeRate:
        invoiceCurrency === settings.baseCurrency
          ? 1
          : normalizeExchangeRateValue(exchangeRate, invoiceCurrency, settings.baseCurrency),
      items: syncedItems,
      discount: curDiscount,
      taxRate: Number(taxRate) || 0,
      paidAmount: curPaid,
      templateStyle,
      notes,
      date,
    };
  };

  const startCreateInvoice = async (initialType: InvoiceType = 'sale') => {
    // If already creating/editing an invoice that has unsaved items, auto-save it first then ask whether to clear or keep data
    if (mode === 'create' && hasUnsavedChanges && items.length > 0) {
      setAutoSavingForNew(true);
      setSaving(true);
      setSaveError(null);
      try {
        const payload = buildCurrentPayload();
        const wasCashCustomerSave = isCashWalkInCustomer(payload.partyId, payload.partyName);
        const saved = editingInvoice
          ? await onUpdateInvoice(editingInvoice, payload)
          : await onCreateInvoice(payload);
        if (!saved) {
          setSaveError('لم يتم حفظ الفاتورة تلقائياً — تأكد من تسجيل الدخول وصحة الأصناف.');
          return;
        }
        if (wasCashCustomerSave) {
          showCashCustomerNotice(
            'تنبيه: العميل نقدي',
            `تم حفظ الفاتورة نقداً (${saved.invoiceNo})`
          );
        }
        setHasUnsavedChanges(false);
        setAutoSavePrompt({
          savedInvoice: saved,
          nextType: initialType,
        });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err ?? '');
        let friendlyMsg = 'تعذر حفظ الفاتورة — يرجى المحاولة مرة أخرى.';
        if (rawMsg) {
          try {
            const parsed = JSON.parse(rawMsg) as { error?: string };
            if (parsed?.error) friendlyMsg = parsed.error;
          } catch {
            friendlyMsg = rawMsg;
          }
        }
        setSaveError(friendlyMsg);
      } finally {
        setAutoSavingForNew(false);
        setSaving(false);
      }
      return;
    }

    // If no items yet but user entered customer/notes/discount data, ask whether to clear or keep
    if (
      mode === 'create' &&
      hasUnsavedChanges &&
      (partyId !== '' || notes.trim() !== '' || discount > 0)
    ) {
      setAutoSavePrompt({
        savedInvoice: null,
        nextType: initialType,
      });
      return;
    }

    resetInvoiceFormFresh(initialType);
  };

  const handleConfirmClearForNewInvoice = () => {
    const nextType = autoSavePrompt?.nextType || 'sale';
    setAutoSavePrompt(null);
    resetInvoiceFormFresh(nextType);
  };

  const handleKeepDataForNewInvoice = () => {
    const promptState = autoSavePrompt;
    setAutoSavePrompt(null);
    if (!promptState) return;
    // Detach from editingInvoice so the next save creates a NEW invoice instead of overwriting the auto-saved one
    setEditingInvoice(null);
    setInvoiceType(promptState.nextType);
    setHasUnsavedChanges(items.length > 0);
    setKeptDataNotice(
      promptState.savedInvoice
        ? `تم حفظ الفاتورة السابقة تلقائياً برقم ${promptState.savedInvoice.invoiceNo} — وتم الإبقاء على البيانات الحالية لإنشاء فاتورة جديدة.`
        : 'تم الإبقاء على البيانات الحالية للفاتورة الجديدة.'
    );
    setTimeout(() => barcodeInputRef.current?.focus(), 60);
  };

  useEffect(() => {
    if (!quickAction || quickAction.nonce <= 0) return;
    void startCreateInvoice(quickAction.kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction?.nonce]);

  const startEditInvoice = (inv: Invoice) => {
    setEditingInvoice(inv);
    setInvoiceType(inv.invoiceType);
    manualPaymentChosenRef.current = true;
    setPaymentMethod(inv.paymentMethod);
    setPartyId(inv.partyId || '');
    setPartyName(inv.partyName);
    setPartyPhone(inv.partyPhone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setWarehouse('main');
    setInvoiceCurrency(inv.currency);
    setExchangeRate(
      inv.currency === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(inv.exchangeRate, inv.currency, settings.baseCurrency)
    );
    setDate(inv.date);
    setDiscountMode('amount');
    setDiscountPercent(0);
    setDiscount(inv.discount ?? 0);
    setCashbox(inv.cashbox || (inv.paymentMethod === 'card' ? 'bank' : 'main'));
    if (inv.invoiceType === 'purchase' || inv.invoiceType === 'purchase_return') {
      const invRefSet = new Set(
        [inv.id, inv.invoiceNo, inv.originalNo].map((s) => String(s || '').trim()).filter(Boolean)
      );
      const linkedVch = vouchers.find(
        (v) =>
          v &&
          (v as { isDeleted?: boolean }).isDeleted !== true &&
          v.status !== 'reversed' &&
          v.sourceModule === 'invoice' &&
          invRefSet.has(String(v.sourceRef || '').trim())
      );
      const payLine = linkedVch?.lines?.find((ln) => {
        if (!ln?.accountCode || ln.accountCode === '1301' || ln.accountCode === '2101' || ln.accountCode === '2102') {
          return false;
        }
        return inv.invoiceType === 'purchase' ? Number(ln.credit) > 0 : Number(ln.debit) > 0;
      });
      const defaultCbCode = getCashboxAccountCode(inv.cashbox || (inv.paymentMethod === 'card' ? 'bank' : 'main'));
      setPurchasePaymentAccountCode(
        payLine?.accountCode && payLine.accountCode !== defaultCbCode ? payLine.accountCode : ''
      );
    } else {
      setPurchasePaymentAccountCode('');
    }
    setPriceTierOverride('auto');
    setTaxRate(inv.taxRate ?? settings.taxRate);
    const isEditCreditReturn =
      (inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return') &&
      !isCashWalkInCustomer(inv.partyId, inv.partyName) &&
      (inv.paymentMethod === 'credit' || inv.paymentMethod === 'installment');
    setPaidAmount(isEditCreditReturn ? '0' : String(inv.paidAmount));
    setTemplateStyle(inv.templateStyle || settings.invoiceTemplate || 'crystal');
    setNotes(inv.notes || '');
    setItems(inv.items.map((it) => ({ ...it })));
    resetDraftEntry();
    setScanFeedback(null);
    setAutoSendWhatsapp(false);
    setHasUnsavedChanges(false);
    setKeptDataNotice(null);
    setMode('create');
  };

  useEffect(() => {
    if (!openInvoiceAction?.invoice || !openInvoiceAction.nonce) return;
    startEditInvoice(openInvoiceAction.invoice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openInvoiceAction?.nonce]);

  const handleDuplicateInvoice = (inv: Invoice) => {
    setEditingInvoice(null);
    setInvoiceType(inv.invoiceType);
    const dupIsCash = isCashWalkInCustomer(inv.partyId, inv.partyName);
    manualPaymentChosenRef.current = !dupIsCash;
    setPaymentMethod(dupIsCash && inv.paymentMethod !== 'card' ? 'cash' : inv.paymentMethod);
    setPartyId(inv.partyId || '');
    setPartyName(inv.partyName || 'عميل نقدي');
    setPartyPhone(inv.partyPhone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setWarehouse('main');
    setCashbox(inv.cashbox || (inv.paymentMethod === 'card' ? 'bank' : 'main'));
    setPurchasePaymentAccountCode('');
    setPriceTierOverride('auto');
    const dupCur = inv.currency || settings.baseCurrency;
    setInvoiceCurrency(dupCur);
    setExchangeRate(
      dupCur === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(inv.exchangeRate, dupCur, settings.baseCurrency)
    );
    setDate(todayISO());
    setDiscountMode('amount');
    setDiscountPercent(0);
    setDiscount(inv.discount ?? 0);
    setTaxRate(inv.taxRate ?? settings.taxRate);
    setPaidAmount(!dupIsCash && inv.paymentMethod === 'credit' ? '0' : '');
    setTemplateStyle(inv.templateStyle || settings.invoiceTemplate || 'crystal');
    setNotes(inv.notes || '');
    setItems(
      inv.items.map((it) => {
        const catalogProd = products.find(
          (p) => p.id === it.productId || (it.sku && p.sku === it.sku)
        );
        return {
          ...it,
          costPrice: catalogProd ? Number(catalogProd.costPrice) || 0 : Number(it.costPrice) || 0,
          imei: '',
          imeiId: undefined,
        };
      })
    );
    resetDraftEntry();
    setScanFeedback(null);
    setAutoSendWhatsapp(
      canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendInvoices ?? true)
    );
    setHasUnsavedChanges(true);
    setKeptDataNotice(`تم نسخ بيانات الفاتورة ${inv.invoiceNo} كفاتورة جديدة جاهزة للحفظ.`);
    setMode('create');
  };

  const handleConvertQuotationToInvoice = (q: Quotation) => {
    setEditingInvoice(null);
    setInvoiceType('sale');
    const qIsCash = isCashWalkInCustomer(q.partyId, q.partyName);
    manualPaymentChosenRef.current = !qIsCash;
    setPaymentMethod(qIsCash ? 'cash' : 'credit');
    setPartyId(q.partyId || '');
    setPartyName(q.partyName || 'عميل نقدي');
    setPartyPhone(q.partyPhone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setWarehouse('main');
    setCashbox('main');
    setPurchasePaymentAccountCode('');
    setPriceTierOverride('auto');
    const qCur = q.currency || settings.baseCurrency;
    setInvoiceCurrency(qCur);
    setExchangeRate(
      qCur === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(q.exchangeRate, qCur, settings.baseCurrency)
    );
    setDate(todayISO());
    setDiscountMode('amount');
    setDiscountPercent(0);
    setDiscount(q.discount ?? 0);
    setTaxRate(q.taxRate ?? settings.taxRate);
    setPaidAmount('');
    setTemplateStyle(settings.invoiceTemplate || 'crystal');
    setNotes(
      q.notes
        ? `محوّل من عرض السعر ${q.quotationNo} — ${q.notes}`
        : `محوّل من عرض السعر ${q.quotationNo}`
    );
    setItems(
      q.items.map((it) => {
        const catalogProd = products.find(
          (p) => p.id === it.productId || (it.sku && p.sku === it.sku)
        );
        return {
          ...it,
          costPrice: catalogProd ? Number(catalogProd.costPrice) || 0 : Number(it.costPrice) || 0,
          imei: '',
          imeiId: undefined,
        };
      })
    );
    resetDraftEntry();
    setScanFeedback(null);
    setAutoSendWhatsapp(
      canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendInvoices ?? true)
    );
    setHasUnsavedChanges(true);
    setKeptDataNotice(`تم تحويل عرض السعر ${q.quotationNo} إلى فاتورة مبيعات جاهزة للاعتماد والحفظ.`);
    if (onUpdateQuotationStatus && q.status === 'open') {
      void onUpdateQuotationStatus(q.id, 'converted');
    }
    setMode('create');
  };

  const handleConvertPurchaseOrderToInvoice = (po: PurchaseOrder) => {
    setEditingInvoice(null);
    setInvoiceType('purchase');
    const isCashWalkIn = isCashWalkInCustomer(po.partyId, po.partyName);
    manualPaymentChosenRef.current = !isCashWalkIn;
    setPaymentMethod(isCashWalkIn ? 'cash' : 'credit');
    setPartyId(po.partyId || '');
    setPartyName(po.partyName || 'مورد نقدي');
    setPartyPhone(po.partyPhone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setWarehouse('main');
    setCashbox('main');
    setPurchasePaymentAccountCode('');
    setPriceTierOverride('cost');
    const poCur = po.currency || settings.baseCurrency;
    setInvoiceCurrency(poCur);
    setExchangeRate(
      poCur === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(po.exchangeRate, poCur, settings.baseCurrency)
    );
    setDate(todayISO());
    setDiscountMode('amount');
    setDiscountPercent(0);
    setDiscount(0);
    setTaxRate(settings.taxRate);
    setPaidAmount(isCashWalkIn ? '' : '0');
    setNotes(
      po.notes ? `محوّل من طلب شراء ${po.poNo} — ${po.notes}` : `محوّل من طلب شراء ${po.poNo}`
    );
    setItems(
      po.items.map((it) => ({
        ...it,
        costPrice: Number(it.unitPrice) || 0,
        imei: '',
        imeiId: undefined,
      }))
    );
    resetDraftEntry();
    setScanFeedback(null);
    setHasUnsavedChanges(true);
    setKeptDataNotice(`تم تحويل طلب الشراء ${po.poNo} إلى فاتورة مشتريات — راجع الأسعار والكميات ثم اضغط حفظ.`);
    setMode('create');
  };

  const openQuickPartyModal = (prefillName = '', forceType?: PartyType) => {
    const isPurchase = invoiceType === 'purchase' || invoiceType === 'purchase_return';
    const nextType: PartyType = forceType ?? (isPurchase ? 'supplier' : 'customer');
    const defaultDir: 'debit' | 'credit' = nextType === 'supplier' ? 'credit' : 'debit';
    setEditingPartyTarget(null);
    setQpName(prefillName.trim());
    setQpType(nextType);
    setQpCategory('عام');
    setQpPriceTier('retail');
    setQpPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
    setQpEmail('');
    setQpAddress('');
    setQpCreditLimits({ YER: 0, SAR: 0, USD: 0 });
    setQpOpeningAmounts({ YER: 0, SAR: 0, USD: 0 });
    setQpOpeningDirections({ YER: defaultDir, SAR: defaultDir, USD: defaultDir });
    setQpNotes('');
    setQpDebtReminderEnabled(false);
    setQpDebtReminderFrequency('weekly');
    setQpDebtReminderChannel('whatsapp');
    setQpDebtReminderNote('');
    setQuickPartyOpen(true);
  };

  const openEditPartyModal = (party: Party) => {
    const defaultDir: 'debit' | 'credit' = party.partyType === 'supplier' ? 'credit' : 'debit';
    const baseCur = settings.baseCurrency || 'YER';
    setEditingPartyTarget(party);
    setQpName(party.name);
    setQpType(party.partyType);
    setQpCategory(party.category || 'عام');
    setQpPriceTier(party.priceTier || 'retail');
    setQpPhone(party.phone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setQpEmail(party.email || '');
    setQpAddress(party.address || '');
    setQpCreditLimits({
      YER: resolveCurrencyCreditLimit(party, 'YER', baseCur),
      SAR: resolveCurrencyCreditLimit(party, 'SAR', baseCur),
      USD: resolveCurrencyCreditLimit(party, 'USD', baseCur),
    });

    const stmt = computePartyMultiCurrencyStatement(party, invoices, vouchers, settings, {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties: parties,
    });
    const nextAmts: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const nextDirs: Record<CurrencyCode, 'debit' | 'credit'> = {
      YER: defaultDir,
      SAR: defaultDir,
      USD: defaultDir,
    };
    for (const c of ALL_CURRENCIES) {
      const signedVal =
        party.openingBalances && typeof party.openingBalances === 'object'
          ? Number(party.openingBalances[c]) || 0
          : stmt.currencySummaries.find((s) => s.currency === c)?.openingBalance || 0;
      nextAmts[c] = Number(Math.abs(signedVal).toFixed(2));
      nextDirs[c] = signedVal < 0 ? 'credit' : signedVal > 0 ? 'debit' : defaultDir;
    }
    setQpOpeningAmounts(nextAmts);
    setQpOpeningDirections(nextDirs);
    setQpNotes(party.notes || '');
    setQpDebtReminderEnabled(Boolean(party.debtReminderEnabled));
    setQpDebtReminderFrequency(party.debtReminderFrequency || 'weekly');
    setQpDebtReminderChannel(party.debtReminderChannel || 'whatsapp');
    setQpDebtReminderNote(party.debtReminderNote || '');
    setQpError(null);
    setQuickPartyOpen(true);
  };

  const handleSaveQuickParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qpName.trim()) {
      setQpError('يرجى إدخال اسم العميل أو المورد قبل الحفظ.');
      return;
    }
    for (const c of ALL_CURRENCIES) {
      if ((Number(qpOpeningAmounts[c]) || 0) < 0 || (Number(qpCreditLimits[c]) || 0) < 0) {
        setQpError('الأرصدة الافتتاحية وحدود الائتمان يجب أن تكون قيماً موجبة أو 0.');
        return;
      }
    }
    setQpError(null);
    setQpSaving(true);
    try {
      const cleaned = cleanPhoneForSave(qpPhone, settings.whatsappCountryCode);
      const signedOpeningBalances: Record<CurrencyCode, number> = {
        YER: 0,
        SAR: 0,
        USD: 0,
      };
      for (const c of ALL_CURRENCIES) {
        const absVal = Math.abs(Number(qpOpeningAmounts[c]) || 0);
        signedOpeningBalances[c] =
          absVal === 0 ? 0 : qpOpeningDirections[c] === 'credit' ? -absVal : absVal;
      }
      const baseCur = settings.baseCurrency || 'YER';
      const rates = getEffectiveRates(settings);
      const openingBaseEquivalent = Number(
        ALL_CURRENCIES.reduce((sum, c) => {
          const val = signedOpeningBalances[c];
          if (!val) return sum;
          return sum + (c === baseCur ? val : convertToBase(val, rates[c]));
        }, 0).toFixed(2)
      );
      const chosenCategory = qpCategory.trim() || 'عام';

      if (editingPartyTarget && onUpdateParty) {
        const updatedPreviewParty: Party = {
          ...editingPartyTarget,
          openingBalances: signedOpeningBalances,
        };
        const updatedStmt = computePartyMultiCurrencyStatement(
          updatedPreviewParty,
          invoices,
          vouchers,
          settings,
          { includeInvoiceDetails: false, includeVoucherDetails: false, allParties: parties }
        );
        const recomputedBaseBalance = Number(
          updatedStmt.currencySummaries
            .reduce((sum, s) => {
              if (!s.closingBalance) return sum;
              return (
                sum +
                (s.currency === baseCur
                  ? s.closingBalance
                  : convertToBase(s.closingBalance, rates[s.currency]))
              );
            }, 0)
            .toFixed(2)
        );
        const sanitizedLimits = sanitizeCreditLimits(qpCreditLimits, undefined, baseCur);
        await onUpdateParty(editingPartyTarget.id, {
          name: qpName.trim(),
          partyType: qpType,
          category: chosenCategory,
          phone: cleaned,
          email: qpEmail.trim(),
          address: qpAddress.trim(),
          accountCode: qpType === 'supplier' ? '2101' : '1201',
          priceTier: qpPriceTier,
          creditLimit: sanitizedLimits[baseCur] || 0,
          creditLimits: sanitizedLimits,
          openingBalances: signedOpeningBalances,
          balance: recomputedBaseBalance,
          notes: qpNotes.trim(),
          debtReminderEnabled: qpDebtReminderEnabled,
          debtReminderFrequency: qpDebtReminderEnabled ? qpDebtReminderFrequency : 'none',
          debtReminderChannel: qpDebtReminderChannel,
          debtReminderNote: qpDebtReminderNote.trim(),
        });
        if (partyId === editingPartyTarget.id) {
          setPartyName(qpName.trim());
          setPartyPhone(cleaned || getDefaultPhonePrefix(settings.whatsappCountryCode));
        }
      } else {
        const sanitizedLimits = sanitizeCreditLimits(qpCreditLimits, undefined, baseCur);
        const created = await onQuickCreateParty({
          name: qpName.trim(),
          partyType: qpType,
          category: chosenCategory,
          phone: cleaned,
          email: qpEmail.trim(),
          address: qpAddress.trim(),
          accountCode: qpType === 'supplier' ? '2101' : '1201',
          priceTier: qpPriceTier,
          creditLimit: sanitizedLimits[baseCur] || 0,
          creditLimits: sanitizedLimits,
          loyaltyPoints: 0,
          openingBalances: signedOpeningBalances,
          balance: openingBaseEquivalent,
          notes: qpNotes.trim(),
          debtReminderEnabled: qpDebtReminderEnabled,
          debtReminderFrequency: qpDebtReminderEnabled ? qpDebtReminderFrequency : 'none',
          debtReminderChannel: qpDebtReminderChannel,
          debtReminderNote: qpDebtReminderNote.trim(),
        });
        if (created) {
          setPartyId(created.id);
          setPartyName(created.name);
          setPartyPhone(created.phone || getDefaultPhonePrefix(settings.whatsappCountryCode));
          if (!isCashWalkInCustomer(created.id, created.name)) {
            manualPaymentChosenRef.current = false;
            setPaymentMethod('credit');
            setPaidAmount('0');
          }
        }
      }
      setQuickPartyOpen(false);
      setEditingPartyTarget(null);
      if (!editingPartyTarget) {
        focusCurrencySelector();
      }
    } finally {
      setQpSaving(false);
    }
  };

  // Keep default tax rate synced with workspace settings when not editing an invoice
  useEffect(() => {
    if (mode === 'list' && !editingInvoice) {
      setTaxRate(settings.taxRate);
    }
  }, [settings.taxRate, mode, editingInvoice]);

  // Handle quick reorder prefill from Low-Stock Alerts
  useEffect(() => {
    if (prefillPurchaseProduct) {
      setEditingInvoice(null);
      setMode('create');
      setInvoiceType('purchase');
      setInvoiceCurrency(settings.baseCurrency);
      setExchangeRate(1);
      setTaxRate(settings.taxRate);
      setAutoSendWhatsapp(
        canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendInvoices ?? true)
      );
      setWarehouse('main');
      const sup = parties.find((p) => p.id === prefillPurchaseProduct.supplierId);
      setPartyId(sup?.id || '');
      setPartyName(sup?.name || prefillPurchaseProduct.supplierName || 'مورد عام');
      setPartyPhone(sup?.phone || getDefaultPhonePrefix(settings.whatsappCountryCode));
      const reorderQty = Math.max(5, prefillPurchaseProduct.minStock * 2 - prefillPurchaseProduct.stockQty);
      setItems([
        {
          productId: prefillPurchaseProduct.id,
          name: prefillPurchaseProduct.name,
          sku: prefillPurchaseProduct.sku,
          qty: reorderQty,
          unitPrice: prefillPurchaseProduct.costPrice,
          costPrice: prefillPurchaseProduct.costPrice,
          imei: '',
          total: Number((reorderQty * prefillPurchaseProduct.costPrice).toFixed(2)),
        },
      ]);
      setNotes(`أمر شراء لتعويض نقص المخزون — ${prefillPurchaseProduct.name}`);
      onClearPrefill?.();
    }
  }, [
    prefillPurchaseProduct,
    parties,
    onClearPrefill,
    settings.baseCurrency,
    settings.taxRate,
    settings.whatsappAutoSendInvoices,
    settings.whatsappCountryCode,
  ]);

  const selectedParty = useMemo(
    () => parties.find((p) => p.id === partyId) || null,
    [parties, partyId]
  );

  const selectedPartyCurrencyCreditSummary = useMemo(() => {
    if (!selectedParty) return null;
    const baseCur = settings.baseCurrency || 'YER';
    const limit = resolveCurrencyCreditLimit(selectedParty, invoiceCurrency, baseCur);
    const stmt = computePartyMultiCurrencyStatement(selectedParty, invoices, vouchers, settings, {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      currencyFilter: invoiceCurrency,
      allParties: parties,
    });
    const currentBalance =
      stmt.currencySummaries.find((s) => s.currency === invoiceCurrency)?.closingBalance ?? 0;
    return {
      limit,
      currentBalance,
      currency: invoiceCurrency,
    };
  }, [selectedParty, invoiceCurrency, invoices, vouchers, parties, settings]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  const availableImeisForSelected = useMemo(() => {
    if (!selectedProduct) return [];
    const usedImeis = new Set(
      items.map((it) => String(it?.imei || '').trim().toLowerCase()).filter(Boolean)
    );
    const expectedStatus = invoiceType === 'sale_return' ? 'sold' : 'in_stock';
    return imeis.filter((r) => {
      if ((r as { isDeleted?: boolean }).isDeleted === true) return false;
      if (r.productId !== selectedProduct.id) return false;
      if (r.status !== expectedStatus) return false;
      const normImei = String(r.imei || '').trim().toLowerCase();
      return Boolean(normImei) && !usedImeis.has(normImei);
    });
  }, [imeis, selectedProduct, invoiceType, items]);

  const { rates: effectiveRates, effectiveDate: rateEffectiveDate } = useMemo(
    () => getEffectiveRatesForDate(settings, date),
    [settings, date]
  );

  useEffect(() => {
    setExchangeRateDraft(String(exchangeRate));
  }, [exchangeRate]);

  useEffect(() => {
    const cleanUsd = normalizeExchangeRateValue(effectiveRates.USD, 'USD', settings.baseCurrency);
    const cleanSar = normalizeExchangeRateValue(effectiveRates.SAR, 'SAR', settings.baseCurrency);
    setQuickUsdDraft(String(cleanUsd || 533));
    setQuickSarDraft(String(cleanSar || 140));
    if (!editingInvoice) {
      if (
        invoiceCurrency === 'USD' &&
        (exchangeRate <= 1 || Math.round(exchangeRate) === 526 || (exchangeRate >= 525.5 && exchangeRate <= 527))
      ) {
        setExchangeRate(cleanUsd || 533);
        setExchangeRateDraft(String(cleanUsd || 533));
      } else if (invoiceCurrency === 'SAR' && exchangeRate <= 1) {
        setExchangeRate(cleanSar || 140);
        setExchangeRateDraft(String(cleanSar || 140));
      }
    }
  }, [
    effectiveRates.USD,
    effectiveRates.SAR,
    settings.baseCurrency,
    editingInvoice,
    invoiceCurrency,
    exchangeRate,
  ]);

  const partyOptions = useMemo(() => {
    const isPurchase = invoiceType === 'purchase' || invoiceType === 'purchase_return';
    const rank = (t: Party['partyType']) => {
      if (isPurchase) return t === 'supplier' ? 0 : t === 'both' ? 1 : 2;
      return t === 'customer' ? 0 : t === 'both' ? 1 : 2;
    };
    return [...parties]
      .sort((a, b) => rank(a.partyType) - rank(b.partyType))
      .map((p) => ({
        value: p.id,
        label: p.name,
        subLabel: p.phone || p.email || undefined,
        meta:
          p.partyType === 'supplier'
            ? 'مورد'
            : p.partyType === 'both'
            ? 'عميل ومورد'
            : 'عميل',
        keywords: `${p.name} ${p.phone || ''} ${p.email || ''} ${p.accountCode || ''}`,
      }));
  }, [parties, invoiceType]);

  const sellableProducts = useMemo(
    () => products.filter((p) => p.warehouse !== 'mohsen' && (p as { isDeleted?: boolean }).isDeleted !== true),
    [products]
  );

  const sellableProductIndex = useMemo(
    () => buildProductSearchIndex(sellableProducts),
    [sellableProducts]
  );

  const productOptions = useMemo(
    () =>
      sellableProducts.map((p) => ({
        value: p.id,
        label: p.name,
        subLabel: [p.sku, p.brand, p.supplierName].filter(Boolean).join(' · '),
        meta: `متوفر: ${p.stockQty}`,
        keywords: `${p.name} ${p.sku} ${p.barcode || ''} ${p.brand || ''} ${p.supplierName || ''}`,
      })),
    [sellableProducts]
  );

  const imeiOptions = useMemo(
    () =>
      availableImeisForSelected.map((r) => ({
        value: r.imei,
        label: r.imei,
        subLabel: [r.color, r.storage].filter(Boolean).join(' · ') || undefined,
        keywords: `${r.imei} ${r.imei2 || ''} ${r.color || ''} ${r.storage || ''}`,
      })),
    [availableImeisForSelected]
  );

  const handleChangeInvoiceCurrency = (nextCurrency: CurrencyCode) => {
    const prevRate =
      invoiceCurrency === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(exchangeRate, invoiceCurrency, settings.baseCurrency);
    const nextRate =
      nextCurrency === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(
            effectiveRates[nextCurrency],
            nextCurrency,
            settings.baseCurrency
          );
    const ratio = nextRate > 0 ? prevRate / nextRate : 1;
    const pricePrecision =
      invoiceType === 'purchase' || invoiceType === 'purchase_return' ? 4 : 2;

    setInvoiceCurrency(nextCurrency);
    setExchangeRate(nextRate);
    setExchangeRateDraft(String(nextRate));
    // Scale existing line items, discount amount & paid amount cleanly into the newly chosen currency
    if (items.length > 0 && Number.isFinite(ratio) && ratio > 0) {
      setItems((prev) =>
        prev.map((it) => {
          const newPrice = roundExact(it.unitPrice * ratio, pricePrecision);
          return {
            ...it,
            unitPrice: newPrice,
            total: safeMul(it.qty, newPrice, 2),
          };
        })
      );
    }
    if (itemPrice > 0 && Number.isFinite(ratio) && ratio > 0) {
      setItemPrice(roundExact(itemPrice * ratio, pricePrecision));
    }
    if (discountMode === 'amount' && discount > 0 && Number.isFinite(ratio) && ratio > 0) {
      setDiscount(roundMoney(discount * ratio, 2));
    }
    if (paidAmount.trim() !== '' && Number.isFinite(ratio) && ratio > 0) {
      const numPaid = Number(paidAmount);
      if (Number.isFinite(numPaid) && numPaid > 0) {
        setPaidAmount(String(roundMoney(numPaid * ratio, 2)));
      }
    }
  };

  const computeUnitPriceForProduct = (
    prod: Product,
    overrideTier?: 'auto' | 'retail' | 'semi_wholesale' | 'wholesale' | 'cost',
    overrideType?: InvoiceType
  ): number => {
    const activeTier = overrideTier ?? priceTierOverride;
    const activeType = overrideType ?? invoiceType;
    let baseUnitPrice = resolveLatestSellingPriceBase(prod, invoices, settings, 'retail');
    if (activeTier === 'cost') {
      baseUnitPrice = prod.costPrice;
    } else if (activeTier === 'wholesale') {
      baseUnitPrice = resolveLatestSellingPriceBase(prod, invoices, settings, 'wholesale');
    } else if (activeTier === 'semi_wholesale') {
      baseUnitPrice = resolveLatestSellingPriceBase(prod, invoices, settings, 'semi_wholesale');
    } else if (activeTier === 'retail') {
      baseUnitPrice = resolveLatestSellingPriceBase(prod, invoices, settings, 'retail');
    } else if (activeType === 'purchase' || activeType === 'purchase_return') {
      baseUnitPrice = prod.costPrice;
    } else if (selectedParty?.priceTier === 'wholesale') {
      baseUnitPrice = resolveLatestSellingPriceBase(prod, invoices, settings, 'wholesale');
    } else if (selectedParty?.priceTier === 'semi_wholesale') {
      baseUnitPrice = resolveLatestSellingPriceBase(prod, invoices, settings, 'semi_wholesale');
    }
    if (invoiceCurrency === settings.baseCurrency) {
      return activeTier === 'cost' || activeType === 'purchase' || activeType === 'purchase_return'
        ? roundExact(baseUnitPrice, 6)
        : Number(baseUnitPrice.toFixed(2));
    }
    const rate = normalizeExchangeRateValue(exchangeRate, invoiceCurrency, settings.baseCurrency);
    return activeTier === 'cost' || activeType === 'purchase' || activeType === 'purchase_return'
      ? convertBaseToForeignExact(baseUnitPrice, rate, 6)
      : convertBaseToForeign(baseUnitPrice, rate);
  };

  const handleApplyPriceTierToItems = (
    nextTier: 'auto' | 'retail' | 'semi_wholesale' | 'wholesale' | 'cost'
  ) => {
    setPriceTierOverride(nextTier);
    if (selectedProduct) {
      setItemPrice(computeUnitPriceForProduct(selectedProduct, nextTier));
      itemPriceEditedRef.current = false;
    }
    if (items.length > 0) {
      setItems((prev) =>
        prev.map((it) => {
          const prod = products.find((p) => p.id === it.productId);
          if (!prod) return it;
          const nextPrice = computeUnitPriceForProduct(prod, nextTier);
          return {
            ...it,
            unitPrice: nextPrice,
            total: safeMul(it.qty, nextPrice, 2),
          };
        })
      );
      setHasUnsavedChanges(true);
    }
  };

  const handleSelectProduct = (prodId: string) => {
    setSelectedProductId(prodId);
    setItemImei('');
    itemPriceEditedRef.current = false;
    const prod = products.find((p) => p.id === prodId);
    if (!prod) return;
    if (prod.requiresImei) setItemQty(1);
    setItemPrice(computeUnitPriceForProduct(prod));
  };

  const processInvoiceBarcodeScan = (
    rawCode: string,
    silentIfMissing = false
  ): {
    matched: boolean;
    status: 'success' | 'warning' | 'error';
    message: string;
    insertedRowIdx?: number;
    hasImei?: boolean;
  } => {
    const trimmed = normalizeScannedBarcode(rawCode);
    if (!trimmed) return { matched: false, status: 'warning', message: '' };
    const q = trimmed.toLowerCase();

    // 1. Check exact IMEI / Serial match first (ignoring soft-deleted IMEIs)
    const matchedImei = imeis.find(
      (r) =>
        (r as { isDeleted?: boolean }).isDeleted !== true &&
        (String(r?.imei || '').trim().toLowerCase() === q ||
          String(r?.imei2 || '').trim().toLowerCase() === q)
    );
    if (matchedImei) {
      const prod = sellableProducts.find((p) => p.id === matchedImei.productId);
      if (prod) {
        if ((invoiceType === 'sale' || invoiceType === 'purchase_return') && matchedImei.status === 'sold') {
          const msg = `الرقم التسلسلي ${matchedImei.imei} مباع مسبقاً${matchedImei.saleInvoiceNo ? ` في الفاتورة ${matchedImei.saleInvoiceNo}` : ''} ولا يمكن إدراجه.`;
          setScanFeedback({ kind: 'error', message: msg });
          setBarcodeScanInput('');
          barcodeInputRef.current?.focus();
          return { matched: true, status: 'error', message: msg };
        }
        if (invoiceType === 'purchase' && matchedImei.status === 'in_stock') {
          const msg = `الرقم التسلسلي ${matchedImei.imei} مسجل مسبقاً في المخزون ولا يمكن تكراره.`;
          setScanFeedback({ kind: 'error', message: msg });
          setBarcodeScanInput('');
          barcodeInputRef.current?.focus();
          return { matched: true, status: 'error', message: msg };
        }
        const alreadyInInvoice = items.some(
          (it) =>
            String(it?.imei || '').trim().toLowerCase() ===
            String(matchedImei.imei || '').trim().toLowerCase()
        );
        if (alreadyInInvoice) {
          const msg = `الرقم التسلسلي ${matchedImei.imei} مضاف مسبقاً في هذه الفاتورة.`;
          setScanFeedback({ kind: 'error', message: msg });
          setBarcodeScanInput('');
          barcodeInputRef.current?.focus();
          return { matched: true, status: 'error', message: msg };
        }
        if (items.length >= MAX_INVOICE_ITEMS) {
          const msg = `تم الوصول للحد الأقصى للأصناف في الفاتورة الواحدة (${MAX_INVOICE_ITEMS} صنفاً).`;
          setScanFeedback({ kind: 'error', message: msg });
          return { matched: true, status: 'error', message: msg };
        }
        const unitPrice = computeUnitPriceForProduct(prod);
        const newItem: InvoiceItem = {
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          qty: 1,
          unitPrice,
          costPrice: prod.costPrice,
          imei: matchedImei.imei,
          imeiId: matchedImei.id,
          total: roundMoney(unitPrice, 2),
        };
        const currentItems = itemsRef.current;
        const resolvedImeiIdx = currentItems.length;
        const dupNow = currentItems.some(
          (it) =>
            String(it?.imei || '').trim().toLowerCase() ===
            String(matchedImei.imei || '').trim().toLowerCase()
        );
        if (!dupNow && currentItems.length < MAX_INVOICE_ITEMS) {
          const nextItems = [...currentItems, newItem];
          itemsRef.current = nextItems;
          setItems(nextItems);
        }
        setHasUnsavedChanges(true);
        const msg = `تمت إضافة الجهاز تلقائياً بالـ IMEI: ${prod.name} (${matchedImei.imei})`;
        setScanFeedback({ kind: 'success', message: msg });
        resetDraftEntry();
        barcodeInputRef.current?.focus();
        return {
          matched: true,
          status: 'success',
          message: msg,
          insertedRowIdx: !dupNow && currentItems.length < MAX_INVOICE_ITEMS ? resolvedImeiIdx : undefined,
          hasImei: true,
        };
      }
      const mohsenImeiProd = products.find(
        (p) => p.id === matchedImei.productId && p.warehouse === 'mohsen'
      );
      if (mohsenImeiProd) {
        const msg = `الجهاز "${mohsenImeiProd.name}" موجود في «مخزن محسن» المستقل (للتحويل فقط ولا يدخل في البيع أو الشراء).`;
        setScanFeedback({ kind: 'error', message: msg });
        barcodeInputRef.current?.select();
        return { matched: false, status: 'warning', message: msg };
      }
    }

    // 2. Check exact product barcode or SKU match in unified main warehouse
    const matchedProd = sellableProducts.find(
      (p) =>
        (String(p?.barcode || '').trim().toLowerCase() === q &&
          String(p?.barcode || '').trim() !== '') ||
        String(p?.sku || '').trim().toLowerCase() === q
    );
    if (!matchedProd) {
      const mohsenOnlyProd = products.find(
        (p) =>
          p.warehouse === 'mohsen' &&
          ((String(p?.barcode || '').trim().toLowerCase() === q &&
            String(p?.barcode || '').trim() !== '') ||
            String(p?.sku || '').trim().toLowerCase() === q)
      );
      if (mohsenOnlyProd) {
        const msg = `الصنف "${mohsenOnlyProd.name}" موجود في «مخزن محسن» المستقل (للتحويل فقط ولا يدخل في البيع أو الشراء).`;
        if (!silentIfMissing) {
          setScanFeedback({ kind: 'error', message: msg });
          barcodeInputRef.current?.select();
        }
        return { matched: false, status: 'warning', message: msg };
      }
    }
    if (matchedProd) {
      const unitPrice = computeUnitPriceForProduct(matchedProd);
      const canMerge = !matchedProd.requiresImei;
      const currentItems = itemsRef.current;
      const existingMatchIdx = canMerge
        ? currentItems.findIndex(
            (it) =>
              it.productId === matchedProd.id &&
              !it.imei &&
              Math.abs((Number(it.unitPrice) || 0) - unitPrice) < 0.0001 &&
              !(it.note || '').trim()
          )
        : -1;
      if (existingMatchIdx < 0 && currentItems.length >= MAX_INVOICE_ITEMS) {
        const msg = `تم الوصول للحد الأقصى للأصناف في الفاتورة الواحدة (${MAX_INVOICE_ITEMS} صنفاً).`;
        setScanFeedback({ kind: 'error', message: msg });
        return { matched: true, status: 'error', message: msg };
      }

      let nextItems: InvoiceItem[];
      let resolvedTargetIdx = existingMatchIdx;
      if (existingMatchIdx >= 0) {
        nextItems = currentItems.map((it, i) => {
          if (i !== existingMatchIdx) return it;
          const nextQty = sanitizeLineQty(it.qty + 1);
          return {
            ...it,
            qty: nextQty,
            total: safeMul(nextQty, it.unitPrice, 2),
          };
        });
      } else {
        resolvedTargetIdx = currentItems.length;
        nextItems = [
          ...currentItems,
          {
            productId: matchedProd.id,
            name: matchedProd.name,
            sku: matchedProd.sku,
            qty: 1,
            unitPrice,
            costPrice: matchedProd.costPrice,
            imei: '',
            total: roundMoney(unitPrice, 2),
          },
        ];
      }
      itemsRef.current = nextItems;
      setItems(nextItems);
      setHasUnsavedChanges(true);

      const totalProductQty = nextItems
        .filter((it) => it.productId === matchedProd.id)
        .reduce((s, it) => s + Number(it.qty || 0), 0);
      const projected = Number(matchedProd.stockQty || 0) - totalProductQty;
      if (invoiceType === 'sale' && (Number(matchedProd.stockQty || 0) <= 0 || projected < 0)) {
        setNegStockPrompt({
          product: matchedProd,
          qtyNeeded: Math.max(1, Math.ceil(Math.abs(projected))),
          saleUnitPrice: unitPrice,
          insertTargetRowIdx: resolvedTargetIdx,
        });
      }

      const msg =
        existingMatchIdx >= 0
          ? `تمت زيادة كمية الصنف تلقائياً: ${matchedProd.name} (+1)`
          : `تمت إضافة الصنف تلقائياً بالباركود: ${matchedProd.name}`;
      setScanFeedback({ kind: 'success', message: msg });
      resetDraftEntry();
      barcodeInputRef.current?.focus();
      return {
        matched: true,
        status: 'success',
        message: msg,
        insertedRowIdx: resolvedTargetIdx,
        hasImei: false,
      };
    }

    const notFoundMsg = `لم يتم العثور على صنف أو IMEI مطابق للرمز "${trimmed}".`;
    if (!silentIfMissing) {
      setScanFeedback({ kind: 'error', message: notFoundMsg });
      barcodeInputRef.current?.select();
    }
    return { matched: false, status: 'warning', message: notFoundMsg };
  };

  const addProductByBarcodeOrImei = (rawCode: string, silentIfMissing = false): boolean => {
    const res = processInvoiceBarcodeScan(rawCode, silentIfMissing);
    if (res.matched || !silentIfMissing) {
      playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
    }
    return res.matched;
  };

  // Pending scanned barcode to apply right after switching into create mode
  const pendingScanCodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (!scannedBarcodeAction?.code) return;
    const cleaned = normalizeScannedBarcode(scannedBarcodeAction.code);
    if (!cleaned) return;
    if (mode !== 'create' || invoiceType !== scannedBarcodeAction.kind) {
      pendingScanCodeRef.current = cleaned;
      resetInvoiceFormFresh(scannedBarcodeAction.kind);
      return;
    }
    const res = processInvoiceBarcodeScan(cleaned, false);
    playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
    if (!res.matched) setBarcodeScanInput(cleaned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannedBarcodeAction?.nonce]);

  useEffect(() => {
    if (mode === 'create' && pendingScanCodeRef.current) {
      const code = pendingScanCodeRef.current;
      pendingScanCodeRef.current = null;
      const res = processInvoiceBarcodeScan(code, false);
      playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
      if (!res.matched) setBarcodeScanInput(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, invoiceType]);

  // Direct USB / Bluetooth HID Hardware Barcode Scanner support inside Invoices
  useHardwareBarcodeScanner({
    enabled:
      !quickPartyOpen &&
      !pdfImportOpen &&
      !cameraScannerTarget &&
      !autoSavePrompt &&
      !onyxPickerModal &&
      !editProdModal &&
      !linkBarcodeModal &&
      !saveDateConfirmOpen &&
      !negStockPrompt &&
      !quickImportModal,
    onScan: (rawCode) => {
      const cleaned = normalizeScannedBarcode(rawCode);
      if (!cleaned) return;
      if (quickProductOpen) {
        setQprBarcode(cleaned);
        playBarcodeBeep('success');
        return;
      }
      if (mode !== 'create') {
        pendingScanCodeRef.current = cleaned;
        resetInvoiceFormFresh('sale');
        return;
      }
      const res = processInvoiceBarcodeScan(cleaned, false);
      playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
      if (!res.matched) {
        setBarcodeScanInput(cleaned);
      }
    },
  });

  const handleInvoiceCameraDetect = (code: string): ScanDetectionFeedback => {
    const trimmed = code.trim();
    if (cameraScannerTarget === 'item_imei') {
      setItemImei(trimmed);
      return {
        status: 'success',
        code: trimmed,
        message: 'تم إدراج الرقم التسلسلي (IMEI) بنجاح',
      };
    }

    if (cameraScannerTarget === 'quick_product_barcode') {
      setQprBarcode(trimmed);
      return {
        status: 'success',
        code: trimmed,
        message: 'تم إدراج الباركود في بطاقة الصنف الجديد',
      };
    }

    if (cameraScannerTarget === 'edit_product_barcode') {
      setEditProdBarcode(trimmed);
      return {
        status: 'success',
        code: trimmed,
        message: 'تم مسح الباركود وإدراجه في بطاقة تعديل الصنف ✓',
      };
    }

    const res = processInvoiceBarcodeScan(trimmed, false);
    if (!res.matched) {
      setBarcodeScanInput(trimmed);
      return {
        status: 'warning',
        code: trimmed,
        message: res.message,
        ...(onQuickCreateProduct
          ? {
              actionLabel: 'إضافة كصنف جديد',
              onAction: () => {
                setCameraScannerTarget(null);
                openQuickProductModal(trimmed);
              },
            }
          : {}),
      };
    }

    return {
      status: res.status,
      code: trimmed,
      message: res.message,
    };
  };

  const handleSelectParty = (id: string) => {
    setPartyId(id);
    setHasUnsavedChanges(true);
    const p = parties.find((x) => x.id === id);
    if (p) {
      setPartyName(p.name);
      setPartyPhone(p.phone || getDefaultPhonePrefix(settings.whatsappCountryCode));
      const pNameNorm = p.name.trim().replace(/\s+/g, ' ');
      if (pNameNorm === 'عميل نقدي' || pNameNorm === 'مورد نقدي') {
        manualPaymentChosenRef.current = false;
        setPaymentMethod('cash');
        setPaidAmount('');
        if (cashbox === 'bank') setCashbox('main');
      } else if (!manualPaymentChosenRef.current && paymentMethod === 'cash') {
        setPaymentMethod('credit');
        setPaidAmount('0');
      }
    } else {
      manualPaymentChosenRef.current = false;
      setPartyName(
        invoiceType === 'purchase' || invoiceType === 'purchase_return' ? 'مورد نقدي' : 'عميل نقدي'
      );
      setPartyPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
      setPaymentMethod('cash');
      setPaidAmount('');
      if (cashbox === 'bank') setCashbox('main');
    }
  };

  const validateDraftOrLineImei = (
    prod: Product,
    cleanImei: string,
    excludeRowIdx?: number
  ): { ok: true; matchedImei?: ImeiRecord } | { ok: false; message: string } => {
    if (!cleanImei) return { ok: true };
    const norm = cleanImei.toLowerCase();
    const dupInInvoice = items.some(
      (it, idx) =>
        idx !== excludeRowIdx &&
        String(it?.imei || '').trim().toLowerCase() === norm
    );
    if (dupInInvoice) {
      return { ok: false, message: `الرقم التسلسلي ${cleanImei} مضاف مسبقاً في هذه الفاتورة.` };
    }
    const matched = imeis.find(
      (r) =>
        (r as { isDeleted?: boolean }).isDeleted !== true &&
        (String(r?.imei || '').trim().toLowerCase() === norm ||
          String(r?.imei2 || '').trim().toLowerCase() === norm)
    );
    if (matched) {
      if ((invoiceType === 'sale' || invoiceType === 'purchase_return') && matched.status === 'sold') {
        return {
          ok: false,
          message: `الرقم التسلسلي ${matched.imei} مباع مسبقاً${matched.saleInvoiceNo ? ` في الفاتورة ${matched.saleInvoiceNo}` : ''} ولا يمكن استخدامه.`,
        };
      }
      if (invoiceType === 'purchase' && matched.status === 'in_stock') {
        return {
          ok: false,
          message: `الرقم التسلسلي ${matched.imei} مسجل مسبقاً في المخزون ولا يمكن تكراره.`,
        };
      }
      if (matched.productId !== prod.id) {
        return {
          ok: false,
          message: `الرقم التسلسلي ${matched.imei} مرتبط بصنف آخر في السجل.`,
        };
      }
    }
    return { ok: true, matchedImei: matched };
  };

  const handleAddItem = () => {
    if (!selectedProduct) return;
    const cleanImei = itemImei.trim();
    const safeQty = sanitizeLineQty(
      itemQty,
      cleanImei || (selectedProduct.requiresImei ? '1' : '')
    );
    if (safeQty <= 0) return;

    const imeiCheck = validateDraftOrLineImei(selectedProduct, cleanImei);
    if (!imeiCheck.ok) {
      setScanFeedback({ kind: 'error', message: imeiCheck.message });
      return;
    }

    const unitPrice = Math.max(0, Number(itemPrice) || 0);
    const cleanNote = itemNote.trim();
    const currentItems = itemsRef.current;

    if (!cleanImei && !selectedProduct.requiresImei && !cleanNote) {
      const existingIdx = currentItems.findIndex(
        (it) =>
          it.productId === selectedProduct.id &&
          !it.imei &&
          Math.abs((Number(it.unitPrice) || 0) - unitPrice) < 0.0001 &&
          !(it.note || '').trim()
      );
      if (existingIdx >= 0) {
        const nextItems = currentItems.map((it, i) => {
          if (i !== existingIdx) return it;
          const nextQty = sanitizeLineQty(it.qty + safeQty);
          return {
            ...it,
            qty: nextQty,
            total: safeMul(nextQty, it.unitPrice, 2),
          };
        });
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHasUnsavedChanges(true);
        if (invoiceType === 'sale') {
          const totalProductQty = nextItems
            .filter((it) => it.productId === selectedProduct.id)
            .reduce((s, it) => s + Number(it.qty || 0), 0);
          const projected = Number(selectedProduct.stockQty || 0) - totalProductQty;
          if (Number(selectedProduct.stockQty || 0) <= 0 || projected < 0) {
            setNegStockPrompt({
              product: selectedProduct,
              qtyNeeded: Math.max(1, Math.ceil(Math.abs(projected))),
              saleUnitPrice: unitPrice,
              insertTargetRowIdx: existingIdx,
            });
          }
        }
        setScanFeedback({
          kind: 'success',
          message: `تمت زيادة كمية الصنف في الفاتورة: ${selectedProduct.name} (+${safeQty})`,
        });
        resetDraftEntry();
        setTimeout(() => focusAndSelectField(barcodeInputRef.current), 40);
        return;
      }
    }

    if (currentItems.length >= MAX_INVOICE_ITEMS) {
      setScanFeedback({
        kind: 'error',
        message: `تم الوصول للحد الأقصى للأصناف في الفاتورة الواحدة (${MAX_INVOICE_ITEMS} صنفاً).`,
      });
      return;
    }

    const newItem: InvoiceItem = {
      productId: selectedProduct.id,
      name: selectedProduct.name,
      sku: selectedProduct.sku,
      qty: safeQty,
      unitPrice,
      costPrice: selectedProduct.costPrice,
      imei: cleanImei,
      imeiId: imeiCheck.matchedImei?.id,
      ...(cleanNote ? { note: cleanNote } : {}),
      total: safeMul(safeQty, unitPrice, 2),
    };
    const nextRowIdx = currentItems.length;
    const nextItems = [...currentItems, newItem];
    itemsRef.current = nextItems;
    setItems(nextItems);
    setHasUnsavedChanges(true);
    setScanFeedback({
      kind: 'success',
      message: `تم إدراج الصنف في الفاتورة: ${selectedProduct.name}`,
    });
    resetDraftEntry();
    // Check if sale causes negative stock and prompt quick product import
    if (invoiceType === 'sale') {
      const totalProductQty = nextItems
        .filter((it) => it.productId === selectedProduct.id)
        .reduce((s, it) => s + Number(it.qty || 0), 0);
      const projected = Number(selectedProduct.stockQty || 0) - totalProductQty;
      if (Number(selectedProduct.stockQty || 0) <= 0 || projected < 0) {
        setNegStockPrompt({
          product: selectedProduct,
          qtyNeeded: Math.max(1, Math.ceil(Math.abs(projected))),
          saleUnitPrice: unitPrice,
          imei: cleanImei,
          imeiId: imeiCheck.matchedImei?.id,
          note: cleanNote,
          insertTargetRowIdx: nextRowIdx,
        });
      }
    }
    setTimeout(() => focusAndSelectField(barcodeInputRef.current), 40);
  };

  const openQuickImportFromNegPrompt = () => {
    if (!negStockPrompt) return;
    const p = negStockPrompt.product;
    const curRate =
      invoiceCurrency === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(exchangeRate, invoiceCurrency, settings.baseCurrency);
    const defaultPurchasePrice =
      invoiceCurrency === settings.baseCurrency
        ? Number((Number(p.costPrice) || 0).toFixed(2))
        : Number(((Number(p.costPrice) || 0) / (curRate > 0 ? curRate : 1)).toFixed(2));
    const matchedSup = parties.find(
      (pt) => pt.name && p.supplierName && pt.name.trim() === p.supplierName.trim()
    );
    setQuickImportModal({
      product: p,
      supplierId: matchedSup?.id || '',
      date: date || todayISO(),
      qty: Math.max(1, negStockPrompt.qtyNeeded),
      unitPrice: defaultPurchasePrice,
      currency: invoiceCurrency,
      paymentMethod: matchedSup ? 'credit' : 'cash',
      saleUnitPrice: negStockPrompt.saleUnitPrice,
      imei: negStockPrompt.imei,
      imeiId: negStockPrompt.imeiId,
      note: negStockPrompt.note,
      insertTargetRowIdx: negStockPrompt.insertTargetRowIdx,
    });
    setNegStockPrompt(null);
  };

  const handleSaveQuickImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickImportModal || savingQuickImport) return;
    const { product: prod, supplierId, date: impDate, qty, unitPrice: impPrice, currency: impCur, paymentMethod: impPay } = quickImportModal;
    const safeQty = Math.max(1, Number(qty) || 1);
    const safePrice = Math.max(0, Number(impPrice) || 0);
    const supParty = supplierId ? parties.find((pt) => pt.id === supplierId) : undefined;
    const isCashSup = !supParty;
    const finalPay: PaymentMethod = isCashSup ? 'cash' : impPay;
    const fxRate =
      impCur === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(
            impCur === invoiceCurrency ? exchangeRate : getEffectiveRatesForDate(settings, impDate).rates[impCur],
            impCur,
            settings.baseCurrency
          );
    const purchaseTotal = Number((safeQty * safePrice).toFixed(2));
    setSavingQuickImport(true);
    try {
      const savedPurchase = await onCreateInvoice({
        invoiceType: 'purchase',
        paymentMethod: finalPay,
        partyId: supParty?.id,
        partyName: supParty?.name || 'مورد نقدي',
        partyPhone: supParty?.phone,
        warehouse: 'main',
        cashbox,
        currency: impCur,
        exchangeRate: fxRate,
        items: [
          {
            productId: prod.id,
            name: prod.name,
            sku: prod.sku,
            qty: safeQty,
            unitPrice: safePrice,
            costPrice: impCur === settings.baseCurrency ? safePrice : convertToBase(safePrice, fxRate),
            imei: '',
            total: purchaseTotal,
          },
        ],
        discount: 0,
        taxRate: 0,
        paidAmount: finalPay === 'credit' ? 0 : purchaseTotal,
        notes: `استيراد سريع لصنف سالب أثناء فاتورة بيع`,
        date: impDate || todayISO(),
      });
      if (savedPurchase) {
        // Ensure product is present in the active sale invoice
        setItems((prev) => {
          const alreadyExists = prev.some((it) => it.productId === prod.id);
          if (alreadyExists) {
            return prev.map((it) =>
              it.productId === prod.id
                ? {
                    ...it,
                    costPrice:
                      impCur === settings.baseCurrency
                        ? safePrice
                        : convertToBase(safePrice, fxRate),
                  }
                : it
            );
          }
          const salePrice =
            quickImportModal.saleUnitPrice > 0
              ? quickImportModal.saleUnitPrice
              : computeUnitPriceForProduct(prod);
          return [
            ...prev,
            {
              productId: prod.id,
              name: prod.name,
              sku: prod.sku,
              qty: safeQty,
              unitPrice: salePrice,
              costPrice:
                impCur === settings.baseCurrency ? safePrice : convertToBase(safePrice, fxRate),
              imei: quickImportModal.imei || '',
              imeiId: quickImportModal.imeiId,
              ...(quickImportModal.note ? { note: quickImportModal.note } : {}),
              total: Number((safeQty * salePrice).toFixed(2)),
            },
          ];
        });
        setHasUnsavedChanges(true);
        setScanFeedback({
          kind: 'success',
          message: `تم استيراد ${safeQty} من «${prod.name}» بنجاح (${savedPurchase.invoiceNo}) وإدراجه في الفاتورة ✓`,
        });
        setQuickImportModal(null);
      } else {
        setScanFeedback({
          kind: 'error',
          message: 'تعذر حفظ فاتورة الاستيراد السريع — تأكد من البيانات وأعد المحاولة.',
        });
      }
    } finally {
      setSavingQuickImport(false);
    }
  };

  const inlineFilteredProducts = useMemo(() => {
    const cleanQ = normalizeProductSearchText(barcodeScanInput);
    if (!cleanQ) return sellableProducts.slice(0, 30);
    const tokens = cleanQ.split(' ').filter(Boolean);
    const scored: { item: Product; score: number }[] = [];
    for (let i = 0; i < sellableProductIndex.length; i++) {
      const score = scoreIndexedProductMatch(sellableProductIndex[i], cleanQ, tokens);
      if (score > 0) scored.push({ item: sellableProductIndex[i].item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 30).map((s) => s.item);
  }, [sellableProducts, sellableProductIndex, barcodeScanInput]);

  const rowFilteredProducts = useMemo(() => {
    const cleanQ = normalizeProductSearchText(rowSearchQuery);
    if (!cleanQ) return sellableProducts.slice(0, 25);
    const tokens = cleanQ.split(' ').filter(Boolean);
    const scored: { item: Product; score: number }[] = [];
    for (let i = 0; i < sellableProductIndex.length; i++) {
      const score = scoreIndexedProductMatch(sellableProductIndex[i], cleanQ, tokens);
      if (score > 0) scored.push({ item: sellableProductIndex[i].item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 25).map((s) => s.item);
  }, [sellableProducts, sellableProductIndex, rowSearchQuery]);

  const handleReplaceRowProduct = (idx: number, prod: Product) => {
    const currentItems = itemsRef.current;
    const targetRow = currentItems[idx];
    if (targetRow && targetRow.productId === prod.id && targetRow.imei) {
      const rowImeiCheck = validateDraftOrLineImei(prod, targetRow.imei, idx);
      if (!rowImeiCheck.ok) {
        setScanFeedback({ kind: 'error', message: rowImeiCheck.message });
        return;
      }
    }
    const unitPrice = computeUnitPriceForProduct(prod);
    const nextItems = currentItems.map((row, i) => {
      if (i !== idx) return row;
      const changingProd = row.productId !== prod.id;
      const nextImei = changingProd ? '' : row.imei;
      const safeQty = sanitizeLineQty(row.qty, nextImei || (prod.requiresImei ? '1' : ''));
      return {
        ...row,
        productId: prod.id,
        name: prod.name,
        sku: prod.sku,
        qty: safeQty,
        unitPrice,
        costPrice: prod.costPrice,
        ...(changingProd ? { imei: '', imeiId: undefined } : {}),
        total: safeMul(safeQty, unitPrice, 2),
      };
    });
    itemsRef.current = nextItems;
    setItems(nextItems);
    if (invoiceType === 'sale') {
      const totalProductQty = nextItems
        .filter((it) => it.productId === prod.id)
        .reduce((s, it) => s + Number(it.qty || 0), 0);
      const projected = Number(prod.stockQty || 0) - totalProductQty;
      if (Number(prod.stockQty || 0) <= 0 || projected < 0) {
        setNegStockPrompt({
          product: prod,
          qtyNeeded: Math.max(1, Math.ceil(Math.abs(projected))),
          saleUnitPrice: unitPrice,
          insertTargetRowIdx: idx,
        });
      }
    }
    setHasUnsavedChanges(true);
    setEditingRowIdx(null);
    setRowSearchQuery('');
    setRowHighlightIdx(0);
    playBarcodeBeep('success');
    // Immediately glide cursor to Quantity (or Price if IMEI-locked) on this row
    const willHaveImei = Boolean(targetRow && targetRow.productId === prod.id && targetRow.imei);
    focusErpSelector(
      willHaveImei
        ? `[data-inv-row="${idx}"][data-inv-col="price"]`
        : `[data-inv-row="${idx}"][data-inv-col="qty"]`,
      document,
      12
    );
  };

  const handleQuickInsertProductFromColumn = (prod: Product) => {
    const unitPrice =
      (itemPriceEditedRef.current || itemPrice > 0) && selectedProductId === prod.id
        ? Math.max(0, Number(itemPrice) || 0)
        : computeUnitPriceForProduct(prod);
    const cleanImei = selectedProductId === prod.id ? itemImei.trim() : '';
    const qtyToInsert = sanitizeLineQty(
      itemQty,
      cleanImei || (prod.requiresImei ? '1' : '')
    );
    const cleanNote = itemNote.trim();

    const quickImeiCheck = cleanImei ? validateDraftOrLineImei(prod, cleanImei) : null;
    if (quickImeiCheck && !quickImeiCheck.ok) {
      setScanFeedback({ kind: 'error', message: quickImeiCheck.message });
      return;
    }

    const currentItems = itemsRef.current;
    if (!cleanImei && !prod.requiresImei && !cleanNote) {
      const existingIdx = currentItems.findIndex(
        (it) =>
          it.productId === prod.id &&
          !it.imei &&
          Math.abs((Number(it.unitPrice) || 0) - unitPrice) < 0.0001 &&
          !(it.note || '').trim()
      );
      if (existingIdx >= 0) {
        const nextItems = currentItems.map((it, i) => {
          if (i !== existingIdx) return it;
          const nextQty = sanitizeLineQty(it.qty + qtyToInsert);
          return {
            ...it,
            qty: nextQty,
            total: safeMul(nextQty, it.unitPrice, 2),
          };
        });
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHasUnsavedChanges(true);
        if (invoiceType === 'sale') {
          const totalProductQty = nextItems
            .filter((it) => it.productId === prod.id)
            .reduce((s, it) => s + Number(it.qty || 0), 0);
          const projected = Number(prod.stockQty || 0) - totalProductQty;
          if (Number(prod.stockQty || 0) <= 0 || projected < 0) {
            setNegStockPrompt({
              product: prod,
              qtyNeeded: Math.max(1, Math.ceil(Math.abs(projected))),
              saleUnitPrice: unitPrice,
              insertTargetRowIdx: existingIdx,
            });
          }
        }
        setScanFeedback({
          kind: 'success',
          message: `تمت زيادة كمية الصنف في الفاتورة: ${prod.name} (+${qtyToInsert})`,
        });
        resetDraftEntry();
        focusErpSelector(`[data-inv-row="${existingIdx}"][data-inv-col="qty"]`, document, 12);
        return;
      }
    }

    if (currentItems.length >= MAX_INVOICE_ITEMS) {
      setScanFeedback({
        kind: 'error',
        message: `تم الوصول للحد الأقصى للأصناف في الفاتورة الواحدة (${MAX_INVOICE_ITEMS} صنفاً).`,
      });
      return;
    }

    const matchedImei = quickImeiCheck?.matchedImei;

    const newItem: InvoiceItem = {
      productId: prod.id,
      name: prod.name,
      sku: prod.sku,
      qty: qtyToInsert,
      unitPrice,
      costPrice: prod.costPrice,
      imei: cleanImei,
      imeiId: matchedImei?.id,
      ...(cleanNote ? { note: cleanNote } : {}),
      total: safeMul(qtyToInsert, unitPrice, 2),
    };
    const nextRowIdx = currentItems.length;
    const nextItems = [...currentItems, newItem];
    itemsRef.current = nextItems;
    setItems(nextItems);
    setHasUnsavedChanges(true);
    setScanFeedback({
      kind: 'success',
      message: `تم إدراج الصنف في الفاتورة: ${prod.name}`,
    });
    if (invoiceType === 'sale') {
      const totalProductQty = nextItems
        .filter((it) => it.productId === prod.id)
        .reduce((s, it) => s + Number(it.qty || 0), 0);
      const projected = Number(prod.stockQty || 0) - totalProductQty;
      if (Number(prod.stockQty || 0) <= 0 || projected < 0) {
        setNegStockPrompt({
          product: prod,
          qtyNeeded: Math.max(1, Math.ceil(Math.abs(projected))),
          saleUnitPrice: unitPrice,
          imei: cleanImei,
          imeiId: matchedImei?.id,
          note: cleanNote,
          insertTargetRowIdx: nextRowIdx,
        });
      }
    }
    resetDraftEntry();
    // Smooth ERP Enter flow: Item Name -> Quantity -> Price -> Notes -> Next Item Name
    focusErpSelector(
      cleanImei
        ? `[data-inv-row="${nextRowIdx}"][data-inv-col="price"]`
        : `[data-inv-row="${nextRowIdx}"][data-inv-col="qty"]`,
      document,
      12
    );
  };

  const handleRowBarcodeCommit = (idx: number, rawCode: string) => {
    const clean = normalizeScannedBarcode(rawCode).toLowerCase();
    setEditingBarcodeRowIdx(null);
    setRowBarcodeQuery('');
    if (!clean) {
      openOnyxPickerModal(idx, '');
      return;
    }
    const matchedProd = sellableProducts.find(
      (p) =>
        (String(p?.barcode || '').trim().toLowerCase() === clean &&
          String(p?.barcode || '').trim() !== '') ||
        String(p?.sku || '').trim().toLowerCase() === clean
    );
    if (matchedProd) {
      handleReplaceRowProduct(idx, matchedProd);
      setScanFeedback({
        kind: 'success',
        message: `تم تحديث الصنف في السطر ${idx + 1}: ${matchedProd.name}`,
      });
    } else {
      openOnyxPickerModal(idx, rawCode.trim());
    }
  };

  const handleNewRowBarcodeEnter = () => {
    const raw = newRowBarcodeInput.trim();
    if (!raw) {
      openOnyxPickerModal('new', '');
      return;
    }
    const res = processInvoiceBarcodeScan(raw, true);
    if (res.matched) {
      playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
      setNewRowBarcodeInput('');
      setBarcodeScanInput('');
      setInlineItemMenuOpen(false);
      if (res.status === 'success' && typeof res.insertedRowIdx === 'number') {
        focusErpSelector(
          res.hasImei
            ? `[data-inv-row="${res.insertedRowIdx}"][data-inv-col="price"]`
            : `[data-inv-row="${res.insertedRowIdx}"][data-inv-col="qty"]`,
          document,
          12
        );
      } else {
        setTimeout(() => newRowBarcodeRef.current?.focus(), 40);
      }
      return;
    }
    // Open Onyx Pro dedicated product search & selection modal pre-filled with the typed code/text
    setNewRowBarcodeInput('');
    openOnyxPickerModal('new', raw);
  };

  const handleColumnItemEnterKey = () => {
    const raw = barcodeScanInput.trim();
    if (!raw) {
      if (selectedProduct) {
        focusAndSelectField(
          newRowQtyRef.current && !newRowQtyRef.current.disabled
            ? newRowQtyRef.current
            : newRowPriceRef.current
        );
        return;
      }
      openOnyxPickerModal('new', '');
      return;
    }

    // 1. Try exact barcode / SKU match -> auto-insert & advance directly to Quantity
    const exactClean = normalizeScannedBarcode(raw).toLowerCase();
    const exactProd = sellableProducts.find(
      (p) =>
        (String(p?.barcode || '').trim().toLowerCase() === exactClean &&
          String(p?.barcode || '').trim() !== '') ||
        String(p?.sku || '').trim().toLowerCase() === exactClean
    );
    if (exactProd) {
      handleQuickInsertProductFromColumn(exactProd);
      playBarcodeBeep('success');
      return;
    }

    const res = processInvoiceBarcodeScan(raw, true);
    if (res.matched) {
      playBarcodeBeep(res.status === 'success' ? 'success' : 'warning');
      setNewRowBarcodeInput('');
      setInlineItemMenuOpen(false);
      if (res.status === 'success' && typeof res.insertedRowIdx === 'number') {
        focusErpSelector(
          res.hasImei
            ? `[data-inv-row="${res.insertedRowIdx}"][data-inv-col="price"]`
            : `[data-inv-row="${res.insertedRowIdx}"][data-inv-col="qty"]`,
          document,
          12
        );
      }
      return;
    }

    // 2. If inline autocomplete list has a highlighted match, auto-insert & advance to Quantity
    if (inlineItemMenuOpen && inlineFilteredProducts.length > 0) {
      const targetProd =
        inlineFilteredProducts[
          Math.min(highlightedProdIdx, Math.max(0, inlineFilteredProducts.length - 1))
        ];
      if (targetProd) {
        handleQuickInsertProductFromColumn(targetProd);
        playBarcodeBeep('success');
        return;
      }
    }

    // 3. Otherwise open the dedicated large Onyx Pro Product Search & Selection Modal pre-filled with the query
    openOnyxPickerModal('new', raw);
  };

  const onyxModalFilteredProducts = useMemo(() => {
    const cleanQ = normalizeProductSearchText(onyxModalQuery);
    if (!cleanQ) {
      return sellableProducts.filter((p) => {
        if (onyxModalCategory !== 'all' && p.category !== onyxModalCategory) return false;
        if (onyxModalInStockOnly && p.stockQty <= 0) return false;
        return true;
      });
    }
    const tokens = cleanQ.split(' ').filter(Boolean);
    const scored: { item: Product; score: number }[] = [];
    for (let i = 0; i < sellableProductIndex.length; i++) {
      const entry = sellableProductIndex[i];
      if (onyxModalCategory !== 'all' && entry.item.category !== onyxModalCategory) continue;
      if (onyxModalInStockOnly && entry.item.stockQty <= 0) continue;
      const score = scoreIndexedProductMatch(entry, cleanQ, tokens);
      if (score > 0) scored.push({ item: entry.item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.item);
  }, [sellableProducts, sellableProductIndex, onyxModalQuery, onyxModalCategory, onyxModalInStockOnly]);

  const handlePickProductFromOnyxModal = (prod: Product) => {
    if (!onyxPickerModal) return;
    const target = onyxPickerModal.targetRowIdx;
    setOnyxPickerModal(null);
    setOnyxModalQuery('');
    if (target === 'new') {
      handleQuickInsertProductFromColumn(prod);
      playBarcodeBeep('success');
    } else {
      handleReplaceRowProduct(target, prod);
    }
  };

  // Authentic Onyx Pro ERP Keyboard Shortcuts (F9 = Product Lookup Window, F10 = Save Invoice, F11 = Save, Post & Print)
  // Always dispatch via a ref updated on every render so F10/F11 NEVER invoke a stale closure with old prices/quantities
  const latestOnyxKeyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  latestOnyxKeyHandlerRef.current = (e: KeyboardEvent) => {
    if (
      quickPartyOpen ||
      partyManagerOpen ||
      quickProductOpen ||
      pdfImportOpen ||
      cameraScannerTarget ||
      editProdModal ||
      linkBarcodeModal ||
      saveDateConfirmOpen ||
      Boolean(itemSalesHistoryMenu)
    ) {
      return;
    }
    if (e.key === 'F9') {
      e.preventDefault();
      openOnyxPickerModal('new', barcodeScanInput || newRowBarcodeInput);
    } else if (e.key === 'F10') {
      e.preventDefault();
      if (!saving && items.length > 0 && !onyxPickerModal) {
        bixolonThermalAfterSaveRef.current = false;
        directPrintAfterSaveRef.current = false;
        openSaveDateConfirmModal();
      }
    } else if (e.key === 'F11') {
      e.preventDefault();
      e.stopPropagation();
      if (!saving && items.length > 0 && !onyxPickerModal) {
        if (onPrintInvoiceDirect) {
          bixolonThermalAfterSaveRef.current = false;
          directPrintAfterSaveRef.current = true;
        } else {
          bixolonThermalAfterSaveRef.current = true;
          directPrintAfterSaveRef.current = false;
        }
        openSaveDateConfirmModal();
      }
    } else if (e.key === 'Insert' && !onyxPickerModal) {
      e.preventDefault();
      newRowBarcodeRef.current?.focus();
    }
  };

  useEffect(() => {
    if (mode !== 'create') return;
    const handleOnyxKeys = (e: KeyboardEvent) => {
      const activeCreateEl = document.querySelector('[data-invoice-create-active="true"]');
      if (!activeCreateEl || activeCreateEl.closest('[aria-hidden="true"]')) return;
      latestOnyxKeyHandlerRef.current(e);
    };
    window.addEventListener('keydown', handleOnyxKeys);
    return () => window.removeEventListener('keydown', handleOnyxKeys);
  }, [mode]);

  const openQuickProductModal = (prefillBarcode = '') => {
    const cleanCode = prefillBarcode.trim();
    const looksLikeProductName = /[\u0600-\u06FF\s]/.test(cleanCode);
    setQprName(looksLikeProductName ? toUpperEnglishProductName(cleanCode) : '');
    setQprSku(!looksLikeProductName && cleanCode ? cleanCode : `SKU-${Date.now().toString().slice(-5)}`);
    setQprBarcode(looksLikeProductName ? '' : cleanCode);
    setQprCategory('smartphone');
    setQprBrand('');
    setQprUnit('قطعة');
    setQprCostPrice(0);
    setQprRetailPrice(0);
    setQprWholesalePrice(0);
    setQprStockQty(invoiceType === 'purchase' ? 0 : 1);
    setQprRequiresImei(false);
    setQprAutoInsert(true);
    setQprInsertQty(1);
    setQprError(null);
    setQuickProductOpen(true);
  };

  const handleQuickCreateProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onQuickCreateProduct) return;
    if (!qprName.trim()) {
      setQprError('يرجى إدخال اسم الصنف / المنتج قبل الحفظ.');
      return;
    }
    if (
      (Number(qprCostPrice) || 0) < 0 ||
      (Number(qprRetailPrice) || 0) < 0 ||
      (Number(qprWholesalePrice) || 0) < 0 ||
      (Number(qprStockQty) || 0) < 0
    ) {
      setQprError('لا يمكن إدخال أسعار أو كميات مخزون سالبة.');
      return;
    }
    const cleanSku = (qprSku.trim() || `SKU-${Date.now().toString().slice(-5)}`).toLowerCase();
    const cleanBarcode = qprBarcode.trim().toLowerCase();
    const dupProd = products.find(
      (p) =>
        (p as { isDeleted?: boolean }).isDeleted !== true &&
        ((cleanBarcode && String(p.barcode || '').trim().toLowerCase() === cleanBarcode) ||
          String(p.sku || '').trim().toLowerCase() === cleanSku)
    );
    if (dupProd) {
      setQprError(
        `الباركود أو الرمز مستخدم مسبقاً للصنف «${dupProd.name}». يرجى تغييره أو البحث عنه وإدراجه مباشرة.`
      );
      return;
    }
    setQprError(null);
    setQprSaving(true);
    try {
      const retail = Math.max(0, Number(qprRetailPrice) || 0);
      const cost = Math.max(0, Number(qprCostPrice) || 0);
      const wholesale = Math.max(0, Number(qprWholesalePrice) || 0) || retail;
      // In purchase invoices when auto-inserting, initial stock must be 0 so saving the purchase invoice doesn't double-count stock!
      const safeInitialStock =
        invoiceType === 'purchase' && qprAutoInsert ? 0 : Math.max(0, Number(qprStockQty) || 0);
      const created = await onQuickCreateProduct({
        name: toUpperEnglishProductName(qprName.trim()),
        sku: qprSku.trim() || `SKU-${Date.now().toString().slice(-5)}`,
        barcode: qprBarcode.trim(),
        category: qprCategory,
        brand: qprBrand.trim(),
        warehouse,
        unit: qprUnit.trim() || 'قطعة',
        supplierId: invoiceType === 'purchase' ? partyId : '',
        supplierName: invoiceType === 'purchase' ? partyName : '',
        requiresImei: qprRequiresImei,
        costPrice: cost,
        retailPrice: retail,
        semiWholesalePrice: retail,
        wholesalePrice: wholesale,
        stockQty: safeInitialStock,
        minStock: 1,
        warrantyMonths: 0,
      });

      if (created) {
        const unitPrice = computeUnitPriceForProduct(created);
        const insertQty = sanitizeLineQty(qprInsertQty, qprRequiresImei ? '1' : '');
        const currentItems = itemsRef.current;
        if (qprAutoInsert && currentItems.length < MAX_INVOICE_ITEMS) {
          const newItem: InvoiceItem = {
            productId: created.id,
            name: created.name,
            sku: created.sku,
            qty: insertQty,
            unitPrice,
            costPrice: created.costPrice,
            imei: '',
            total: safeMul(insertQty, unitPrice, 2),
          };
          const nextItems = [...currentItems, newItem];
          itemsRef.current = nextItems;
          setItems(nextItems);
          setHasUnsavedChanges(true);
          setScanFeedback({
            kind: 'success',
            message: `تمت إضافة الصنف الجديد "${created.name}" وإدراجه في الفاتورة تلقائياً.`,
          });
        } else {
          setSelectedProductId(created.id);
          setItemPrice(unitPrice);
          itemPriceEditedRef.current = false;
          setItemQty(insertQty);
          setItemImei('');
          setScanFeedback({
            kind: qprAutoInsert && currentItems.length >= MAX_INVOICE_ITEMS ? 'error' : 'success',
            message:
              qprAutoInsert && currentItems.length >= MAX_INVOICE_ITEMS
                ? `تم حفظ الصنف "${created.name}" بالمخزون (وصلت الفاتورة للحد الأقصى ${MAX_INVOICE_ITEMS}).`
                : `تم حفظ الصنف الجديد "${created.name}" واختياره في قائمة الإدراج.`,
          });
        }
        setBarcodeScanInput('');
        setQuickProductOpen(false);
      } else {
        setQprError('تعذر حفظ الصنف في قاعدة البيانات المحلية — تأكد من تسجيل الدخول وحاول مرة أخرى.');
      }
    } finally {
      setQprSaving(false);
    }
  };

  const handleUpdateLineQty = (idx: number, nextQty: number) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const safeQty = sanitizeLineQty(nextQty, it.imei);
        return { ...it, qty: safeQty, total: safeMul(safeQty, it.unitPrice, 2) };
      })
    );
    setHasUnsavedChanges(true);
  };

  const handleUpdateLinePrice = (idx: number, nextPrice: number) => {
    const safePrice = Math.max(0, Number(nextPrice) || 0);
    setItems((prev) =>
      prev.map((it, i) =>
        i === idx
          ? { ...it, unitPrice: safePrice, total: safeMul(it.qty, safePrice, 2) }
          : it
      )
    );
    setHasUnsavedChanges(true);
  };

  const handleUpdateLineNote = (idx: number, nextNote: string) => {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, note: nextNote } : it))
    );
    setHasUnsavedChanges(true);
  };

  const handleRemoveLineItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setExpandedItemIdx((prev) => (prev === null ? null : prev === idx ? null : prev > idx ? prev - 1 : prev));
    setOpenNoteItemIdx((prev) => (prev === null ? null : prev === idx ? null : prev > idx ? prev - 1 : prev));
    setEditingRowIdx((prev) => (prev === null ? null : prev === idx ? null : prev > idx ? prev - 1 : prev));
    setEditingBarcodeRowIdx((prev) => (prev === null ? null : prev === idx ? null : prev > idx ? prev - 1 : prev));
    setEditingCostRowIdx((prev) => (prev === null ? null : prev === idx ? null : prev > idx ? prev - 1 : prev));
    setRevealedCostRowKey((prev) =>
      typeof prev === 'number' ? (prev === idx ? null : prev > idx ? prev - 1 : prev) : prev
    );
    setItemOptionDiscount((prev) => {
      const next: Record<number, number> = {};
      for (const [kStr, v] of Object.entries(prev)) {
        const k = Number(kStr);
        if (k < idx) next[k] = v;
        else if (k > idx) next[k - 1] = v;
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const subtotal = useMemo(() => safeSum(items.map((it) => it.total), 2), [items]);
  const effectiveDiscount =
    discountMode === 'percent'
      ? roundMoney((subtotal * Math.min(100, Math.max(0, discountPercent))) / 100, 2)
      : Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const taxable = Math.max(0, roundMoney(subtotal - effectiveDiscount, 2));
  const tax = roundMoney((taxable * (Number(taxRate) || 0)) / 100, 2);
  const grandTotal = roundMoney(taxable + tax, 2);

  // Pre-save anomaly warnings (below-cost sale items & future invoice date)
  const invoicePreSaveWarnings = useMemo(() => {
    if (mode !== 'create') return { belowCost: [], isFuture: false };
    const isFuture = detectFutureDateWarning(date, todayISO());
    const belowCost =
      invoiceType === 'sale'
        ? detectBelowCostItems(
            items,
            invoiceCurrency === settings.baseCurrency ? 1 : Number(exchangeRate) || 1
          )
        : [];
    return { belowCost, isFuture };
  }, [mode, date, invoiceType, items, invoiceCurrency, settings.baseCurrency, exchangeRate]);

  // Protect open unsaved invoice from accidental browser tab close
  useEffect(() => {
    const dirty = mode === 'create' && hasUnsavedChanges && items.length > 0;
    setUnsavedDraft('invoice', dirty ? 'فاتورة قيد الكتابة' : null);
    return () => setUnsavedDraft('invoice', null);
  }, [mode, hasUnsavedChanges, items.length]);

  // Ctrl+S shortcut inside Invoice Create screen
  useEffect(() => {
    if (mode !== 'create') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.code === 'KeyS')) {
        e.preventDefault();
        if (!saving && items.length > 0) {
          bixolonThermalAfterSaveRef.current = false;
          directPrintAfterSaveRef.current = false;
          openSaveDateConfirmModal();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, saving, items.length]);
  const isCurrentCreditReturn =
    (invoiceType === 'sale_return' || invoiceType === 'purchase_return') &&
    !isCashWalkInCustomer(partyId, partyName) &&
    (paymentMethod === 'credit' || paymentMethod === 'installment');
  const effectivePaid = isCurrentCreditReturn
    ? 0
    : paidAmount === ''
    ? paymentMethod === 'credit'
      ? 0
      : grandTotal
    : Math.min(grandTotal, Math.max(0, Number(paidAmount) || 0));

  useEffect(() => {
    if (mode !== 'create') {
      setGridScrollOverflow(false);
      return;
    }
    const checkOverflow = () => {
      const el = invoiceGridScrollRef.current;
      if (!el) return;
      setGridScrollOverflow(el.scrollWidth > el.clientWidth + 4);
    };
    checkOverflow();
    const el = invoiceGridScrollRef.current;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(checkOverflow);
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
    }
    window.addEventListener('resize', checkOverflow);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', checkOverflow);
    };
  }, [mode, items.length, showHiddenCostField, canViewCost, editingInvoice]);

  const scrollInvoiceGridBy = (deltaX: number) => {
    const el = invoiceGridScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaX, behavior: 'smooth' });
  };

  const profitStats = useMemo(() => {
    const rate =
      invoiceCurrency === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(exchangeRate, invoiceCurrency, settings.baseCurrency);
    const invNetFactor = subtotal > 0 ? Math.max(0, taxable / subtotal) : 1;
    const isPurchaseMode = invoiceType === 'purchase' || invoiceType === 'purchase_return';
    const totalCostBase = items.reduce((s, it) => {
      const prodRef = products.find((p) => p.id === it.productId);
      const unitCostBase = isPurchaseMode
        ? convertToBaseExact(Math.max(0, Number(it.unitPrice) || 0) * invNetFactor, rate, 6)
        : Number(it.costPrice) > 0
        ? Number(it.costPrice)
        : Math.max(0, Number(prodRef?.costPrice || 0));
      return s + unitCostBase * Math.max(0, Number(it.qty) || 0);
    }, 0);
    const netRevenueBase = convertToBaseExact(taxable, rate, 6);
    const netProfitBase = roundExact(netRevenueBase - totalCostBase, 6);
    const marginPct =
      netRevenueBase > 0 ? Number(((netProfitBase / netRevenueBase) * 100).toFixed(1)) : 0;
    const belowCostCount = items.filter((it) => {
      const prodRef = products.find((p) => p.id === it.productId);
      const effectiveCost =
        Number(it.costPrice) > 0 ? Number(it.costPrice) : Math.max(0, Number(prodRef?.costPrice || 0));
      const unitBase = convertToBaseExact(it.unitPrice * invNetFactor, rate, 6);
      return !isPurchaseMode && effectiveCost > 0 && unitBase < effectiveCost;
    }).length;
    return {
      totalCostBase: roundExact(totalCostBase, 6),
      netProfitBase,
      marginPct,
      belowCostCount,
    };
  }, [items, products, invoiceType, subtotal, taxable, invoiceCurrency, settings.baseCurrency, exchangeRate]);

  useEffect(() => {
    if (!itemSalesHistoryMenu) return;
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setItemSalesHistoryMenu(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [itemSalesHistoryMenu]);

  const openItemSalesHistoryContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    info: {
      productId: string;
      productName: string;
      sku?: string;
      targetRowIdx: number | 'new' | null;
    }
  ) => {
    if (!info.productId && !String(info.productName || '').trim()) return;
    e.preventDefault();
    e.stopPropagation();
    setItemSalesHistoryMenu({
      ...info,
      x: e.clientX,
      y: e.clientY,
    });
  };

  const itemSalesHistoryRows = useMemo(() => {
    if (!itemSalesHistoryMenu) return [];
    const normTxt = (val?: string) =>
      String(val || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
    const targetId = String(itemSalesHistoryMenu.productId || '').trim();
    const targetSku = normTxt(itemSalesHistoryMenu.sku);
    const targetName = normTxt(itemSalesHistoryMenu.productName);
    const curRate =
      invoiceCurrency === settings.baseCurrency
        ? 1
        : exchangeRate > 0
        ? exchangeRate
        : effectiveRates[invoiceCurrency] || 1;

    const matches: {
      invoiceId: string;
      invoiceNo: string;
      date: string;
      createdAt: string;
      partyId: string;
      partyName: string;
      paymentMethod: PaymentMethod;
      qty: number;
      unitPrice: number;
      currency: CurrencyCode;
      priceInCurrentCurrency: number;
      isCurrentCustomer: boolean;
    }[] = [];

    const sortedSales = invoices
      .filter(
        (inv) =>
          inv.status !== 'cancelled' &&
          inv.invoiceType === 'sale' &&
          (inv as { isDeleted?: boolean }).isDeleted !== true
      )
      .slice()
      .sort((a, b) =>
        compareDocsNewestFirst(
          { date: a.date, createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.invoiceNo },
          { date: b.date, createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.invoiceNo }
        )
      );

    for (const inv of sortedSales) {
      const invRate =
        inv.currency === settings.baseCurrency
          ? 1
          : inv.exchangeRate && inv.exchangeRate > 0
          ? inv.exchangeRate
          : effectiveRates[inv.currency] || 1;

      for (const line of inv.items) {
        const lineId = String(line.productId || '').trim();
        const lineSku = normTxt(line.sku);
        const lineName = normTxt(line.name);
        const isMatch =
          (targetId !== '' && lineId === targetId) ||
          (targetSku !== '' && lineSku === targetSku) ||
          (targetName !== '' && lineName === targetName);
        if (!isMatch) continue;

        const normSelectedPartyName = normTxt(partyName);
        const selectedIsCashWalkIn = isCashWalkInCustomer(partyId, partyName);
        const matchesSelectedCustomer =
          (Boolean(partyId) && inv.partyId === partyId) ||
          (normSelectedPartyName !== '' &&
            (selectedIsCashWalkIn
              ? !inv.partyId && isCashWalkInCustomer(inv.partyId, inv.partyName)
              : normTxt(inv.partyName) === normSelectedPartyName));

        // In return invoices, show ONLY prior sales belonging to the currently selected customer
        if (invoiceType === 'sale_return' && !matchesSelectedCustomer) continue;

        const baseUnit = convertToBase(Number(line.unitPrice) || 0, invRate);
        const priceInCurrentCurrency =
          inv.currency === invoiceCurrency
            ? Number(line.unitPrice) || 0
            : invoiceCurrency === settings.baseCurrency
            ? baseUnit
            : convertBaseToForeign(baseUnit, curRate);

        const isCurrentCustomer =
          (Boolean(partyId) && inv.partyId === partyId) ||
          (normSelectedPartyName !== '' &&
            normTxt(inv.partyName) === normSelectedPartyName &&
            !selectedIsCashWalkIn);

        matches.push({
          invoiceId: inv.id,
          invoiceNo: inv.invoiceNo,
          date: inv.date,
          createdAt: String(inv.createdAt || ''),
          partyId: inv.partyId || '',
          partyName: inv.partyName || 'عميل نقدي',
          paymentMethod: inv.paymentMethod,
          qty: Number(line.qty) || 0,
          unitPrice: Number(line.unitPrice) || 0,
          currency: inv.currency,
          priceInCurrentCurrency: Number(priceInCurrentCurrency.toFixed(2)),
          isCurrentCustomer,
        });
      }
    }

    return matches.slice(0, 60);
  }, [
    itemSalesHistoryMenu,
    invoices,
    invoiceType,
    invoiceCurrency,
    settings.baseCurrency,
    exchangeRate,
    effectiveRates,
    partyId,
    partyName,
  ]);

  const getDaysInMonthForISO = (iso: string) => {
    const [yStr, mStr] = (iso || todayISO()).split('-');
    const y = Number(yStr) || new Date().getFullYear();
    const m = Number(mStr) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  };

  const setDayOfMonthISO = (iso: string, nextDay: number) => {
    const base = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : todayISO();
    const [yStr, mStr] = base.split('-');
    const maxDay = getDaysInMonthForISO(base);
    const clampedDay = Math.min(maxDay, Math.max(1, Math.floor(nextDay) || 1));
    return `${yStr}-${mStr}-${String(clampedDay).padStart(2, '0')}`;
  };

  const formatArabicWeekday = (iso: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleDateString('ar-EG', { weekday: 'long' });
  };

  const openSaveDateConfirmModal = () => {
    if (saving || items.length === 0) return;
    // Reconcile any live price/qty edit before opening the confirmation window
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLInputElement) {
      const rowAttr = activeEl.getAttribute('data-inv-row');
      const colAttr = activeEl.getAttribute('data-inv-col');
      if (rowAttr !== null && (colAttr === 'price' || colAttr === 'qty')) {
        const rIdx = Number(rowAttr);
        const rawVal = String(activeEl.value || '').replace(/,/g, '.').trim();
        const liveNum = rawVal === '' ? NaN : Number(rawVal);
        if (
          Number.isInteger(rIdx) &&
          rIdx >= 0 &&
          rIdx < items.length &&
          Number.isFinite(liveNum)
        ) {
          setItems((prev) =>
            prev.map((it, i) => {
              if (i !== rIdx) return it;
              if (colAttr === 'price') {
                const safePrice = Math.max(0, liveNum);
                return { ...it, unitPrice: safePrice, total: safeMul(it.qty, safePrice, 2) };
              }
              const safeQty = sanitizeLineQty(liveNum, it.imei);
              return { ...it, qty: safeQty, total: safeMul(safeQty, it.unitPrice, 2) };
            })
          );
        }
      }
    }
    setSaveDateDraft(date || todayISO());
    setSaveDateConfirmOpen(true);
    window.setTimeout(() => {
      saveDateDayInputRef.current?.focus();
      saveDateDayInputRef.current?.select();
    }, 30);
  };

  const handleSubmitInvoice = async (overrideDate?: string, bypassCreditLimitCheck?: boolean) => {
    if (saving || invoiceSubmitLockRef.current) return;
    if (items.length === 0) {
      setSaveError('يرجى إضافة صنف واحد على الأقل قبل حفظ الفاتورة.');
      return;
    }

    const effectiveDate = overrideDate || date || todayISO();

    // Reconcile the live value if the user pressed F10 while the cursor is still inside a row's price/qty input
    let finalItems = items;
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLInputElement) {
      const rowAttr = activeEl.getAttribute('data-inv-row');
      const colAttr = activeEl.getAttribute('data-inv-col');
      if (rowAttr !== null && (colAttr === 'price' || colAttr === 'qty')) {
        const rIdx = Number(rowAttr);
        const rawVal = String(activeEl.value || '').replace(/,/g, '.').trim();
        const liveNum = rawVal === '' ? NaN : Number(rawVal);
        if (
          Number.isInteger(rIdx) &&
          rIdx >= 0 &&
          rIdx < finalItems.length &&
          Number.isFinite(liveNum)
        ) {
          finalItems = finalItems.map((it, i) => {
            if (i !== rIdx) return it;
            if (colAttr === 'price') {
              const safePrice = Math.max(0, liveNum);
              return { ...it, unitPrice: safePrice, total: safeMul(it.qty, safePrice, 2) };
            }
            const safeQty = sanitizeLineQty(liveNum, it.imei);
            return { ...it, qty: safeQty, total: safeMul(safeQty, it.unitPrice, 2) };
          });
        }
      }
    }

    if (
      finalItems.some(
        (it) =>
          !Number.isFinite(it.qty) ||
          it.qty <= 0 ||
          !Number.isFinite(it.unitPrice) ||
          it.unitPrice < 0
      )
    ) {
      setSaveError('تأكد من أن كمية كل صنف أكبر من صفر والسعر غير سالب.');
      return;
    }

    const finalSubtotal = safeSum(finalItems.map((it) => it.total), 2);
    const finalDiscount =
      discountMode === 'percent'
        ? roundMoney((finalSubtotal * Math.min(100, Math.max(0, discountPercent))) / 100, 2)
        : Math.min(finalSubtotal, Math.max(0, Number(discount) || 0));
    const finalTaxable = Math.max(0, roundMoney(finalSubtotal - finalDiscount, 2));
    const finalTax = roundMoney((finalTaxable * (Number(taxRate) || 0)) / 100, 2);
    const finalGrandTotal = roundMoney(finalTaxable + finalTax, 2);
    const resolvedPartyId = resolveEffectivePartyId(partyId, partyName);
    const isCashCustomer = isCashWalkInCustomer(resolvedPartyId, partyName);
    const effectivePaymentMethod: PaymentMethod = isCashCustomer
      ? paymentMethod === 'card'
        ? 'card'
        : 'cash'
      : paymentMethod;
    const effectiveCashbox: CashboxType =
      effectivePaymentMethod === 'card' ? cashbox || 'bank' : cashbox || 'main';
    const isCreditReturnSave =
      (invoiceType === 'sale_return' || invoiceType === 'purchase_return') &&
      !isCashCustomer &&
      (effectivePaymentMethod === 'credit' || effectivePaymentMethod === 'installment');
    const finalPaid = isCashCustomer
      ? finalGrandTotal
      : isCreditReturnSave
      ? 0
      : paidAmount === ''
      ? effectivePaymentMethod === 'credit'
        ? 0
        : finalGrandTotal
      : Math.min(finalGrandTotal, Math.max(0, Number(paidAmount) || 0));

    if (isCashCustomer && effectivePaymentMethod !== paymentMethod) {
      setPaymentMethod(effectivePaymentMethod);
    }

    if (invoiceType === 'sale' || invoiceType === 'sale_return') {
      finalItems = finalItems.map((it) => {
        if (Number(it.costPrice) > 0) return it;
        const p = products.find((prod) => prod.id === it.productId);
        return p && Number(p.costPrice) > 0 ? { ...it, costPrice: Number(p.costPrice) } : it;
      });
    }

    const effectiveExchangeRate =
      invoiceCurrency === settings.baseCurrency
        ? 1
        : normalizeExchangeRateValue(
            overrideDate && overrideDate !== date
              ? getEffectiveRatesForDate(settings, effectiveDate).rates[invoiceCurrency] ||
                  exchangeRate
              : exchangeRate,
            invoiceCurrency,
            settings.baseCurrency
          );

    if (
      !bypassCreditLimitCheck &&
      invoiceType === 'sale' &&
      !isCashCustomer &&
      selectedParty &&
      (effectivePaymentMethod === 'credit' || effectivePaymentMethod === 'installment')
    ) {
      const limitForCur = resolveCurrencyCreditLimit(
        selectedParty,
        invoiceCurrency,
        settings.baseCurrency || 'YER'
      );
      if (limitForCur > 0) {
        const stmt = computePartyMultiCurrencyStatement(selectedParty, invoices, vouchers, settings, {
          includeInvoiceDetails: false,
          includeVoucherDetails: false,
          currencyFilter: invoiceCurrency,
          allParties: parties,
        });
        let currentBal =
          stmt.currencySummaries.find((s) => s.currency === invoiceCurrency)?.closingBalance ?? 0;
        if (
          editingInvoice &&
          editingInvoice.partyId === selectedParty.id &&
          editingInvoice.currency === invoiceCurrency &&
          editingInvoice.invoiceType === 'sale'
        ) {
          const prevAdded = Math.max(
            0,
            (Number(editingInvoice.total) || 0) - (Number(editingInvoice.paidAmount) || 0)
          );
          currentBal -= prevAdded;
        }
        const invoiceAdded = Math.max(0, finalGrandTotal - finalPaid);
        const projectedBalance = Number((currentBal + invoiceAdded).toFixed(2));
        if (invoiceAdded > 0 && projectedBalance > limitForCur + 0.01) {
          setCreditLimitConfirmModal({
            partyName: selectedParty.name,
            currency: invoiceCurrency,
            currentBalance: Number(currentBal.toFixed(2)),
            invoiceAdded: Number(invoiceAdded.toFixed(2)),
            projectedBalance,
            limit: limitForCur,
            overrideDate: effectiveDate,
          });
          return;
        }
      }
    }

    invoiceSubmitLockRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const matchedPartyForPhone = parties.find(
        (p) =>
          p.id === resolvedPartyId ||
          normalizeProductSearchText(p.name) === normalizeProductSearchText(partyName)
      );
      const cleanedPhone =
        cleanPhoneForSave(partyPhone, settings.whatsappCountryCode) ||
        cleanPhoneForSave(matchedPartyForPhone?.phone, settings.whatsappCountryCode);
      const payload: InvoiceMutationInput = {
        invoiceType,
        paymentMethod: effectivePaymentMethod,
        partyId: resolvedPartyId || undefined,
        partyName:
          partyName ||
          (invoiceType === 'purchase' || invoiceType === 'purchase_return'
            ? 'مورد نقدي'
            : 'عميل نقدي'),
        partyPhone: cleanedPhone || undefined,
        warehouse,
        cashbox: effectiveCashbox,
        ...(invoiceType === 'purchase' || invoiceType === 'purchase_return'
          ? purchasePaymentAccountCode
            ? { paymentAccountCode: purchasePaymentAccountCode }
            : {}
          : {}),
        currency: invoiceCurrency,
        exchangeRate: effectiveExchangeRate,
        items: finalItems,
        discount: finalDiscount,
        taxRate: Number(taxRate) || 0,
        paidAmount: finalPaid,
        templateStyle,
        notes,
        date: effectiveDate,
      };
      const saved = editingInvoice
        ? await onUpdateInvoice(editingInvoice, payload)
        : await onCreateInvoice(payload);
      if (!saved) {
        bixolonThermalAfterSaveRef.current = false;
        directPrintAfterSaveRef.current = false;
        setSaveError('لم يتم حفظ الفاتورة — تأكد من تسجيل الدخول وصحة الأصناف ثم أعد المحاولة.');
        return;
      }
      if (isCashCustomer) {
        showCashCustomerNotice(
          'تنبيه: العميل نقدي',
          `تم الحفظ نقداً — ${saved.invoiceNo}`
        );
      }
      setItems([]);
      setDiscount(0);
      setPaidAmount('');
      setNotes('');
      setPartyPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
      setEditingInvoice(null);
      setPurchasePaymentAccountCode('');
      setHasUnsavedChanges(false);
      setKeptDataNotice(null);
      manualPaymentChosenRef.current = false;
      clearInvoiceDraft(settings.ownerId || 'default');
      setMode('list');
      const shouldThermalPrint = bixolonThermalAfterSaveRef.current;
      const shouldAutoPrint = directPrintAfterSaveRef.current || autoPrintOnSave;
      bixolonThermalAfterSaveRef.current = false;
      directPrintAfterSaveRef.current = false;
      if (shouldThermalPrint) {
        const remAccountLabel = formatInvoiceRemainingAccountBalanceLabel(
          saved,
          parties,
          invoices,
          vouchers,
          settings
        );
        void printInvoiceThermalBixolon(saved, settings, {
          remainingAccountBalanceText: remAccountLabel,
        })
          .then((res) => {
            if (!res.ok || res.modeUsed === 'bridge_required') {
              setActionNotice({
                kind: 'warning',
                text: res.message,
                showBridgeActions: true,
                fallbackInvoice: saved,
              });
            } else if (res.modeUsed === 'auto_driver') {
              setActionNotice({
                kind: 'warning',
                text: `تم إرسال الفاتورة ${saved.invoiceNo} بصفحة واحدة. لإلغاء نافذة المتصفح نهائياً والطباعة الصامتة مباشرة على BIXOLON SRP-350V، فعّل AMH-Direct-Print.bat.`,
                showBridgeActions: true,
              });
            } else if (res.message) {
              setActionNotice({ kind: 'success', text: res.message });
            }
          })
          .catch((err) => {
            setActionNotice({
              kind: 'error',
              text:
                err instanceof Error
                  ? `تعذر الطباعة الحرارية المباشرة: ${err.message}`
                  : 'تعذر الطباعة الحرارية المباشرة.',
              showBridgeActions: true,
              fallbackInvoice: saved,
            });
          });
        if (autoSendWhatsapp) {
          onWhatsAppInvoice(saved, true);
        }
      } else if (shouldAutoPrint && onPrintInvoiceDirect) {
        onPrintInvoiceDirect(saved);
        if (autoSendWhatsapp) {
          onWhatsAppInvoice(saved, true);
        }
      } else if (autoSendWhatsapp) {
        onWhatsAppInvoice(saved, true);
      } else {
        onPreviewInvoice(saved);
      }
    } catch (err) {
      bixolonThermalAfterSaveRef.current = false;
      directPrintAfterSaveRef.current = false;
      const rawMsg = err instanceof Error ? err.message : String(err ?? '');
      let friendlyMsg = 'تعذر حفظ الفاتورة — يرجى المحاولة مرة أخرى.';
      if (rawMsg) {
        try {
          const parsed = JSON.parse(rawMsg) as { error?: string };
          if (parsed?.error) friendlyMsg = parsed.error;
        } catch {
          friendlyMsg = rawMsg;
        }
      }
      setSaveError(friendlyMsg);
    } finally {
      invoiceSubmitLockRef.current = false;
      setSaving(false);
    }
  };

  const duplicateInvoiceNos = useMemo(() => {
    const counts = new Map<string, number>();
    for (const inv of invoices) {
      const k = String(inv.invoiceNo || '').trim();
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    const dupes = new Set<string>();
    counts.forEach((c, k) => {
      if (c > 1) dupes.add(k);
    });
    return dupes;
  }, [invoices]);

  const debouncedSearchTerm = useDebouncedValue(searchTerm, 180);
  const initialInvoicePageSize =
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 40 : 80;
  const [visibleInvoicesCount, setVisibleInvoicesCount] = useState<number>(initialInvoicePageSize);

  useEffect(() => {
    setVisibleInvoicesCount(initialInvoicePageSize);
  }, [debouncedSearchTerm, filterType, initialInvoicePageSize]);

  const filteredInvoices = useMemo(() => {
    const q = debouncedSearchTerm.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true) return false;
      if (filterType !== 'all' && inv.invoiceType !== filterType) return false;
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        (inv.originalNo || '').toLowerCase().includes(q) ||
        inv.partyName.toLowerCase().includes(q) ||
        inv.items.some(
          (it) =>
            it.name.toLowerCase().includes(q) ||
            (it.imei || '').includes(q) ||
            (it.note || '').toLowerCase().includes(q)
        )
      );
    });
  }, [invoices, filterType, debouncedSearchTerm]);

  const invoicesTableScrollRef = useRef<HTMLDivElement | null>(null);
  const virtualInvoices = useVirtualWindow({
    itemCount: filteredInvoices.length,
    estimatedRowHeight: 74,
    overscan: 12,
    scrollContainerRef: invoicesTableScrollRef,
  });

  const handleExport = () => {
    exportToCsv(
      `AMH-Invoices-${todayISO()}.csv`,
      [
        'رقم الفاتورة',
        'النوع',
        'التاريخ',
        'العميل/المورد',
        'طريقة الدفع',
        'العملة',
        'سعر الصرف',
        'الإجمالي',
        `المعادل (${settings.baseCurrency})`,
        'المدفوع',
        'المتبقي',
      ],
      filteredInvoices.map((i) => [
        i.invoiceNo,
        INVOICE_TYPE_LABELS[i.invoiceType],
        i.date,
        i.partyName,
        PAYMENT_METHOD_LABELS[i.paymentMethod],
        i.currency,
        i.exchangeRate ?? 1,
        i.total,
        convertToBase(i.total, i.exchangeRate),
        i.paidAmount,
        i.remainingAmount,
      ])
    );
  };

  return (
    <div className="space-y-3">
      {cashCustomerNotice && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed top-14 lg:top-4 left-1/2 -translate-x-1/2 z-[80] max-w-sm w-[calc(100%-2rem)] sm:w-auto px-3.5 py-2 rounded-xl border border-amber-400/80 bg-[#1A1408]/95 text-amber-100 shadow-2xl flex items-center gap-2.5 text-xs backdrop-blur-sm"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="font-extrabold text-[#F0CF65]">{cashCustomerNotice.title}</div>
            {cashCustomerNotice.detail && (
              <div className="text-[11px] text-amber-200/90 mt-0.5 truncate">
                {cashCustomerNotice.detail}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCashCustomerNotice(null)}
            aria-label="إغلاق التنبيه"
            className="p-0.5 rounded text-amber-300 hover:text-white hover:bg-amber-500/20 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* Header — Only shown in Invoice Ledger List Mode; in Create Mode the Full Invoice fills the entire screen */}
      {mode === 'list' && (
        <div className="amh-card border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold text-[#F0CF65]">
              سجل الفواتير والمبيعات ({filteredInvoices.length})
            </h1>
            <p className="text-xs text-[#8B95A8] mt-0.5">
              استعراض وتعديل وطباعة فواتير المبيعات والمشتريات والمرتجعات
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`amh-card-sub inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 border rounded-xl text-[11px] ${
                silentBridgeReady
                  ? 'border-emerald-500/40 text-emerald-400'
                  : 'border-amber-500/40 text-amber-300'
              }`}
            >
              <Printer
                className={`w-3.5 h-3.5 ${
                  silentBridgeReady ? 'text-emerald-400' : 'text-amber-400'
                }`}
              />
              <span className="font-bold">
                {silentBridgeReady
                  ? `جاهز صامت ✓ (${bixolonTransport.printerName || 'BIXOLON'})`
                  : 'الطباعة الصامتة: غير جاهز'}
              </span>
              {!silentBridgeReady ? (
                <button
                  type="button"
                  onClick={handleDownloadSilentBridge}
                  className="px-2 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded hover:bg-emerald-700 whitespace-nowrap"
                  title="تحميل وتشغيل AMH-Direct-Print.bat مرة واحدة لإلغاء نافذة الطابعة نهائياً"
                >
                  تفعيل بدون نافذة
                </button>
              ) : (
                <button
                  type="button"
                  disabled={testingSilentPrint}
                  onClick={() => void handleRunSilentTestPrint()}
                  className="px-2 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded hover:bg-emerald-700 whitespace-nowrap disabled:opacity-50"
                >
                  {testingSilentPrint ? 'جارٍ...' : 'اختبار صامت'}
                </button>
              )}
              <button
                type="button"
                disabled={checkingBridge}
                onClick={() => void handleCheckSilentBridgeConnection()}
                className="amh-header-btn px-2 py-0.5 text-[10px] font-bold rounded whitespace-nowrap disabled:opacity-50"
                title="فحص الاتصال بجسر الطباعة الصامتة أو طابعة BIXOLON"
              >
                {checkingBridge ? 'يفحص...' : 'فحص الاتصال'}
              </button>
              <button
                type="button"
                onClick={handleToggleNeverShowDialog}
                className={`px-2 py-0.5 text-[10px] font-bold rounded whitespace-nowrap border ${
                  bixolonPrefs.neverShowBrowserDialog
                    ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                    : 'bg-slate-800 border-slate-600 text-slate-300'
                }`}
                title="تفعيل أو تعطيل منع ظهور نافذة طباعة المتصفح نهائياً"
              >
                {bixolonPrefs.neverShowBrowserDialog ? 'منع النافذة: مفعّل ✓' : 'منع النافذة: متوقف'}
              </button>
            </div>
            {onQuickCreateProduct && (
              <button
                type="button"
                data-amh-write="true"
                onClick={() => setPdfImportOpen(true)}
                className="h-9 px-3 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileUp className="w-3.5 h-3.5 text-[#D9B23B]" />
                <span>استيراد PDF</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await downloadTableReportPdf(
                  {
                    title: 'سجل الفواتير والمبيعات والمشتريات والمرتجعات',
                    subtitle: `عدد الفواتير: ${filteredInvoices.length}`,
                    filename: `سجل-الفواتير-${todayISO()}.pdf`,
                    orientation: 'landscape',
                    columns: [
                      { label: 'رقم الفاتورة', width: 1.2, align: 'center', mono: true },
                      { label: 'النوع', width: 1.1, align: 'center' },
                      { label: 'التاريخ', width: 1.0, align: 'center', mono: true },
                      { label: 'العميل / المورد', width: 2.0, align: 'right', tone: 'bold' },
                      { label: 'الدفع', width: 0.9, align: 'center' },
                      { label: 'الإجمالي', width: 1.2, align: 'left', mono: true, tone: 'bold' },
                      { label: 'المدفوع', width: 1.1, align: 'left', mono: true, tone: 'credit' },
                      { label: 'المتبقي', width: 1.1, align: 'left', mono: true, tone: 'debit' },
                    ],
                    rows: filteredInvoices.map((i) => [
                      i.invoiceNo,
                      INVOICE_TYPE_LABELS[i.invoiceType],
                      i.date,
                      i.partyName,
                      PAYMENT_METHOD_LABELS[i.paymentMethod],
                      formatMoney(i.total, i.currency),
                      formatMoney(i.paidAmount, i.currency),
                      formatMoney(i.remainingAmount, i.currency),
                    ]),
                  },
                  settings
                );
              }}
              className="h-9 px-3 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-xl flex items-center gap-1.5 whitespace-nowrap"
              title="تحميل سجل الفواتير الحالي PDF"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تحميل PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="h-9 px-3 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#D9B23B]" />
              <span>تصدير CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('purchase_orders')}
              className="h-9 px-3.5 text-xs font-bold bg-teal-700/90 hover:bg-teal-700 text-white border border-teal-500/40 rounded-xl flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>طلبات الشراء ({poCount})</span>
            </button>
            {onCreateQuotation && (
              <button
                type="button"
                onClick={() => setMode('quotations')}
                className="h-9 px-3.5 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
              >
                <span>عروض الأسعار ({quotations.length})</span>
              </button>
            )}
            <button
              type="button"
              data-amh-write="true"
              onClick={() => startCreateInvoice('sale')}
              className="h-9 btn-gold px-4 text-xs rounded-xl flex items-center gap-1.5 whitespace-nowrap shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء فاتورة مبيعات (F2)</span>
            </button>
          </div>
        </div>
      )}

      {mode === 'purchase_orders' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-xl font-bold text-teal-400">
                طلبات الشراء من الموردين ({poCount})
              </h1>
              <p className="text-xs text-[#8B95A8] mt-0.5">
                إعداد وإرسال طلبات الشراء للموردين وتحويلها إلى فاتورة مشتريات معتمدة عند الاستلام
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode('list')}
                className="px-3.5 py-2 text-xs font-semibold bg-[#161C28] border border-[#252E40] text-[#F3EFE6] rounded-lg hover:border-teal-400/50"
              >
                سجل الفواتير ({invoices.length})
              </button>
              <button
                type="button"
                data-amh-write="true"
                onClick={() => startCreateInvoice('purchase')}
                className="px-4 py-2 text-xs font-bold bg-teal-700 hover:bg-teal-600 text-white rounded-lg flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>فاتورة مشتريات جديدة</span>
              </button>
            </div>
          </div>
          <PurchaseOrdersPanel
            ownerKey={poOwnerKey}
            products={products}
            parties={parties}
            settings={settings}
            canDelete={canDelete}
            onConvertToPurchaseInvoice={handleConvertPurchaseOrderToInvoice}
            onCountChange={setPoCount}
          />
        </div>
      ) : mode === 'quotations' && onCreateQuotation && onDeleteQuotation ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-xl font-bold text-[#F0CF65]">
                عروض الأسعار ({quotations.length})
              </h1>
              <p className="text-xs text-[#8B95A8] mt-0.5">
                إنشاء وإرسال عروض الأسعار للعملاء وتحويلها إلى فاتورة بيع بنقرة واحدة
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode('list')}
                className="px-3.5 py-2 text-xs font-semibold bg-[#161C28] border border-[#252E40] text-[#F3EFE6] rounded-lg hover:border-[#D4AF37]/50"
              >
                سجل الفواتير ({invoices.length})
              </button>
              <button
                type="button"
                data-amh-write="true"
                onClick={() => startCreateInvoice('sale')}
                className="btn-gold px-4 py-2 text-xs rounded-lg flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>فاتورة جديدة</span>
              </button>
            </div>
          </div>
          <QuotationsPanel
            quotations={quotations}
            invoices={invoices}
            products={products}
            parties={parties}
            settings={settings}
            canDelete={canDelete}
            onCreateQuotation={onCreateQuotation}
            onDeleteQuotation={onDeleteQuotation}
            onConvertToInvoice={handleConvertQuotationToInvoice}
          />
        </div>
      ) : mode === 'create' ? (
        /* Full-Screen Desktop ERP Invoice Workspace */
        <div
          data-invoice-create-active="true"
          className="amh-card border border-[#D4AF37]/35 rounded-xl shadow-md overflow-visible"
        >
          {/* 1. Slim ERP Window Title Bar */}
          <div className="erp-title-bar px-3 py-2 rounded-t-xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-display font-extrabold text-xs sm:text-sm tracking-wide ml-2">
                {editingInvoice
                  ? `تعديل ${INVOICE_TYPE_LABELS[invoiceType]} (${editingInvoice.invoiceNo})`
                  : INVOICE_TYPE_LABELS[invoiceType]}
              </span>
              {(
                [
                  ['sale', 'مبيعات'],
                  ['purchase', 'مشتريات'],
                  ['sale_return', 'مرتجع بيع'],
                  ['purchase_return', 'مرتجع شراء'],
                ] as const
              ).map(([typeKey, label]) => (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => {
                    const prevWasPurchase =
                      invoiceType === 'purchase' || invoiceType === 'purchase_return';
                    const nextIsPurchase =
                      typeKey === 'purchase' || typeKey === 'purchase_return';
                    setInvoiceType(typeKey);
                    if (prevWasPurchase !== nextIsPurchase && priceTierOverride === 'auto') {
                      if (selectedProduct && !itemPriceEditedRef.current) {
                        setItemPrice(computeUnitPriceForProduct(selectedProduct, undefined, typeKey));
                      }
                      if (items.length > 0 && !editingInvoice) {
                        setItems((prev) =>
                          prev.map((it) => {
                            const prod = products.find((p) => p.id === it.productId);
                            if (!prod) return it;
                            const nextPrice = computeUnitPriceForProduct(prod, undefined, typeKey);
                            return {
                              ...it,
                              unitPrice: nextPrice,
                              total: safeMul(it.qty, nextPrice, 2),
                            };
                          })
                        );
                      }
                    }
                    const isNextReturn = typeKey === 'sale_return' || typeKey === 'purchase_return';
                    if (!partyId) {
                      setPartyName(
                        typeKey === 'purchase' || typeKey === 'purchase_return'
                          ? 'مورد نقدي'
                          : 'عميل نقدي'
                      );
                    } else if (isNextReturn && !isCashWalkInCustomer(partyId, partyName)) {
                      if (paymentMethod === 'credit' || paymentMethod === 'installment') {
                        setPaidAmount('0');
                      } else if (!manualPaymentChosenRef.current) {
                        setPaymentMethod('credit');
                        setPaidAmount('0');
                      }
                    } else if (paymentMethod === 'credit') {
                      setPaidAmount('0');
                    }
                    if (typeKey === 'sale' && !editingInvoice) {
                      focusPartySelector(true);
                    }
                  }}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors whitespace-nowrap ${
                    invoiceType === typeKey
                      ? 'btn-gold'
                      : 'bg-black/20 text-white/90 border-white/20 hover:bg-black/35'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMode('purchase_orders')}
                className="px-2.5 py-1 text-[11px] font-bold rounded-md border bg-teal-900/50 text-teal-200 border-teal-400/40 hover:bg-teal-800/70 whitespace-nowrap"
              >
                طلبات الشراء ({poCount})
              </button>
              {onCreateQuotation && (
                <button
                  type="button"
                  onClick={() => setMode('quotations')}
                  className="px-2.5 py-1 text-[11px] font-bold rounded-md border bg-black/25 text-[#F4D87B] border-white/20 hover:border-[#D9B23B]/60 whitespace-nowrap"
                >
                  عروض الأسعار ({quotations.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  manualPaymentChosenRef.current = true;
                  setPaymentMethod('cash');
                  setCashbox('main');
                  setPurchasePaymentAccountCode('');
                  setPaidAmount('');
                }}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-md border whitespace-nowrap ${
                  paymentMethod === 'cash'
                    ? 'bg-emerald-600 text-white border-emerald-400'
                    : 'bg-black/20 text-white/85 border-white/20 hover:bg-black/35'
                }`}
              >
                نقداً
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isCashWalkInCustomer(partyId, partyName)) {
                    manualPaymentChosenRef.current = false;
                    setPaymentMethod('cash');
                    setPaidAmount('');
                    showCashCustomerNotice(
                      'تنبيه: العميل نقدي',
                      'تم الإبقاء على الدفع نقداً — اختر عميلاً مسجلاً للبيع الآجل'
                    );
                    return;
                  }
                  manualPaymentChosenRef.current = true;
                  setPaymentMethod('credit');
                  setPaidAmount('0');
                }}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-md border whitespace-nowrap ${
                  paymentMethod === 'credit'
                    ? 'bg-amber-600 text-white border-amber-400'
                    : 'bg-black/20 text-white/85 border-white/20 hover:bg-black/35'
                }`}
              >
                آجل
              </button>
            </div>
          </div>

          <div className="p-2 space-y-1.5">
            {/* Edit Mode & Auto-Save Notices (Ultra-Compact) */}
            {editingInvoice && (
              <div className="px-2.5 py-1 bg-amber-50 border border-amber-400 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950 rounded">
                <span className="font-bold">
                  تعديل الفاتورة <span className="font-mono-num">{editingInvoice.invoiceNo}</span> — يتم تحديث الأرصدة والمخزون آلياً
                </span>
                <div className="flex items-center gap-1">
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmInvoice(editingInvoice)}
                      className="px-2 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>حذف</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void startCreateInvoice('sale')}
                    className="px-2 py-0.5 text-[10px] font-bold bg-white border border-slate-400 text-slate-800 rounded"
                  >
                    جديدة
                  </button>
                </div>
              </div>
            )}

            {keptDataNotice && (
              <div className="px-2.5 py-1 bg-emerald-50 border border-emerald-400 flex items-center justify-between gap-2 text-[11px] text-emerald-950 rounded">
                <div className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>{keptDataNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setKeptDataNotice(null)}
                  className="text-emerald-800 hover:text-emerald-950 p-0.5"
                  aria-label="إغلاق"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* 2. Structured 2-Row Bordered ERP Master Header Grid (جدول بيانات رأس الفاتورة مثل الصورة تماماً) */}
            <div className="space-y-1">
              {/* Header Row 1 */}
              <div className="grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 border border-[#252E40] rounded overflow-visible text-[11px]">
                {/* الرقم */}
                <div className="col-span-1 lg:col-span-1 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    الرقم
                  </div>
                  <div className="px-1.5 py-1 text-center font-mono-num font-bold text-[#F0CF65] bg-[#0D1119] truncate">
                    {editingInvoice ? editingInvoice.invoiceNo : 'تلقائي'}
                  </div>
                </div>

                {/* التاريخ */}
                <div className="col-span-1 lg:col-span-2 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    التاريخ
                  </div>
                  <div className="flex items-stretch bg-[#0D1119]">
                    <input
                      type="date"
                      value={date}
                      onChange={(e) => {
                        const nextDate = e.target.value;
                        setDate(nextDate);
                        if (invoiceCurrency !== settings.baseCurrency) {
                          const dated = getEffectiveRatesForDate(settings, nextDate).rates;
                          const nextRate = dated[invoiceCurrency];
                          if (nextRate && nextRate > 0) setExchangeRate(nextRate);
                        }
                      }}
                      className="flex-1 min-w-0 px-1 py-1 text-[11px] font-mono-num font-semibold text-center border-0 rounded-none"
                    />
                    <div className="flex flex-col border-r border-[#252E40] shrink-0 bg-[#141925]">
                      <button
                        type="button"
                        tabIndex={-1}
                        data-enter-skip="true"
                        onClick={() => {
                          const nextDate = addDaysISO(date || todayISO(), 1);
                          setDate(nextDate);
                          if (invoiceCurrency !== settings.baseCurrency) {
                            const dated = getEffectiveRatesForDate(settings, nextDate).rates;
                            const nextRate = dated[invoiceCurrency];
                            if (nextRate && nextRate > 0) setExchangeRate(nextRate);
                          }
                        }}
                        title="تقديم التاريخ يوماً (+1)"
                        aria-label="تقديم التاريخ يوماً"
                        className="flex-1 px-1.5 text-[#D4AF37] hover:bg-[#D4AF37]/20 active:bg-[#D4AF37]/30 flex items-center justify-center border-b border-[#252E40] transition-colors"
                      >
                        <ChevronUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        tabIndex={-1}
                        data-enter-skip="true"
                        onClick={() => {
                          const nextDate = addDaysISO(date || todayISO(), -1);
                          setDate(nextDate);
                          if (invoiceCurrency !== settings.baseCurrency) {
                            const dated = getEffectiveRatesForDate(settings, nextDate).rates;
                            const nextRate = dated[invoiceCurrency];
                            if (nextRate && nextRate > 0) setExchangeRate(nextRate);
                          }
                        }}
                        title="ترجيع التاريخ يوماً (-1)"
                        aria-label="ترجيع التاريخ يوماً"
                        className="flex-1 px-1.5 text-[#9AA5B8] hover:text-[#F0CF65] hover:bg-[#D4AF37]/20 active:bg-[#D4AF37]/30 flex items-center justify-center transition-colors"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* المخزن الموحد */}
                <div className="col-span-1 lg:col-span-2 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    المخزن (موحد)
                  </div>
                  <select
                    value="main"
                    onChange={() => setWarehouse('main')}
                    title="المستودع الرئيسي الموحد للبيع والشراء (مخزن محسن مستقل للتحويل فقط)"
                    className="w-full px-1.5 py-1 text-[11px] font-bold border-0 rounded-none"
                  >
                    <option value="main">{WAREHOUSE_LABELS.main} (موحد)</option>
                  </select>
                </div>

                {/* اسم الحساب (العميل / المورد) */}
                <div className="col-span-2 sm:col-span-3 lg:col-span-3 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold flex items-center justify-between gap-1 border-b">
                    <span className="inline-flex items-center gap-1">
                      <span>
                        {invoiceType === 'purchase' || invoiceType === 'purchase_return'
                          ? 'اسم الحساب (المورد)'
                          : 'اسم الحساب (العميل)'}
                      </span>
                      {isCashWalkInCustomer(partyId, partyName) && (
                        <span className="px-1 py-0 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[9px] font-extrabold">
                          نقدي
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {onUpdateParty && (
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedParty) {
                              openEditPartyModal(selectedParty);
                            } else {
                              setPartyManagerSearch('');
                              setPartyManagerFilter('all');
                              setPartyManagerOpen(true);
                            }
                          }}
                          className="text-[10px] underline hover:opacity-80 inline-flex items-center gap-0.5"
                          title={
                            selectedParty
                              ? `تعديل بيانات ${selectedParty.name}`
                              : 'فتح نافذة تعديل العملاء والموردين'
                          }
                        >
                          <Pencil className="w-2.5 h-2.5" />
                          <span>{selectedParty ? 'تعديل' : 'تعديل العملاء'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openQuickPartyModal('')}
                        className="text-[10px] underline hover:opacity-80 inline-flex items-center gap-0.5"
                        title="إضافة عميل أو مورد جديد بكامل الخصائص"
                      >
                        <UserPlus className="w-2.5 h-2.5" />
                        <span>+ جديد</span>
                      </button>
                    </div>
                  </div>
                  <div className="p-0.5 bg-[#0D1119]">
                    <SearchableSelect
                      ref={partySelectRef}
                      options={partyOptions}
                      value={partyId}
                      onChange={handleSelectParty}
                      triggerDataAttr={{ 'data-inv-field': 'party' }}
                      onSelectAdvance={focusCurrencySelector}
                      emptyOptionLabel={
                        invoiceType === 'purchase' || invoiceType === 'purchase_return'
                          ? 'مورد نقدي'
                          : 'عميل نقدي'
                      }
                      searchPlaceholder="ابحث باسم العميل أو المورد (أو اكتب اسماً لإضافته)..."
                      emptyResultText="العميل أو المورد غير موجود في القائمة"
                      onCreateNew={(typedName) => openQuickPartyModal(typedName)}
                      createNewLabel={(typedName) => {
                        const kind =
                          invoiceType === 'purchase' || invoiceType === 'purchase_return'
                            ? 'مورد'
                            : 'عميل';
                        return typedName
                          ? `إضافة "${typedName}" كـ${kind} جديد (كامل الخصائص)`
                          : `إضافة عميل أو مورد جديد (كامل الخصائص)`;
                      }}
                      onEditOption={
                        onUpdateParty
                          ? (id) => {
                              const found = parties.find((p) => p.id === id);
                              if (found) openEditPartyModal(found);
                            }
                          : undefined
                      }
                    />
                    {selectedParty && selectedPartyCurrencyCreditSummary && (() => {
                      const balVal = selectedPartyCurrencyCreditSummary.currentBalance;
                      const limitVal = selectedPartyCurrencyCreditSummary.limit;
                      const isOverLimit = limitVal > 0 && balVal > limitVal + 0.0001;
                      const isOwedByParty = balVal > 0.005;
                      const isOwedToParty = balVal < -0.005;
                      const balLabel = isOwedByParty ? 'عليه' : isOwedToParty ? 'له' : 'متوازن';
                      return (
                        <div
                          className={`mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center justify-between gap-1 ${
                            isOverLimit
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              : isOwedByParty
                              ? 'bg-amber-500/15 text-amber-200 border border-amber-500/35'
                              : isOwedToParty
                              ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/35'
                              : 'bg-sky-500/10 text-sky-300 border border-sky-500/25'
                          }`}
                        >
                          <span>
                            باقي الحساب ({invoiceCurrency}) — {balLabel}:{' '}
                            <span className="font-mono-num" dir="ltr">
                              {formatMoney(Math.abs(balVal), invoiceCurrency)}
                            </span>
                          </span>
                          {limitVal > 0 && (
                            <span>
                              السقف:{' '}
                              <span className="font-mono-num" dir="ltr">
                                {formatMoney(limitVal, invoiceCurrency)}
                              </span>
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* العملة */}
                <div className="col-span-1 lg:col-span-1 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    العملة
                  </div>
                  <select
                    ref={currencySelectRef}
                    data-inv-field="currency"
                    value={invoiceCurrency}
                    onChange={(e) =>
                      handleChangeInvoiceCurrency(e.target.value as CurrencyCode)
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.shiftKey) {
                          partySelectRef.current?.openAndFocus();
                        } else {
                          focusProductEntry();
                        }
                      }
                    }}
                    className="w-full px-1 py-1 text-[11px] font-bold border-0 rounded-none text-center focus:outline-none focus:ring-2 focus:ring-[#D4AF37] focus:bg-[#D4AF37]/15"
                  >
                    {ALL_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {CURRENCY_NAMES[c]}
                      </option>
                    ))}
                  </select>
                </div>

                {/* سعر الصرف */}
                <div className="col-span-1 lg:col-span-1 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    سعر الصرف
                  </div>
                  {invoiceCurrency === settings.baseCurrency ? (
                    <div className="px-1 py-1 text-center font-mono-num font-bold text-[#9CA3AF] bg-[#0D1119]">
                      1
                    </div>
                  ) : (
                    <input
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={exchangeRateDraft}
                      onChange={(e) => {
                        const rawVal = e.target.value.replace(/,/g, '.');
                        setExchangeRateDraft(rawVal);
                        const v = Number(rawVal);
                        if (rawVal.trim() !== '' && Number.isFinite(v) && v > 0) {
                          setExchangeRate(v);
                        }
                      }}
                      onBlur={() => {
                        const v = Number(exchangeRateDraft);
                        const fallback =
                          effectiveRates[invoiceCurrency] ||
                          (invoiceCurrency === 'USD' ? 533 : 140);
                        const validRate = Number.isFinite(v) && v > 0 ? v : fallback;
                        setExchangeRate(validRate);
                        setExchangeRateDraft(String(validRate));
                        if (onSaveSettings && validRate !== effectiveRates[invoiceCurrency]) {
                          void onSaveSettings({
                            exchangeRates: {
                              ...effectiveRates,
                              [invoiceCurrency]: validRate,
                            },
                          });
                        }
                      }}
                      className="w-full px-1 py-1 text-[11px] font-mono-num font-bold text-center border-0 rounded-none"
                    />
                  )}
                </div>

                {/* الهاتف + جهات الاتصال */}
                <div className="col-span-2 lg:col-span-2">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    الهاتف / واتساب
                  </div>
                  <div className="flex items-center bg-[#0D1119] px-0.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={partyPhone}
                      onChange={(e) => setPartyPhone(e.target.value)}
                      placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX`}
                      className="flex-1 min-w-0 px-1.5 py-1 text-[11px] font-mono-num border-0 rounded-none"
                    />
                    <ContactPickerButton
                      compact
                      parties={parties}
                      countryCode={settings.whatsappCountryCode}
                      label="جهات الاتصال"
                      onSelect={(contacts) => {
                        const contact = contacts[0];
                        if (!contact) return;
                        setPartyPhone(contact.phone);
                        if (
                          contact.name &&
                          (!partyName.trim() ||
                            partyName.trim() === 'عميل نقدي' ||
                            partyName.trim() === 'مورد نقدي')
                        ) {
                          setPartyName(contact.name);
                        }
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Header Row 2: Notes / البيان + Cashbox + Pricing Tier + Print Template + WhatsApp */}
              <div className="grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 border border-[#252E40] rounded overflow-hidden text-[11px]">
                <div className="col-span-2 sm:col-span-3 lg:col-span-4 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-2 py-0.5 text-[10px] font-bold border-b">
                    ملاحظات / البيان
                  </div>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => {
                      setNotes(e.target.value);
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="اكتب البيان أو ملاحظات الضمان (اختياري)..."
                    className="w-full px-2 py-1 text-[11px] border-0 rounded-none"
                  />
                </div>
                <div className="col-span-1 lg:col-span-2 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    {invoiceType === 'purchase' || invoiceType === 'purchase_return'
                      ? 'حساب الدفع / المصدر'
                      : 'الصندوق / الحساب'}
                  </div>
                  {invoiceType === 'purchase' || invoiceType === 'purchase_return' ? (
                    <select
                      value={purchasePaymentAccountCode ? `acc:${purchasePaymentAccountCode}` : `cb:${cashbox}`}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw.startsWith('cb:')) {
                          setCashbox(raw.slice(3) as CashboxType);
                          setPurchasePaymentAccountCode('');
                        } else if (raw.startsWith('acc:')) {
                          const code = raw.slice(4);
                          const mappedCb = getCashboxByAccountCode(code);
                          if (mappedCb) {
                            setCashbox(mappedCb);
                            setPurchasePaymentAccountCode('');
                          } else {
                            setPurchasePaymentAccountCode(code);
                          }
                        }
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full px-1.5 py-1 text-[11px] font-bold border-0 rounded-none"
                    >
                      <optgroup label="حسابات النظام (الكل ما عدا الصناديق)">
                        {accounts
                          .filter(
                            (a) =>
                              !a.isGroup &&
                              !getCashboxByAccountCode(a.code) &&
                              a.code !== '1101' &&
                              a.code !== '1102'
                          )
                          .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
                          .map((a) => (
                            <option key={`acc:${a.code}`} value={`acc:${a.code}`}>
                              {a.code} — {a.name} ({formatMoney(a.balance || 0, settings.baseCurrency)})
                            </option>
                          ))}
                      </optgroup>
                      <optgroup label="تكاليف الصيانة (سريع)">
                        <option value="acc:5210">5210 — تكاليف الصيانة</option>
                        <option value="acc:5102">5102 — تكلفة قطع غيار الصيانة</option>
                      </optgroup>
                      <optgroup label="الصناديق والمحافظ والبنوك">
                        {(Object.entries(CASHBOX_LABELS) as [CashboxType, string][]).map(([k, v]) => (
                          <option key={`cb:${k}`} value={`cb:${k}`}>
                            {v}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  ) : (
                    <select
                      value={cashbox}
                      onChange={(e) => {
                        setCashbox(e.target.value as CashboxType);
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full px-1.5 py-1 text-[11px] font-bold border-0 rounded-none"
                    >
                      {(Object.entries(CASHBOX_LABELS) as [CashboxType, string][]).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="col-span-1 lg:col-span-2 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    شريحة التسعير
                  </div>
                  <select
                    value={priceTierOverride}
                    onChange={(e) =>
                      handleApplyPriceTierToItems(
                        e.target.value as
                          | 'auto'
                          | 'retail'
                          | 'semi_wholesale'
                          | 'wholesale'
                          | 'cost'
                      )
                    }
                    className="w-full px-1.5 py-1 text-[11px] font-bold border-0 rounded-none"
                  >
                    <option value="auto">تسعير تلقائي</option>
                    <option value="retail">سعر قطاعي</option>
                    <option value="semi_wholesale">نصف جملة</option>
                    <option value="wholesale">سعر جملة</option>
                    <option value="cost">سعر التكلفة</option>
                  </select>
                </div>
                <div className="col-span-1 lg:col-span-2 border-l border-b lg:border-b-0 border-[#252E40]">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    الطباعة
                  </div>
                  <select
                    value={templateStyle}
                    onChange={(e) =>
                      setTemplateStyle(e.target.value as InvoiceTemplateStyle)
                    }
                    className="w-full px-1.5 py-1 text-[11px] font-bold border-0 rounded-none"
                  >
                    <option value="crystal">A4 رسمي (كريستال)</option>
                    <option value="thermal">حراري 80mm</option>
                    <option value="modern">A4 عصري</option>
                    <option value="classic">A4 كلاسيكي</option>
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1 lg:col-span-2">
                  <div className="erp-field-head px-1.5 py-0.5 text-[10px] font-bold text-center border-b">
                    واتساب
                  </div>
                  <label className="w-full px-2 py-1 flex items-center justify-center gap-1.5 bg-[#0D1119] text-[#C2C9D6] cursor-pointer text-[11px] font-semibold">
                    <input
                      type="checkbox"
                      checked={autoSendWhatsapp}
                      onChange={(e) => setAutoSendWhatsapp(e.target.checked)}
                      className="w-3 h-3 accent-[#D4AF37]"
                    />
                    <span>إرسال تلقائي</span>
                  </label>
                </div>
              </div>

              {/* 3. Centered Compact ERP Action Buttons Strip (شريط الأزرار الكلاسيكي الصغير وسط الشاشة) */}
              {saveError && (
                <div className="mb-1.5 px-3 py-1.5 rounded border border-red-500/40 bg-red-950/60 text-red-200 text-xs font-bold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                    <span>{saveError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSaveError(null)}
                    className="p-0.5 hover:bg-red-800/50 rounded"
                    title="إغلاق"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-1.5 py-1">
                <button
                  type="button"
                  disabled={saving || autoSavingForNew}
                  onClick={() => void startCreateInvoice(invoiceType)}
                  className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>{autoSavingForNew ? 'جارٍ...' : 'جديد'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    bixolonThermalAfterSaveRef.current = false;
                    directPrintAfterSaveRef.current = false;
                    openSaveDateConfirmModal();
                  }}
                  disabled={saving || items.length === 0}
                  className="btn-gold h-7.5 px-3.5 text-[11px] font-extrabold rounded-md inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap shadow-xs"
                >
                  <span>
                    {saving
                      ? 'جارٍ الحفظ...'
                      : editingInvoice
                      ? 'حفظ التعديل (F10)'
                      : 'حفظ وترحيل (F10)'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    bixolonThermalAfterSaveRef.current = true;
                    directPrintAfterSaveRef.current = false;
                    openSaveDateConfirmModal();
                  }}
                  disabled={saving || items.length === 0}
                  className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap border-[#D9B23B]/55 text-[#F4D87B]"
                  title="حفظ الفاتورة وطباعتها مباشرة على طابعة BIXOLON الحرارية 80mm / 58mm"
                >
                  <Printer className="w-3 h-3 text-[#D9B23B]" />
                  <span>{saving ? 'جارٍ...' : 'حفظ وطباعة بكسولون'}</span>
                </button>
                {onPrintInvoiceDirect && (
                  <button
                    type="button"
                    onClick={() => {
                      bixolonThermalAfterSaveRef.current = false;
                      directPrintAfterSaveRef.current = true;
                      openSaveDateConfirmModal();
                    }}
                    disabled={saving || items.length === 0}
                    title="حفظ وترحيل الفاتورة وطباعتها مباشرة (اختصار F11)"
                    className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap border-emerald-500/45 text-emerald-400"
                  >
                    <Printer className="w-3 h-3 text-emerald-400" />
                    <span>{saving ? 'جارٍ...' : 'حفظ وترحيل وطباعة (F11)'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openOnyxPickerModal('new', barcodeScanInput || newRowBarcodeInput)}
                  className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Search className="w-3 h-3" />
                  <span>بحث الأصناف (F9)</span>
                </button>
                <button
                  type="button"
                  onClick={() => openQuickPartyModal('')}
                  className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <UserPlus className="w-3 h-3" />
                  <span>عميل/مورد جديد</span>
                </button>
                {onUpdateParty && (
                  <button
                    type="button"
                    onClick={() => {
                      setPartyManagerSearch('');
                      setPartyManagerFilter('all');
                      setPartyManagerOpen(true);
                    }}
                    className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>تعديل العملاء</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCameraScannerTarget('invoice_pos')}
                  className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Camera className="w-3 h-3" />
                  <span>باركود كاميرا</span>
                </button>
                {onQuickCreateProduct && (
                  <button
                    type="button"
                    onClick={() => setPdfImportOpen(true)}
                    className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <FileUp className="w-3 h-3" />
                    <span>استيراد PDF</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditingInvoice(null);
                    setHasUnsavedChanges(false);
                    setKeptDataNotice(null);
                    setMode('list');
                  }}
                  className="erp-toolbar-btn h-7.5 px-2.5 text-[11px] font-bold rounded-md whitespace-nowrap"
                >
                  السجل ({invoices.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowAdvancedHeader((v) => !v)}
                  className={`h-7.5 px-2.5 text-[11px] font-bold rounded-md inline-flex items-center gap-1 whitespace-nowrap ${
                    showAdvancedHeader ? 'btn-gold' : 'erp-toolbar-btn'
                  }`}
                >
                  <Settings2 className="w-3 h-3" />
                  <span>خيارات</span>
                </button>
              </div>

              {/* Collapsible Advanced Invoice Settings */}
              {showAdvancedHeader && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">الاسم المطبوع بالفاتورة</label>
                    <input
                      type="text"
                      value={partyName}
                      onChange={(e) => setPartyName(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">طريقة السداد</label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => {
                        const next = e.target.value as PaymentMethod;
                        if (
                          isCashWalkInCustomer(partyId, partyName) &&
                          (next === 'credit' || next === 'installment')
                        ) {
                          manualPaymentChosenRef.current = false;
                          setPaymentMethod('cash');
                          setCashbox('main');
                          setPaidAmount('');
                          showCashCustomerNotice(
                            'تنبيه: العميل نقدي',
                            'تم الإبقاء على الدفع نقداً — اختر عميلاً مسجلاً للبيع الآجل'
                          );
                          return;
                        }
                        manualPaymentChosenRef.current = true;
                        setPaymentMethod(next);
                        if (next === 'card') setCashbox('bank');
                        else if (next === 'cash') setCashbox('main');
                        if (
                          next === 'credit' ||
                          ((invoiceType === 'sale_return' || invoiceType === 'purchase_return') &&
                            next === 'installment')
                        ) {
                          setPaidAmount('0');
                        } else if (next === 'cash') {
                          setPaidAmount('');
                        }
                      }}
                      className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                    >
                      {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">
                      {invoiceType === 'purchase' || invoiceType === 'purchase_return'
                        ? 'حساب الدفع / المصدر'
                        : 'الصندوق / البنك'}
                    </label>
                    {invoiceType === 'purchase' || invoiceType === 'purchase_return' ? (
                      <select
                        value={purchasePaymentAccountCode ? `acc:${purchasePaymentAccountCode}` : `cb:${cashbox}`}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw.startsWith('cb:')) {
                            setCashbox(raw.slice(3) as CashboxType);
                            setPurchasePaymentAccountCode('');
                          } else if (raw.startsWith('acc:')) {
                            const code = raw.slice(4);
                            const mappedCb = getCashboxByAccountCode(code);
                            if (mappedCb) {
                              setCashbox(mappedCb);
                              setPurchasePaymentAccountCode('');
                            } else {
                              setPurchasePaymentAccountCode(code);
                            }
                          }
                          setHasUnsavedChanges(true);
                        }}
                        className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                      >
                        <optgroup label="حسابات النظام (الكل ما عدا الصناديق)">
                          {accounts
                            .filter(
                              (a) =>
                                !a.isGroup &&
                                !getCashboxByAccountCode(a.code) &&
                                a.code !== '1101' &&
                                a.code !== '1102'
                            )
                            .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
                            .map((a) => (
                              <option key={`acc:${a.code}`} value={`acc:${a.code}`}>
                                {a.code} — {a.name} ({formatMoney(a.balance || 0, settings.baseCurrency)})
                              </option>
                            ))}
                        </optgroup>
                        <optgroup label="تكاليف الصيانة (سريع)">
                          <option value="acc:5210">5210 — تكاليف الصيانة</option>
                          <option value="acc:5102">5102 — تكلفة قطع غيار الصيانة</option>
                        </optgroup>
                        <optgroup label="الصناديق والمحافظ والبنوك">
                          {(Object.entries(CASHBOX_LABELS) as [CashboxType, string][]).map(([k, v]) => (
                            <option key={`cb:${k}`} value={`cb:${k}`}>
                              {v}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    ) : (
                      <select
                        value={cashbox}
                        onChange={(e) => {
                          setCashbox(e.target.value as CashboxType);
                          setHasUnsavedChanges(true);
                        }}
                        className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                      >
                        {(Object.entries(CASHBOX_LABELS) as [CashboxType, string][]).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">المستودع (موحد)</label>
                    <select
                      value="main"
                      onChange={() => setWarehouse('main')}
                      title="المستودع الرئيسي الموحد للبيع والشراء"
                      className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                    >
                      <option value="main">{WAREHOUSE_LABELS.main} (موحد)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-600 mb-1">شريحة التسعير</label>
                    <select
                      value={priceTierOverride}
                      onChange={(e) =>
                        handleApplyPriceTierToItems(
                          e.target.value as
                            | 'auto'
                            | 'retail'
                            | 'semi_wholesale'
                            | 'wholesale'
                            | 'cost'
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                    >
                      <option value="auto">تسعير تلقائي</option>
                      <option value="retail">سعر القطاعي</option>
                      <option value="semi_wholesale">نصف جملة</option>
                      <option value="wholesale">سعر الجملة</option>
                      <option value="cost">سعر التكلفة</option>
                    </select>
                  </div>

                  {settings.baseCurrency === 'YER' && (
                    <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 text-[11px]">
                      <span className="font-bold text-slate-600">تعديل أسعار الصرف:</span>
                      <label className="inline-flex items-center gap-1.5">
                        <span className="text-slate-700 font-semibold">الدولار $ =</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          value={quickUsdDraft}
                          onChange={(e) => {
                            const rawVal = e.target.value.replace(/,/g, '.');
                            setQuickUsdDraft(rawVal);
                            const v = Number(rawVal);
                            if (
                              invoiceCurrency === 'USD' &&
                              rawVal.trim() !== '' &&
                              Number.isFinite(v) &&
                              v > 0
                            ) {
                              setExchangeRate(v);
                              setExchangeRateDraft(rawVal);
                            }
                          }}
                          onBlur={() => {
                            const v = Number(quickUsdDraft);
                            const valid = Number.isFinite(v) && v > 0 ? v : 533;
                            setQuickUsdDraft(String(valid));
                            if (invoiceCurrency === 'USD') {
                              setExchangeRate(valid);
                              setExchangeRateDraft(String(valid));
                            }
                            if (onSaveSettings && valid !== effectiveRates.USD) {
                              void onSaveSettings({
                                exchangeRates: { ...effectiveRates, USD: valid },
                              });
                            }
                          }}
                          className="w-16 px-1.5 py-0.5 font-mono-num font-bold bg-white border border-slate-300 rounded text-center"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <span className="text-slate-700 font-semibold">السعودي ر.س =</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          value={quickSarDraft}
                          onChange={(e) => {
                            const rawVal = e.target.value.replace(/,/g, '.');
                            setQuickSarDraft(rawVal);
                            const v = Number(rawVal);
                            if (
                              invoiceCurrency === 'SAR' &&
                              rawVal.trim() !== '' &&
                              Number.isFinite(v) &&
                              v > 0
                            ) {
                              setExchangeRate(v);
                              setExchangeRateDraft(rawVal);
                            }
                          }}
                          onBlur={() => {
                            const v = Number(quickSarDraft);
                            const valid = Number.isFinite(v) && v > 0 ? v : 140;
                            setQuickSarDraft(String(valid));
                            if (invoiceCurrency === 'SAR') {
                              setExchangeRate(valid);
                              setExchangeRateDraft(String(valid));
                            }
                            if (onSaveSettings && valid !== effectiveRates.SAR) {
                              void onSaveSettings({
                                exchangeRates: { ...effectiveRates, SAR: valid },
                              });
                            }
                          }}
                          className="w-16 px-1.5 py-0.5 font-mono-num font-bold bg-white border border-slate-300 rounded text-center"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Scan Feedback Banner (if any) */}
            {scanFeedback && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 text-xs font-semibold px-3 py-1.5 border ${
                  scanFeedback.kind === 'success'
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                    : 'bg-amber-50 border-amber-400 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  {scanFeedback.kind === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  )}
                  <span>{scanFeedback.message}</span>
                </div>
                <div className="flex items-center gap-2">
                  {scanFeedback.kind === 'error' && onUpdateProduct && barcodeScanInput.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setLinkBarcodeTargetProdId('');
                        setLinkBarcodeModal({ barcode: barcodeScanInput.trim() });
                      }}
                      className="px-2.5 py-0.5 text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white border border-amber-800 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Barcode className="w-3 h-3" />
                      <span>ربط الباركود بصنف موجود</span>
                    </button>
                  )}
                  {scanFeedback.kind === 'error' && onQuickCreateProduct && (
                    <button
                      type="button"
                      onClick={() => openQuickProductModal(barcodeScanInput)}
                      className="px-2.5 py-0.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/50 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <PackagePlus className="w-3 h-3" />
                      <span>+ تعريف كصنف جديد بالباركود</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setScanFeedback(null)}
                    className="text-slate-500 hover:text-slate-900"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* 4. DOMINANT FULL-HEIGHT ERP SPREADSHEET GRID — WITH HORIZONTAL SCROLL CONTROLS & HIDDEN COST FIELD */}
            {gridScrollOverflow && (
              <div className="no-print flex items-center justify-between gap-2 px-2.5 py-1 bg-[#141925] border border-[#252E40] rounded text-[11px]">
                <div className="flex items-center gap-1.5 text-[#C2C9D6]">
                  <span className="font-bold text-[#F0CF65]">تمرير جدول الفاتورة جانبياً:</span>
                  <span className="text-[10px] text-[#8B95A8] hidden sm:inline">
                    اسحب أو استخدم الأزرار لرؤية بقية الأعمدة بوضوح
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => scrollInvoiceGridBy(260)}
                    title="تمرير الجدول لليمين"
                    className="px-2 py-1 rounded bg-[#161C28] hover:bg-[#D4AF37]/20 text-[#F0CF65] border border-[#D4AF37]/40 inline-flex items-center gap-1 font-bold"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                    <span>يمين</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollInvoiceGridBy(-260)}
                    title="تمرير الجدول لليسار"
                    className="px-2 py-1 rounded bg-[#161C28] hover:bg-[#D4AF37]/20 text-[#F0CF65] border border-[#D4AF37]/40 inline-flex items-center gap-1 font-bold"
                  >
                    <span>يسار</span>
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
            {/* MOBILE ITEM ENTRY & CARDS (< md) */}
            <div className="md:hidden space-y-2.5">
              {/* Mobile Quick Search / Barcode + IMEI Entry Card */}
              <div className="bg-[#11151E] border border-[#D4AF37]/40 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#F0CF65] font-bold">
                  <span>إدراج صنف ({items.length}/{MAX_INVOICE_ITEMS})</span>
                  <span className="font-mono-num text-[10px] text-[#8B95A8]">
                    {selectedProduct ? `متوفر: ${selectedProduct.stockQty}` : 'ابحث بالاسم أو الباركود'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-[#D4AF37] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={barcodeScanInput}
                      onFocus={() => {
                        if (barcodeScanInput.trim()) setInlineItemMenuOpen(true);
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBarcodeScanInput(val);
                        setInlineItemMenuOpen(val.trim() !== '');
                        setHighlightedProdIdx(0);
                        if (autoAddOnBarcodeMatch && isHardwareScanBurst(val)) {
                          const added = addProductByBarcodeOrImei(val, true);
                          if (added) {
                            setNewRowBarcodeInput('');
                            setInlineItemMenuOpen(false);
                          }
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleColumnItemEnterKey();
                        }
                      }}
                      placeholder="ابحث باسم الصنف أو الباركود..."
                      className="w-full h-11 pr-8 pl-2.5 text-sm font-bold rounded-lg bg-[#0D1119] border border-[#252E40]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => openOnyxPickerModal('new', barcodeScanInput)}
                    className="h-11 px-3 text-xs font-bold bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/50 rounded-lg shrink-0"
                  >
                    القائمة
                  </button>
                  <button
                    type="button"
                    onClick={() => setCameraScannerTarget('invoice_pos')}
                    title="مسح بالكاميرا"
                    className="h-11 w-11 flex items-center justify-center bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/45 rounded-lg shrink-0"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                  {onQuickCreateProduct && (
                    <button
                      type="button"
                      onClick={() => openQuickProductModal(barcodeScanInput)}
                      title="صنف جديد"
                      className="h-11 w-11 flex items-center justify-center bg-[#161C28] text-[#F0CF65] border border-[#252E40] rounded-lg shrink-0"
                    >
                      <PackagePlus className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {inlineItemMenuOpen && barcodeScanInput.trim() !== '' && (
                  <div className="bg-[#0D1119] border border-[#D4AF37]/60 rounded-lg max-h-56 overflow-y-auto divide-y divide-[#252E40]">
                    {inlineFilteredProducts.length === 0 ? (
                      <div className="p-3 text-center text-xs text-[#C2C9D6] space-y-2">
                        <div>لا يوجد صنف مطابق لـ «{barcodeScanInput}»</div>
                        {onQuickCreateProduct && (
                          <button
                            type="button"
                            onClick={() => {
                              setInlineItemMenuOpen(false);
                              openQuickProductModal(barcodeScanInput);
                            }}
                            className="btn-gold px-3 py-2 text-xs rounded-lg inline-flex items-center gap-1"
                          >
                            <PackagePlus className="w-3.5 h-3.5" />
                            <span>+ تعريف كصنف جديد وإدراجه</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      inlineFilteredProducts.slice(0, 12).map((prod) => (
                        <button
                          key={`mob-ac-${prod.id}`}
                          type="button"
                          onClick={() => {
                            if (prod.requiresImei) {
                              handleSelectProduct(prod.id);
                              setBarcodeScanInput(prod.name);
                              setInlineItemMenuOpen(false);
                            } else {
                              handleQuickInsertProductFromColumn(prod);
                            }
                          }}
                          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-right active:bg-[#D4AF37]/20"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-[#F3EFE6] truncate">{prod.name}</div>
                            <div className="text-[10px] text-[#8B95A8]">
                              المتوفر:{' '}
                              <span className={prod.stockQty > 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                                {prod.stockQty} {prod.unit || 'حبه'}
                              </span>
                            </div>
                          </div>
                          <span className="font-mono-num text-xs font-extrabold text-[#F0CF65] shrink-0" dir="ltr">
                            {formatMoney(computeUnitPriceForProduct(prod), invoiceCurrency)}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {selectedProduct && (
                  <div className="p-2.5 bg-[#161C28] border border-[#D4AF37]/40 rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#F0CF65] truncate">{selectedProduct.name}</span>
                      <button
                        type="button"
                        onClick={resetDraftEntry}
                        className="p-1 text-[#8B95A8] hover:text-rose-400"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#8B95A8] mb-0.5">الكمية</label>
                        <input
                          type="number"
                          min={0.001}
                          step="any"
                          disabled={Boolean(itemImei.trim() || selectedProduct.requiresImei)}
                          value={itemQty}
                          onChange={(e) => setItemQty(Math.max(0.001, Number(e.target.value) || 1))}
                          className="w-full h-10 px-2 text-center font-mono-num font-bold rounded bg-[#0D1119] border border-[#252E40]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#8B95A8] mb-0.5">السعر ({invoiceCurrency})</label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          dir="ltr"
                          value={itemPrice}
                          onChange={(e) => {
                            itemPriceEditedRef.current = true;
                            setItemPrice(Math.max(0, Number(e.target.value) || 0));
                          }}
                          className="w-full h-10 px-2 text-center font-mono-num font-bold rounded bg-[#0D1119] border border-[#252E40]"
                        />
                      </div>
                    </div>
                    {(selectedProduct.requiresImei || itemImei) && (
                      <div className="flex items-center gap-1.5">
                        {invoiceType === 'sale' && availableImeisForSelected.length > 0 ? (
                          <div className="w-full">
                            <SearchableSelect
                              options={imeiOptions}
                              value={itemImei}
                              onChange={setItemImei}
                              emptyOptionLabel="اختر رقم IMEI المتاح..."
                              searchPlaceholder="ابحث برقم IMEI..."
                            />
                          </div>
                        ) : (
                          <>
                            <input
                              type="text"
                              dir="ltr"
                              value={itemImei}
                              onChange={(e) => setItemImei(e.target.value)}
                              placeholder="رقم IMEI / السيريال..."
                              className="flex-1 h-10 px-2 text-xs font-mono-num rounded bg-[#0D1119] border border-[#252E40]"
                            />
                            <button
                              type="button"
                              onClick={() => setCameraScannerTarget('item_imei')}
                              className="h-10 px-2.5 bg-[#0D1119] text-[#F0CF65] border border-[#D4AF37]/45 rounded"
                            >
                              <Camera className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleAddItem}
                      className="btn-gold w-full h-10 text-xs font-bold rounded-lg"
                    >
                      + إدراج الصنف في الفاتورة
                    </button>
                  </div>
                )}
              </div>

              {/* Mobile Item Cards List */}
              {items.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#8B95A8] border border-dashed border-[#252E40] rounded-xl bg-[#0D1119]">
                  لا توجد أصناف مضافة بعد — ابحث بالأعلى أو امسح الباركود للإضافة.
                </div>
              ) : (
                <div className="space-y-2 max-h-[54dvh] overflow-y-auto pr-0.5">
                  {items.map((it, idx) => {
                    const prodRef = products.find((p) => p.id === it.productId);
                    return (
                      <div
                        key={`mob-card-${it.productId}-${idx}`}
                        className="bg-[#11151E] border border-[#252E40] rounded-xl p-2.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 text-[10px] font-mono-num font-bold bg-[#1C2333] text-[#F0CF65] rounded">
                                #{idx + 1}
                              </span>
                              <span className="text-xs font-bold text-[#F3EFE6] truncate">
                                {it.name}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[#8B95A8]">
                              {it.imei && (
                                <span className="px-1.5 py-0.5 bg-[#1C2333] border border-[#D4AF37]/35 text-[#F0CF65] font-mono-num rounded" dir="ltr">
                                  IMEI: {it.imei}
                                </span>
                              )}
                              <span>
                                المتوفر:{' '}
                                <strong className={(prodRef?.stockQty ?? 0) > 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                  {prodRef ? prodRef.stockQty : '—'}
                                </strong>
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openOnyxPickerModal(idx, '')}
                              title="تبديل الصنف"
                              className="w-9 h-9 flex items-center justify-center bg-[#161C28] text-[#F0CF65] border border-[#252E40] rounded-lg"
                            >
                              <Search className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveLineItem(idx)}
                              aria-label="حذف الصنف"
                              className="w-9 h-9 flex items-center justify-center bg-rose-500/10 text-rose-400 border border-rose-500/35 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-12 gap-2 items-center">
                          <div className="col-span-5 flex items-center">
                            <button
                              type="button"
                              disabled={Boolean(it.imei) || it.qty <= 0.001}
                              onClick={() =>
                                handleUpdateLineQty(idx, Math.max(0.001, Number((it.qty - 1).toFixed(4))))
                              }
                              className="w-9 h-10 bg-[#1C2333] border border-[#252E40] text-[#F3EFE6] font-bold rounded-r-lg disabled:opacity-40 shrink-0"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min={0.001}
                              step="any"
                              disabled={Boolean(it.imei)}
                              value={it.qty}
                              onChange={(e) => handleUpdateLineQty(idx, Number(e.target.value))}
                              className="w-full min-w-0 h-10 text-center text-sm font-mono-num font-extrabold bg-[#0D1119] border-y border-[#252E40]"
                            />
                            <button
                              type="button"
                              disabled={Boolean(it.imei)}
                              onClick={() => handleUpdateLineQty(idx, Number((it.qty + 1).toFixed(4)))}
                              className="w-9 h-10 bg-[#1C2333] border border-[#252E40] text-[#F3EFE6] font-bold rounded-l-lg disabled:opacity-40 shrink-0"
                            >
                              +
                            </button>
                          </div>
                          <div className="col-span-4" dir="ltr">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={it.unitPrice}
                              onChange={(e) => handleUpdateLinePrice(idx, Number(e.target.value))}
                              className="w-full h-10 px-2 text-center text-sm font-mono-num font-extrabold bg-[#0D1119] border border-[#252E40] rounded-lg"
                            />
                          </div>
                          <div className="col-span-3 text-left font-mono-num text-xs font-extrabold text-[#F0CF65]" dir="ltr">
                            {formatMoney(it.total, invoiceCurrency)}
                          </div>
                        </div>

                        <input
                          type="text"
                          value={it.note || ''}
                          maxLength={250}
                          onChange={(e) => handleUpdateLineNote(idx, e.target.value)}
                          placeholder="ملاحظة خاصة بهذا الصنف..."
                          className="w-full h-9 px-2.5 text-xs text-amber-100 bg-[#0D1119] border border-[#252E40] rounded-lg placeholder:text-[#8B95A8]"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Mobile Compact Subtotal Bar */}
              <div className="sticky bottom-1 z-20 flex items-center justify-between px-3 py-2 bg-[#141925]/95 backdrop-blur-xs border border-[#D4AF37]/45 rounded-xl text-xs shadow-lg">
                <div className="text-[#C2C9D6]">
                  الأصناف: <strong className="font-mono-num text-[#F0CF65]">{items.length}</strong> · الكمية:{' '}
                  <strong className="font-mono-num text-[#F0CF65]">
                    {Number(items.reduce((s, it) => s + it.qty, 0).toFixed(4))}
                  </strong>
                </div>
                <div className="font-mono-num font-extrabold text-sm text-[#F0CF65]" dir="ltr">
                  {formatMoney(subtotal, invoiceCurrency)}
                </div>
              </div>
            </div>

            <div
              ref={invoiceGridScrollRef}
              className={`hidden md:block overflow-x-auto scroll-smooth min-h-[340px] lg:min-h-[400px] border border-[#252E40] rounded bg-[#0D1119] ${
                (inlineItemMenuOpen && barcodeScanInput.trim() !== '') || editingRowIdx !== null
                  ? 'pb-64'
                  : ''
              }`}
            >
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#141925] text-[#F0CF65]">
                    <th className="py-2 px-1 text-center font-bold border border-[#252E40] w-7 text-[11px]">
                      م
                    </th>
                    <th className="py-2 px-3 text-right font-bold border border-[#252E40] min-w-[290px] sm:min-w-[380px] text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span>اسم الصنف (اضغط Enter للبحث)</span>
                        <label className="inline-flex items-center gap-1 text-[10px] font-medium cursor-pointer select-none opacity-85">
                          <input
                            type="checkbox"
                            checked={autoAddOnBarcodeMatch}
                            onChange={(e) => setAutoAddOnBarcodeMatch(e.target.checked)}
                            className="w-3 h-3 accent-[#D4AF37]"
                          />
                          <span>باركود تلقائي</span>
                        </label>
                      </div>
                    </th>
                    {canViewCost && (
                      <th className="no-print py-2 px-1.5 text-center font-bold border border-[#252E40] w-28 sm:w-32 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setShowHiddenCostField((prev) => !prev)}
                          title={
                            showHiddenCostField
                              ? 'إخفاء حقل سعر التكلفة عن الشاشة (يبقى مخفياً عند العميل)'
                              : 'إظهار حقل سعر التكلفة بالملي لجميع الأصناف'
                          }
                          className="inline-flex items-center justify-center gap-1 w-full text-[#F0CF65] hover:text-white transition-colors"
                        >
                          {showHiddenCostField ? (
                            <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-[#8B95A8] shrink-0" />
                          )}
                          <span>سعر التكلفة</span>
                        </button>
                      </th>
                    )}
                    <th className="py-2 px-1.5 text-center font-bold border border-[#252E40] w-24 sm:w-28 text-[11px]">
                      الرقم التسلسلي / الباركود
                    </th>
                    <th className="py-2 px-1 text-center font-bold border border-[#252E40] w-12 text-[11px]">
                      الوحدة
                    </th>
                    <th className="py-2 px-2 text-center font-bold border border-[#252E40] w-32 sm:w-36 text-sm">
                      الكمية
                    </th>
                    <th className="py-2 px-2 text-center font-bold border border-[#252E40] w-36 sm:w-44 text-sm">
                      سعر الوحدة
                    </th>
                    <th className="py-2 px-2 text-center font-bold border border-[#252E40] w-28 sm:w-32 text-xs">
                      الإجمالي
                    </th>
                    <th className="py-2 px-1 text-center font-bold border border-[#252E40] w-12 text-[10px]">
                      الرصيد
                    </th>
                    <th className="py-2 px-2 text-center font-bold border border-[#252E40] w-36 sm:w-44 text-[11px]">
                      الملاحظات
                    </th>
                    <th className="py-2 px-1 text-center font-bold border border-[#252E40] w-14 text-[10px]">
                      إجراء
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* EXISTING INVOICE LINE ITEMS — ITEM NAME FIRST, THEN BARCODE, UNIT, ENLARGED QTY & PRICE */}
                  {items.map((it, idx) => {
                    const prodRef = products.find((p) => p.id === it.productId);
                    const isOptsOpen = expandedItemIdx === idx;
                    const isRowSearching = editingRowIdx === idx;
                    const isBarcodeEditing = editingBarcodeRowIdx === idx;
                    const rate = exchangeRate > 0 ? exchangeRate : 1;
                    const rowBarcodeDisplay = prodRef?.barcode || it.sku || '';
                    return (
                      <Fragment key={`${it.productId}-${idx}`}>
                        <tr
                          onContextMenu={(e) =>
                            openItemSalesHistoryContextMenu(e, {
                              productId: it.productId,
                              productName: it.name,
                              sku: it.sku,
                              targetRowIdx: idx,
                            })
                          }
                          title="اضغط كليك يمين لعرض العملاء الأخيرين وأسعار بيع هذا الصنف"
                          className={
                            isOptsOpen || isRowSearching || isBarcodeEditing
                              ? 'bg-[#D4AF37]/10'
                              : idx % 2 === 1
                              ? 'bg-[#151B28]'
                              : 'bg-[#11151E]'
                          }
                        >
                          <td className="py-1.5 px-1 text-center font-mono-num font-bold text-[#F0CF65] border border-[#252E40] text-[11px]">
                            {idx + 1}
                          </td>

                          {/* 1. ENLARGED PRODUCT NAME COLUMN (FIRST ON RIGHT — LIKE IMG-20260110-WA0033.jpg) */}
                          <td className="py-1 px-1.5 border border-[#252E40] relative">
                            <div
                              ref={isRowSearching ? activeRowSearchRef : undefined}
                              className="relative"
                            >
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  data-inv-row={idx}
                                  data-inv-col="name"
                                  value={isRowSearching ? rowSearchQuery : it.name}
                                  onFocus={() => {
                                    setEditingRowIdx(idx);
                                    setRowSearchQuery(it.name);
                                    setRowHighlightIdx(0);
                                  }}
                                  onChange={(e) => {
                                    setEditingRowIdx(idx);
                                    setRowSearchQuery(e.target.value);
                                    setRowHighlightIdx(0);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'ArrowDown') {
                                      e.preventDefault();
                                      setRowHighlightIdx((prev) =>
                                        Math.min(prev + 1, Math.max(0, rowFilteredProducts.length - 1))
                                      );
                                    } else if (e.key === 'ArrowUp') {
                                      e.preventDefault();
                                      setRowHighlightIdx((prev) => Math.max(0, prev - 1));
                                    } else if (e.key === 'Escape') {
                                      setEditingRowIdx(null);
                                      setRowSearchQuery('');
                                    } else if (e.key === 'F9') {
                                      e.preventDefault();
                                      const queryText = isRowSearching ? rowSearchQuery : '';
                                      openOnyxPickerModal(idx, queryText === it.name ? '' : queryText);
                                    } else if (e.key === 'Enter' && !e.shiftKey) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const queryText = isRowSearching ? rowSearchQuery.trim() : '';
                                      const itemNameTrimmed = String(it?.name || '').trim();
                                      const isUnchanged =
                                        !isRowSearching || queryText === '' || queryText === itemNameTrimmed;
                                      if (!isUnchanged && rowFilteredProducts.length > 0) {
                                        const picked =
                                          rowFilteredProducts[
                                            Math.min(rowHighlightIdx, Math.max(0, rowFilteredProducts.length - 1))
                                          ];
                                        if (picked) {
                                          handleReplaceRowProduct(idx, picked);
                                          return;
                                        }
                                      }
                                      openOnyxPickerModal(idx, isUnchanged ? '' : queryText);
                                    }
                                  }}
                                  placeholder="اسم الصنف (اضغط Enter لفتح البحث الكبير)..."
                                  className="w-full h-9 px-2.5 text-sm sm:text-[15px] font-bold text-[#F3EFE6] bg-[#0D1119] border border-[#252E40] rounded"
                                />
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  data-enter-skip="true"
                                  onClick={() => openOnyxPickerModal(idx, '')}
                                  title="فتح نافذة البحث واختيار الصنف (F9)"
                                  className="px-1.5 h-9 text-[10px] font-bold bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/40 rounded hover:bg-[#D4AF37] hover:text-[#090B10] shrink-0"
                                >
                                  F9
                                </button>
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  data-enter-skip="true"
                                  onClick={() =>
                                    setOpenNoteItemIdx((prev) => (prev === idx ? null : idx))
                                  }
                                  title={
                                    it.note?.trim()
                                      ? `تعديل ملاحظة الصنف: ${it.note.trim()}`
                                      : 'إضافة ملاحظة خاصة بالصنف'
                                  }
                                  className={`px-1.5 h-9 text-[10px] font-bold border rounded inline-flex items-center gap-1 shrink-0 transition-colors ${
                                    openNoteItemIdx === idx || it.note?.trim()
                                      ? 'bg-amber-500/20 text-amber-300 border-amber-400/70 hover:bg-amber-500/30'
                                      : 'bg-[#161C28] text-[#C2C9D6] border-[#252E40] hover:border-[#D4AF37]/60 hover:text-[#F0CF65]'
                                  }`}
                                >
                                  <StickyNote className="w-3.5 h-3.5" />
                                  <span>ملاحظة</span>
                                </button>
                                {it.imei && (
                                  <span
                                    className="px-1.5 py-0.5 text-[10px] font-mono-num font-bold bg-[#1C2333] border border-[#D4AF37]/35 text-[#F0CF65] shrink-0 rounded"
                                    dir="ltr"
                                  >
                                    IMEI: {it.imei}
                                  </span>
                                )}
                              </div>

                              {openNoteItemIdx === idx ? (
                                <div className="mt-1 flex items-center gap-1">
                                  <input
                                    type="text"
                                    autoFocus
                                    data-enter-skip="true"
                                    value={it.note || ''}
                                    onChange={(e) => handleUpdateLineNote(idx, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === 'Escape') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setOpenNoteItemIdx(null);
                                      }
                                    }}
                                    placeholder="اكتب ملاحظة خاصة بهذا الصنف (ضمان، لون، حالة، مواصفات...)..."
                                    maxLength={250}
                                    className="w-full h-8 px-2 text-xs text-amber-100 bg-[#141A26] border border-amber-400/60 rounded placeholder:text-[#8B95A8]"
                                  />
                                  {it.note && (
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={() => handleUpdateLineNote(idx, '')}
                                      title="مسح الملاحظة"
                                      className="h-8 px-1.5 text-[10px] text-rose-300 bg-[#161C28] border border-rose-500/40 rounded hover:bg-rose-500/20 shrink-0"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => setOpenNoteItemIdx(null)}
                                    className="h-8 px-2 text-[10px] font-bold bg-amber-500/25 text-amber-200 border border-amber-400/50 rounded hover:bg-amber-500/35 shrink-0"
                                  >
                                    تم
                                  </button>
                                </div>
                              ) : (
                                it.note?.trim() && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => setOpenNoteItemIdx(idx)}
                                    title="اضغط لتعديل ملاحظة الصنف"
                                    className="mt-1 w-full text-right px-2 py-0.5 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/35 rounded flex items-center gap-1 hover:bg-amber-500/20 truncate"
                                  >
                                    <StickyNote className="w-3 h-3 text-amber-400 shrink-0" />
                                    <span className="truncate">{it.note.trim()}</span>
                                  </button>
                                )
                              )}

                              {/* Quick Inline Dropdown while typing in existing row */}
                              {isRowSearching && rowSearchQuery.trim() !== '' && rowSearchQuery !== it.name && (
                                <div className="absolute right-0 left-0 top-full mt-1 z-50 bg-[#11151E] border border-[#D4AF37] rounded-lg shadow-2xl max-h-60 overflow-y-auto">
                                  <div className="sticky top-0 z-10 bg-[#141925] text-[#F0CF65] px-2.5 py-1.5 flex items-center justify-between text-[10px] border-b border-[#252E40]">
                                    <span className="font-bold">
                                      نتائج سريعة ({rowFilteredProducts.length}) — اضغط Enter لفتح النافذة الكاملة
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setEditingRowIdx(null)}
                                      className="text-[#C2C9D6] hover:text-white"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                  {rowFilteredProducts.length === 0 ? (
                                    <div className="p-2.5 text-center text-[11px] text-[#8B95A8]">
                                      لا يوجد صنف مطابق لـ «{rowSearchQuery}»
                                    </div>
                                  ) : (
                                    <div className="divide-y divide-[#252E40]">
                                      {rowFilteredProducts.map((prod, pIdx) => {
                                        const pricePreview = computeUnitPriceForProduct(prod);
                                        const isHl = pIdx === rowHighlightIdx;
                                        return (
                                          <button
                                            key={prod.id}
                                            type="button"
                                            onMouseEnter={() => setRowHighlightIdx(pIdx)}
                                            onMouseDown={(ev) => {
                                              ev.preventDefault();
                                              handleReplaceRowProduct(idx, prod);
                                            }}
                                            className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-right text-xs transition-colors ${
                                              isHl ? 'bg-[#D4AF37]/15' : 'hover:bg-[#1C2333]'
                                            }`}
                                          >
                                            <div className="min-w-0">
                                              <div className="font-bold text-[#F3EFE6] truncate">
                                                {prod.name}{' '}
                                                <span className="text-[10px] font-mono-num text-[#8B95A8]">
                                                  ({prod.barcode || prod.sku})
                                                </span>
                                              </div>
                                              <div className="text-[10px] text-[#8B95A8]">
                                                المتوفر:{' '}
                                                <span
                                                  className={`font-mono-num font-bold ${
                                                    prod.stockQty > 0 ? 'text-emerald-400' : 'text-rose-400'
                                                  }`}
                                                >
                                                  {prod.stockQty} {prod.unit || 'حبه'}
                                                </span>
                                              </div>
                                            </div>
                                            <span
                                              className="font-mono-num font-bold text-[#F0CF65] shrink-0"
                                              dir="ltr"
                                            >
                                              {formatMoney(pricePreview, invoiceCurrency)}
                                            </span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 1b. HIDDEN STEALTH COST FIELD RIGHT NEXT TO ITEM (no-print) */}
                          {canViewCost && (
                            <td className="no-print py-1 px-1 text-center border border-[#252E40] bg-[#0B0F17]/70">
                              {(() => {
                                const activeRate =
                                  invoiceCurrency === settings.baseCurrency
                                    ? 1
                                    : normalizeExchangeRateValue(
                                        exchangeRate,
                                        invoiceCurrency,
                                        settings.baseCurrency
                                      );
                                const invNetFactor =
                                  subtotal > 0 ? Math.max(0, taxable / subtotal) : 1;
                                const isPurchaseMode =
                                  invoiceType === 'purchase' || invoiceType === 'purchase_return';
                                const recordedCostBase =
                                  Number(it.costPrice) > 0
                                    ? Number(it.costPrice)
                                    : Math.max(0, Number(prodRef?.costPrice || 0));
                                const purchaseNetUnitBase = convertToBaseExact(
                                  Math.max(0, Number(it.unitPrice) || 0) * invNetFactor,
                                  activeRate,
                                  6
                                );
                                const displayBaseCost = isPurchaseMode
                                  ? purchaseNetUnitBase > 0
                                    ? purchaseNetUnitBase
                                    : recordedCostBase
                                  : recordedCostBase;
                                const displayInvCost =
                                  invoiceCurrency === settings.baseCurrency
                                    ? displayBaseCost
                                    : convertBaseToForeignExact(displayBaseCost, activeRate, 6);
                                const isRevealed =
                                  showHiddenCostField || revealedCostRowKey === idx;

                                if (editingCostRowIdx === idx && !isPurchaseMode) {
                                  return (
                                    <input
                                      type="number"
                                      min={0}
                                      step="any"
                                      autoFocus
                                      dir="ltr"
                                      value={it.costPrice || recordedCostBase}
                                      onChange={(e) => {
                                        const val = roundExact(
                                          Math.max(0, Number(e.target.value) || 0),
                                          6
                                        );
                                        setItems((prev) =>
                                          prev.map((row, i) =>
                                            i === idx ? { ...row, costPrice: val } : row
                                          )
                                        );
                                        setHasUnsavedChanges(true);
                                      }}
                                      onBlur={() => setEditingCostRowIdx(null)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === 'Escape') {
                                          e.preventDefault();
                                          setEditingCostRowIdx(null);
                                        }
                                      }}
                                      className="w-full h-8 px-1.5 text-center text-xs font-mono-num font-bold bg-[#141925] text-[#F0CF65] border border-[#D4AF37] rounded focus:outline-none"
                                    />
                                  );
                                }

                                return (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => {
                                      if (!isPurchaseMode && isRevealed) {
                                        setEditingCostRowIdx(idx);
                                      } else {
                                        setRevealedCostRowKey((prev) =>
                                          prev === idx ? null : idx
                                        );
                                      }
                                    }}
                                    title={
                                      isPurchaseMode
                                        ? `تكلفة الشراء بالمحلي (${settings.baseCurrency}): ${formatExactCost(displayBaseCost, settings.baseCurrency, 6)}`
                                        : 'مرر الماوس أو اضغط لإظهار وتعديل سعر التكلفة بالملي'
                                    }
                                    className="group/costcell w-full min-h-[34px] px-1.5 py-0.5 rounded border border-dashed border-[#252E40] hover:border-[#D4AF37]/60 bg-[#11151E]/80 flex flex-col items-center justify-center transition-colors"
                                  >
                                    {isRevealed ? (
                                      <div className="flex flex-col items-center leading-tight" dir="ltr">
                                        <span className="font-mono-num font-bold text-[11px] text-[#F0CF65]">
                                          {formatExactCost(displayInvCost, invoiceCurrency, 6)}
                                        </span>
                                        {invoiceCurrency !== settings.baseCurrency && (
                                          <span className="font-mono-num text-[9px] text-[#8B95A8]">
                                            {formatExactCost(
                                              displayBaseCost,
                                              settings.baseCurrency,
                                              6
                                            )}
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      <>
                                        <span className="group-hover/costcell:hidden inline-flex items-center gap-1 text-[10px] font-mono-num text-[#64748B] tracking-widest">
                                          <EyeOff className="w-3 h-3 opacity-60" />
                                          <span>••••</span>
                                        </span>
                                        <div
                                          className="hidden group-hover/costcell:flex flex-col items-center leading-tight"
                                          dir="ltr"
                                        >
                                          <span className="font-mono-num font-bold text-[11px] text-[#F0CF65]">
                                            {formatExactCost(displayInvCost, invoiceCurrency, 6)}
                                          </span>
                                          {invoiceCurrency !== settings.baseCurrency && (
                                            <span className="font-mono-num text-[9px] text-[#8B95A8]">
                                              {formatExactCost(
                                                displayBaseCost,
                                                settings.baseCurrency,
                                                6
                                              )}
                                            </span>
                                          )}
                                        </div>
                                      </>
                                    )}
                                  </button>
                                );
                              })()}
                            </td>
                          )}

                          {/* 2. COMPACT BARCODE / SERIAL COLUMN */}
                          <td className="py-1 px-1 border border-[#252E40]" dir="ltr">
                            <input
                              type="text"
                              data-inv-row={idx}
                              data-inv-col="barcode"
                              value={isBarcodeEditing ? rowBarcodeQuery : rowBarcodeDisplay}
                              onFocus={() => {
                                setEditingBarcodeRowIdx(idx);
                                setRowBarcodeQuery(rowBarcodeDisplay);
                              }}
                              onBlur={() => {
                                setEditingBarcodeRowIdx(null);
                              }}
                              onChange={(e) => {
                                setEditingBarcodeRowIdx(idx);
                                setRowBarcodeQuery(e.target.value);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  if (rowBarcodeQuery.trim() === rowBarcodeDisplay.trim()) {
                                    setEditingBarcodeRowIdx(null);
                                    focusErpSelector(
                                      it.imei
                                        ? `[data-inv-row="${idx}"][data-inv-col="price"]`
                                        : `[data-inv-row="${idx}"][data-inv-col="qty"]`
                                    );
                                  } else {
                                    handleRowBarcodeCommit(idx, rowBarcodeQuery);
                                  }
                                } else if (e.key === 'F9') {
                                  e.preventDefault();
                                  openOnyxPickerModal(idx, rowBarcodeQuery);
                                } else if (e.key === 'Escape') {
                                  setEditingBarcodeRowIdx(null);
                                  setRowBarcodeQuery('');
                                }
                              }}
                              placeholder="باركود"
                              className="w-full h-9 px-1.5 text-[11px] font-mono-num font-semibold bg-[#0D1119] border border-[#252E40] rounded text-[#F3EFE6] text-center"
                            />
                          </td>

                          {/* 3. UNIT */}
                          <td className="py-1 px-1 text-center text-[11px] text-[#C2C9D6] border border-[#252E40]">
                            {prodRef?.unit || 'حبه'}
                          </td>

                          {/* 4. ENLARGED QUANTITY COLUMN */}
                          <td className="py-1 px-1 text-center border border-[#252E40]">
                            <div className="inline-flex items-center w-full justify-center">
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() =>
                                  handleUpdateLineQty(idx, Math.max(0.001, Number((it.qty - 1).toFixed(4))))
                                }
                                disabled={Boolean(it.imei) || it.qty <= 0.001}
                                className="w-7 h-9 border border-[#252E40] bg-[#1C2333] text-[#F3EFE6] hover:border-[#D4AF37] disabled:opacity-40 font-mono-num font-bold text-sm rounded-r shrink-0"
                              >
                                -
                              </button>
                              <input
                                type="number"
                                data-inv-row={idx}
                                data-inv-col="qty"
                                min={0.001}
                                step="any"
                                disabled={Boolean(it.imei)}
                                value={it.qty}
                                onChange={(e) =>
                                  handleUpdateLineQty(idx, Number(e.target.value))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    // Smooth ERP Enter flow: Quantity -> Unit Price
                                    focusErpSelector(`[data-inv-row="${idx}"][data-inv-col="price"]`, document, 12);
                                  }
                                }}
                                className="w-20 sm:w-24 h-9 text-center text-base font-mono-num font-extrabold border-y border-[#252E40] bg-[#0D1119]"
                              />
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() =>
                                  handleUpdateLineQty(idx, Number((it.qty + 1).toFixed(4)))
                                }
                                disabled={Boolean(it.imei)}
                                className="w-7 h-9 border border-[#252E40] bg-[#1C2333] text-[#F3EFE6] hover:border-[#D4AF37] disabled:opacity-40 font-mono-num font-bold text-sm rounded-l shrink-0"
                              >
                                +
                              </button>
                            </div>
                          </td>

                          {/* 5. ENLARGED UNIT PRICE COLUMN (with stealth hover-only cost corner on sales invoices — no-print) */}
                          <td
                            className="relative py-1 px-1.5 text-left font-mono-num border border-[#252E40]"
                            dir="ltr"
                          >
                            <input
                              type="number"
                              data-inv-row={idx}
                              data-inv-col="price"
                              min={0}
                              step="0.01"
                              value={it.unitPrice}
                              onChange={(e) =>
                                handleUpdateLinePrice(idx, Number(e.target.value))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  // Smooth ERP Enter flow: Unit Price -> Item Note
                                  focusErpSelector(`[data-inv-row="${idx}"][data-inv-col="note"]`, document, 12);
                                }
                              }}
                              className="w-full h-9 px-2 text-left text-base font-mono-num font-extrabold border border-[#252E40] rounded bg-[#0D1119]"
                            />
                            {canViewCost && (
                              <div className="no-print group/rowcost absolute top-0.5 right-0.5 z-20">
                                <span
                                  aria-hidden="true"
                                  className="block w-2 h-2 rounded-full bg-[#3A455C]/30 group-hover/rowcost:bg-[#D4AF37]/80 transition-colors cursor-default"
                                />
                                <div
                                  dir="rtl"
                                  className="pointer-events-none opacity-0 invisible group-hover/rowcost:opacity-100 group-hover/rowcost:visible transition-all duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-50 w-56 bg-[#0B0F17] border border-[#D4AF37]/55 rounded-lg shadow-2xl p-2 text-[10px] text-[#F3EFE6] space-y-1 text-right"
                                >
                                  {(() => {
                                    const activeRate =
                                      invoiceCurrency === settings.baseCurrency
                                        ? 1
                                        : normalizeExchangeRateValue(
                                            exchangeRate,
                                            invoiceCurrency,
                                            settings.baseCurrency
                                          );
                                    const invNetFactor =
                                      subtotal > 0 ? Math.max(0, taxable / subtotal) : 1;
                                    const isPurchaseMode =
                                      invoiceType === 'purchase' ||
                                      invoiceType === 'purchase_return';
                                    const resolvedBaseCost = isPurchaseMode
                                      ? convertToBaseExact(
                                          Math.max(0, Number(it.unitPrice) || 0) * invNetFactor,
                                          activeRate,
                                          6
                                        )
                                      : Number(it.costPrice) > 0
                                      ? Number(it.costPrice)
                                      : Math.max(0, Number(prodRef?.costPrice || 0));
                                    const unitCostInInv =
                                      invoiceCurrency === settings.baseCurrency
                                        ? resolvedBaseCost
                                        : convertBaseToForeignExact(resolvedBaseCost, activeRate, 6);
                                    const lineCostBase = roundExact(
                                      resolvedBaseCost * Math.max(0, Number(it.qty) || 0),
                                      6
                                    );
                                    const lineRevBase = convertToBaseExact(it.total, activeRate, 6);
                                    const lineProfitBase = roundExact(
                                      lineRevBase - lineCostBase,
                                      6
                                    );
                                    return (
                                      <>
                                        <div className="flex items-center justify-between gap-2 border-b border-[#252E40] pb-1">
                                          <span className="text-[#8B95A8]">تكلفة الوحدة:</span>
                                          <span className="font-mono-num font-bold text-[#F0CF65]" dir="ltr">
                                            {formatExactCost(unitCostInInv, invoiceCurrency, 6)}
                                          </span>
                                        </div>
                                        {invoiceCurrency !== settings.baseCurrency && (
                                          <div className="flex items-center justify-between gap-2 text-[9px] text-[#8B95A8]">
                                            <span>بالمحلي:</span>
                                            <span className="font-mono-num" dir="ltr">
                                              {formatExactCost(
                                                resolvedBaseCost,
                                                settings.baseCurrency,
                                                6
                                              )}
                                            </span>
                                          </div>
                                        )}
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-[#8B95A8]">إجمالي التكلفة:</span>
                                          <span className="font-mono-num font-semibold" dir="ltr">
                                            {formatExactCost(lineCostBase, settings.baseCurrency, 6)}
                                          </span>
                                        </div>
                                        {!isPurchaseMode && (
                                          <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-[#252E40]">
                                            <span className="text-[#8B95A8]">صافي السطر:</span>
                                            <span
                                              className={`font-mono-num font-extrabold ${
                                                lineProfitBase >= 0
                                                  ? 'text-emerald-400'
                                                  : 'text-rose-400'
                                              }`}
                                              dir="ltr"
                                            >
                                              {formatExactCost(
                                                lineProfitBase,
                                                settings.baseCurrency,
                                                6
                                              )}
                                            </span>
                                          </div>
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 6. LINE TOTAL */}
                          <td
                            className="py-1 px-2 text-left text-sm font-mono-num font-extrabold text-[#F0CF65] bg-[#161C28] border border-[#252E40]"
                            dir="ltr"
                          >
                            {formatMoney(it.total, invoiceCurrency)}
                          </td>

                          {/* 7. STOCK REFERENCE */}
                          <td className="py-1 px-1 text-center text-[11px] font-mono-num font-bold border border-[#252E40]">
                            <span
                              className={
                                (prodRef?.stockQty ?? 0) > 0 ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {prodRef ? prodRef.stockQty : '—'}
                            </span>
                          </td>

                          {/* 7b. DEDICATED ITEM NOTES COLUMN */}
                          <td className="py-1 px-1.5 border border-[#252E40]">
                            <input
                              type="text"
                              data-inv-row={idx}
                              data-inv-col="note"
                              value={it.note || ''}
                              maxLength={250}
                              onChange={(e) => handleUpdateLineNote(idx, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  // Smooth ERP Enter flow: Item Note -> Next Row Item Name (or New Item Row!)
                                  if (idx + 1 < items.length) {
                                    focusErpSelector(`[data-inv-row="${idx + 1}"][data-inv-col="name"]`, document, 12);
                                  } else {
                                    focusProductEntry();
                                  }
                                }
                              }}
                              placeholder="ملاحظة الصنف..."
                              className="w-full h-9 px-2 text-xs font-semibold text-amber-100 bg-[#0D1119] border border-[#252E40] focus:border-amber-400 rounded placeholder:text-[#8B95A8]"
                            />
                          </td>

                          {/* 8. ACTIONS */}
                          <td className="py-1 px-1 text-center border border-[#252E40]">
                            <div className="inline-flex items-center gap-0.5">
                              {prodRef && onUpdateProduct && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditProdModal(prodRef);
                                    setEditProdName(toUpperEnglishProductName(prodRef.name || ''));
                                    setEditProdBarcode(prodRef.barcode || '');
                                    setEditProdSku(prodRef.sku || '');
                                    setEditProdCost(Number(prodRef.costPrice) || 0);
                                    setEditProdRetail(Number(prodRef.retailPrice) || 0);
                                    setEditProdSemiWholesale(Number(prodRef.semiWholesalePrice) || 0);
                                    setEditProdWholesale(Number(prodRef.wholesalePrice) || 0);
                                    setEditProdMinStock(Number(prodRef.minStock) || 2);
                                  }}
                                  className={`p-1 text-[10px] font-bold border rounded transition-colors inline-flex items-center gap-0.5 ${
                                    !prodRef.barcode?.trim()
                                      ? 'bg-amber-500/20 text-amber-300 border-amber-400/60 hover:bg-amber-500/30'
                                      : 'bg-[#161C28] text-sky-300 border-[#252E40] hover:border-sky-400/60'
                                  }`}
                                  title={
                                    !prodRef.barcode?.trim()
                                      ? 'هذا الصنف بدون باركود — اضغط لتعديل الصنف أو ربط باركود'
                                      : 'تعديل بطاقة الصنف والأسعار والباركود'
                                  }
                                >
                                  {!prodRef.barcode?.trim() ? (
                                    <Barcode className="w-3 h-3" />
                                  ) : (
                                    <Pencil className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  setItemSalesHistoryMenu({
                                    productId: it.productId,
                                    productName: it.name,
                                    sku: it.sku,
                                    targetRowIdx: idx,
                                    x: rect.left,
                                    y: rect.bottom + 6,
                                  });
                                }}
                                className="p-1 text-[10px] font-bold bg-[#161C28] text-[#F0CF65] border border-[#252E40] hover:border-[#D4AF37]/60 rounded transition-colors"
                                title="آخر العملاء وأسعار بيع هذا الصنف (كليك يمين على الصنف)"
                              >
                                <History className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedItemIdx(isOptsOpen ? null : idx)}
                                className={`p-1 text-[10px] font-bold border rounded transition-colors ${
                                  isOptsOpen
                                    ? 'btn-gold'
                                    : 'bg-[#161C28] text-[#C2C9D6] border-[#252E40] hover:border-[#D4AF37]/60'
                                }`}
                                title="خيارات الصنف (IMEI، خصم السطر، الأسعار)"
                              >
                                {isOptsOpen ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <Settings2 className="w-3 h-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveLineItem(idx)}
                                className="p-1 text-rose-400 hover:bg-rose-500/15 border border-rose-500/35 rounded"
                                aria-label="حذف السطر"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Per-Item Precision Options Drawer inside the Onyx Pro Grid */}
                        {isOptsOpen && (
                          <tr className="bg-[#161C28] border-b-2 border-[#D4AF37]/40">
                            <td colSpan={canViewCost ? 11 : 10} className="p-3 space-y-2.5 border border-[#252E40]">
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
                                <div>
                                  <label className="block font-bold text-[#C2C9D6] mb-1">
                                    تعديل اسم / بيان الصنف بالفاتورة
                                  </label>
                                  <input
                                    type="text"
                                    value={it.name}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setItems((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, name: val } : row
                                        )
                                      );
                                      setHasUnsavedChanges(true);
                                    }}
                                    className="w-full px-2 py-1 rounded"
                                  />
                                </div>

                                <div>
                                  <label className="block font-bold text-amber-300 mb-1">
                                    ملاحظة خاصة بالصنف (تظهر في الطباعة وواتساب)
                                  </label>
                                  <input
                                    type="text"
                                    value={it.note || ''}
                                    maxLength={250}
                                    onChange={(e) => handleUpdateLineNote(idx, e.target.value)}
                                    placeholder="مثال: ضمان سنة / لون أسود / بدون كرتون..."
                                    className="w-full px-2 py-1 rounded border border-amber-400/40"
                                  />
                                </div>

                                <div>
                                  <label className="block font-bold text-[#C2C9D6] mb-1">
                                    رقم IMEI / السيريال
                                  </label>
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={it.imei || ''}
                                    onChange={(e) => {
                                      const val = e.target.value.trim();
                                      if (val) {
                                        const check = validateDraftOrLineImei(
                                          prodRef || ({ id: it.productId } as Product),
                                          val,
                                          idx
                                        );
                                        if (!check.ok) {
                                          setScanFeedback({ kind: 'error', message: check.message });
                                          return;
                                        }
                                      }
                                      setItems((prev) =>
                                        prev.map((row, i) =>
                                          i === idx
                                            ? {
                                                ...row,
                                                imei: val || undefined,
                                                qty: val ? 1 : row.qty,
                                                total: safeMul(
                                                  val ? 1 : Number(row.qty) || 0,
                                                  Number(row.unitPrice) || 0,
                                                  2
                                                ),
                                              }
                                            : row
                                        )
                                      );
                                      setHasUnsavedChanges(true);
                                    }}
                                    placeholder="أدخل أو امسح IMEI..."
                                    className="w-full px-2 py-1 font-mono-num rounded"
                                  />
                                </div>

                                <div>
                                  <label className="block font-bold text-[#C2C9D6] mb-1">
                                    خصم خاص على الصنف (%)
                                  </label>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      step="any"
                                      dir="ltr"
                                      value={itemOptionDiscount[idx] ?? 0}
                                      onChange={(e) =>
                                        setItemOptionDiscount((prev) => ({
                                          ...prev,
                                          [idx]: Math.min(
                                            100,
                                            Math.max(0, Number(e.target.value) || 0)
                                          ),
                                        }))
                                      }
                                      className="w-20 px-2 py-1 font-mono-num rounded"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const pct = itemOptionDiscount[idx] ?? 0;
                                        if (pct <= 0) return;
                                        const nextPrice = Number(
                                          ((Number(it.unitPrice) || 0) * (1 - pct / 100)).toFixed(2)
                                        );
                                        handleUpdateLinePrice(idx, nextPrice);
                                        setItemOptionDiscount((prev) => ({ ...prev, [idx]: 0 }));
                                      }}
                                      className="btn-gold px-2.5 py-1 rounded whitespace-nowrap"
                                    >
                                      تطبيق الخصم
                                    </button>
                                  </div>
                                </div>

                                <div>
                                  <label className="block font-bold text-[#C2C9D6] mb-1">
                                    سعر التكلفة المرجعي ({settings.baseCurrency})
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    dir="ltr"
                                    value={it.costPrice}
                                    onChange={(e) => {
                                      const val = Math.max(0, Number(e.target.value) || 0);
                                      setItems((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, costPrice: val } : row
                                        )
                                      );
                                      setHasUnsavedChanges(true);
                                    }}
                                    className="w-full px-2 py-1 font-mono-num rounded"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#252E40] text-[11px]">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {prodRef && (
                                    <>
                                      <span className="text-[#8B95A8] font-bold">
                                        تبديل شريحة السعر:
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpdateLinePrice(
                                            idx,
                                            resolveLatestSellingPriceInCurrency(
                                              prodRef,
                                              invoices,
                                              settings,
                                              invoiceCurrency,
                                              rate,
                                              'retail'
                                            )
                                          )
                                        }
                                        className="px-2 py-0.5 bg-[#11151E] border border-[#252E40] hover:border-[#D4AF37] font-semibold text-[#F3EFE6] rounded"
                                      >
                                        قطاعي (
                                        {formatMoney(
                                          resolveLatestSellingPriceInCurrency(
                                            prodRef,
                                            invoices,
                                            settings,
                                            invoiceCurrency,
                                            rate,
                                            'retail'
                                          ),
                                          invoiceCurrency
                                        )}
                                        )
                                      </button>
                                      {prodRef.semiWholesalePrice ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleUpdateLinePrice(
                                              idx,
                                              invoiceCurrency === settings.baseCurrency
                                                ? prodRef.semiWholesalePrice!
                                                : convertBaseToForeign(
                                                    prodRef.semiWholesalePrice!,
                                                    rate
                                                  )
                                            )
                                          }
                                          className="px-2 py-0.5 bg-[#11151E] border border-[#252E40] hover:border-[#D4AF37] font-semibold text-[#F3EFE6] rounded"
                                        >
                                          نصف جملة (
                                          {formatMoney(
                                            invoiceCurrency === settings.baseCurrency
                                              ? prodRef.semiWholesalePrice
                                              : convertBaseToForeign(
                                                  prodRef.semiWholesalePrice,
                                                  rate
                                                ),
                                            invoiceCurrency
                                          )}
                                          )
                                        </button>
                                      ) : null}
                                      {prodRef.wholesalePrice ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleUpdateLinePrice(
                                              idx,
                                              invoiceCurrency === settings.baseCurrency
                                                ? prodRef.wholesalePrice!
                                                : convertBaseToForeign(
                                                    prodRef.wholesalePrice!,
                                                    rate
                                                  )
                                            )
                                          }
                                          className="px-2 py-0.5 bg-[#11151E] border border-[#252E40] hover:border-[#D4AF37] font-semibold text-[#F3EFE6] rounded"
                                        >
                                          جملة (
                                          {formatMoney(
                                            invoiceCurrency === settings.baseCurrency
                                              ? prodRef.wholesalePrice
                                              : convertBaseToForeign(prodRef.wholesalePrice, rate),
                                            invoiceCurrency
                                          )}
                                          )
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpdateLinePrice(
                                            idx,
                                            invoiceCurrency === settings.baseCurrency
                                              ? prodRef.costPrice
                                              : convertBaseToForeign(prodRef.costPrice, rate)
                                          )
                                        }
                                        className="px-2 py-0.5 bg-[#D4AF37]/15 border border-[#D4AF37]/40 hover:border-[#D4AF37] font-semibold text-[#F0CF65] rounded"
                                      >
                                        تكلفة (
                                        {formatMoney(
                                          invoiceCurrency === settings.baseCurrency
                                            ? prodRef.costPrice
                                            : convertBaseToForeign(prodRef.costPrice, rate),
                                          invoiceCurrency
                                        )}
                                        )
                                      </button>
                                    </>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {prodRef && onUpdateProduct && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditProdModal(prodRef);
                                          setEditProdName(toUpperEnglishProductName(prodRef.name || ''));
                                          setEditProdBarcode(prodRef.barcode || '');
                                          setEditProdSku(prodRef.sku || '');
                                          setEditProdCost(Number(prodRef.costPrice) || 0);
                                          setEditProdRetail(Number(prodRef.retailPrice) || 0);
                                          setEditProdSemiWholesale(Number(prodRef.semiWholesalePrice) || 0);
                                          setEditProdWholesale(Number(prodRef.wholesalePrice) || 0);
                                          setEditProdMinStock(Number(prodRef.minStock) || 2);
                                        }}
                                        className="px-2.5 py-1 font-bold bg-amber-600 text-white border border-amber-500 hover:bg-amber-500 rounded inline-flex items-center gap-1 whitespace-nowrap"
                                      >
                                        <Barcode className="w-3 h-3" />
                                        <span>
                                          {!prodRef.barcode?.trim()
                                            ? 'تعديل الصنف / ربط باركود'
                                            : 'تعديل بطاقة الصنف والباركود'}
                                        </span>
                                      </button>
                                      {(() => {
                                        const activeRate =
                                          invoiceCurrency === settings.baseCurrency
                                            ? 1
                                            : normalizeExchangeRateValue(
                                                exchangeRate,
                                                invoiceCurrency,
                                                settings.baseCurrency
                                              );
                                        const invNetFactor =
                                          subtotal > 0 ? Math.max(0, taxable / subtotal) : 1;
                                        const priorPostedQty =
                                          editingInvoice && editingInvoice.invoiceType === 'purchase'
                                            ? editingInvoice.items
                                                .filter((r) => r.productId === prodRef.id)
                                                .reduce(
                                                  (s, r) => s + Math.max(0, Number(r.qty) || 0),
                                                  0
                                                )
                                            : 0;
                                        const effectiveOldStock = Math.max(
                                          0,
                                          Number(prodRef.stockQty || 0) - priorPostedQty
                                        );
                                        const sameProdRows = items.filter(
                                          (r) => r.productId === prodRef.id
                                        );
                                        const aggQty = sameProdRows.reduce(
                                          (s, r) => s + Math.max(1, Number(r.qty) || 1),
                                          0
                                        );
                                        const aggTotalBase = convertToBaseExact(
                                          sameProdRows.reduce(
                                            (s, r) =>
                                              s +
                                              Math.max(1, Number(r.qty) || 1) *
                                                Math.max(0, Number(r.unitPrice) || 0) *
                                                invNetFactor,
                                            0
                                          ),
                                          activeRate,
                                          6
                                        );
                                        const netUnitBase = convertToBaseExact(
                                          Math.max(0, Number(it.unitPrice) || 0) * invNetFactor,
                                          activeRate,
                                          6
                                        );
                                        const previewAvgCost =
                                          invoiceType === 'purchase' &&
                                          effectiveOldStock > 0 &&
                                          aggQty > 0 &&
                                          aggTotalBase > 0
                                            ? computeWeightedAverageCost(
                                                effectiveOldStock,
                                                prodRef.costPrice,
                                                aggQty,
                                                aggTotalBase,
                                                6
                                              )
                                            : aggQty > 0 && aggTotalBase > 0
                                            ? roundExact(aggTotalBase / aggQty, 6)
                                            : netUnitBase;

                                        return (
                                          <>
                                            <button
                                              type="button"
                                              onClick={async () => {
                                                const patch =
                                                  invoiceType === 'purchase' ||
                                                  invoiceType === 'purchase_return'
                                                    ? { costPrice: previewAvgCost }
                                                    : {
                                                        retailPrice: convertToBase(
                                                          it.unitPrice,
                                                          activeRate
                                                        ),
                                                      };
                                                await onUpdateProduct(prodRef.id, patch);
                                                setItemCatalogSavedIdx(idx);
                                                setTimeout(() => setItemCatalogSavedIdx(null), 2500);
                                              }}
                                              className="px-2.5 py-1 font-bold bg-emerald-700 text-white border border-emerald-600 hover:bg-emerald-600 rounded whitespace-nowrap"
                                            >
                                              {itemCatalogSavedIdx === idx
                                                ? 'تم تحديث سعر المخزون ✓'
                                                : invoiceType === 'purchase' && effectiveOldStock > 0
                                                ? `اعتماد الوسط (${formatExactCost(
                                                    previewAvgCost,
                                                    settings.baseCurrency,
                                                    6
                                                  )})`
                                                : invoiceType === 'purchase' ||
                                                  invoiceType === 'purchase_return'
                                                ? 'اعتماد كسعر تكلفة بالمخزون'
                                                : 'اعتماد كسعر بيع بالمخزون'}
                                            </button>
                                            {invoiceType === 'purchase' &&
                                              effectiveOldStock > 0 &&
                                              aggTotalBase > 0 && (
                                                <span className="px-2 py-0.5 text-[10px] font-semibold bg-sky-900/60 text-sky-100 border border-[#D9B23B]/50 rounded whitespace-nowrap">
                                                  متوسط تلقائي عند الحفظ:{' '}
                                                  <strong className="font-mono-num">
                                                    {formatExactCost(previewAvgCost, settings.baseCurrency, 6)}
                                                  </strong>
                                                </span>
                                              )}
                                          </>
                                        );
                                      })()}
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (items.length >= MAX_INVOICE_ITEMS) {
                                        setScanFeedback({
                                          kind: 'error',
                                          message: `تم الوصول للحد الأقصى للأصناف في الفاتورة الواحدة (${MAX_INVOICE_ITEMS} صنفاً).`,
                                        });
                                        return;
                                      }
                                      setItems((prev) =>
                                        prev.length >= MAX_INVOICE_ITEMS
                                          ? prev
                                          : [
                                              ...prev.slice(0, idx + 1),
                                              { ...it, imei: undefined, imeiId: undefined },
                                              ...prev.slice(idx + 1),
                                            ]
                                      );
                                      setHasUnsavedChanges(true);
                                    }}
                                    className="px-2.5 py-1 font-bold bg-[#11151E] border border-[#252E40] text-[#F3EFE6] hover:border-[#D4AF37] rounded inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Copy className="w-3 h-3 text-[#D4AF37]" />
                                    <span>تكرار السطر</span>
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}

                  {/* ACTIVE ERP INLINE ENTRY ROW — ITEM NAME FIRST, THEN BARCODE, UNIT, ENLARGED QTY & PRICE */}
                  <tr className="bg-[#D4AF37]/[0.07] border-t-2 border-[#D4AF37]/50 align-middle">
                    <td className="py-1.5 px-1 text-center text-[11px] font-mono-num font-bold text-[#F0CF65] border border-[#252E40]">
                      {items.length + 1}
                    </td>

                    {/* 1. ENLARGED PRODUCT NAME SEARCH COLUMN (FIRST ON RIGHT — PRESS ENTER -> OPENS SEARCH WINDOW) */}
                    <td className="py-1.5 px-1.5 border border-[#252E40]">
                      <div ref={inlineItemContainerRef} className="relative space-y-1">
                        <div className="flex items-center gap-1">
                          <div className="relative flex-1 min-w-[240px]">
                            <Search className="w-4 h-4 text-[#D4AF37] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              ref={barcodeInputRef}
                              data-barcode-input="true"
                              type="text"
                              value={barcodeScanInput}
                              onContextMenu={(e) => {
                                if (selectedProduct) {
                                  openItemSalesHistoryContextMenu(e, {
                                    productId: selectedProduct.id,
                                    productName: selectedProduct.name,
                                    sku: selectedProduct.sku,
                                    targetRowIdx: 'new',
                                  });
                                } else {
                                  const q = barcodeScanInput.trim().toLowerCase();
                                  if (q) {
                                    const matchedProd = products.find(
                                      (p) =>
                                        p.name.trim().toLowerCase() === q ||
                                        String(p.barcode || '').trim().toLowerCase() === q ||
                                        String(p.sku || '').trim().toLowerCase() === q
                                    );
                                    if (matchedProd) {
                                      openItemSalesHistoryContextMenu(e, {
                                        productId: matchedProd.id,
                                        productName: matchedProd.name,
                                        sku: matchedProd.sku,
                                        targetRowIdx: 'new',
                                      });
                                    }
                                  }
                                }
                              }}
                              onFocus={() => {
                                if (barcodeScanInput.trim()) {
                                  setInlineItemMenuOpen(true);
                                }
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBarcodeScanInput(val);
                                setInlineItemMenuOpen(val.trim() !== '');
                                setHighlightedProdIdx(0);
                                if (autoAddOnBarcodeMatch && isHardwareScanBurst(val)) {
                                  const added = addProductByBarcodeOrImei(val, true);
                                  if (added) {
                                    setNewRowBarcodeInput('');
                                    setInlineItemMenuOpen(false);
                                  }
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  setInlineItemMenuOpen(true);
                                  setHighlightedProdIdx((prev) =>
                                    Math.min(
                                      prev + 1,
                                      Math.max(0, inlineFilteredProducts.length - 1)
                                    )
                                  );
                                } else if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  setHighlightedProdIdx((prev) => Math.max(0, prev - 1));
                                } else if (e.key === 'Escape') {
                                  setInlineItemMenuOpen(false);
                                } else if (e.key === 'F9') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openOnyxPickerModal('new', barcodeScanInput);
                                } else if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (e.shiftKey && !barcodeScanInput.trim()) {
                                    setInlineItemMenuOpen(false);
                                    focusCurrencySelector();
                                  } else {
                                    handleColumnItemEnterKey();
                                  }
                                }
                              }}
                              placeholder="اضغط Enter لفتح بحث الأصناف الكبير أو امسح الباركود..."
                              className="w-full h-10 pr-8 pl-2.5 text-sm sm:text-[15px] font-bold rounded"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => openOnyxPickerModal('new', barcodeScanInput)}
                            title="فتح نافذة البحث واختيار الصنف (Enter / F9)"
                            className="px-2 h-10 text-xs font-bold bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/50 rounded hover:bg-[#D4AF37] hover:text-[#090B10] shrink-0 whitespace-nowrap"
                          >
                            F9
                          </button>

                          {onQuickCreateProduct && (
                            <button
                              type="button"
                              onClick={() =>
                                openQuickProductModal(newRowBarcodeInput || barcodeScanInput)
                              }
                              title="تعريف صنف جديد سريعاً"
                              className="px-2 h-10 bg-[#161C28] text-[#F0CF65] border border-[#252E40] rounded hover:border-[#D4AF37] shrink-0"
                            >
                              <PackagePlus className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {/* Optional IMEI selector only shown when a selected product requires IMEI or user typed an IMEI */}
                        {(selectedProduct || itemImei) && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {selectedProduct && (
                              <div
                                onContextMenu={(e) =>
                                  openItemSalesHistoryContextMenu(e, {
                                    productId: selectedProduct.id,
                                    productName: selectedProduct.name,
                                    sku: selectedProduct.sku,
                                    targetRowIdx: 'new',
                                  })
                                }
                                title="اضغط كليك يمين لعرض آخر العملاء وأسعار بيع هذا الصنف"
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#D4AF37]/15 border border-[#D4AF37]/45 text-[#F0CF65] text-[11px] font-bold rounded cursor-context-menu"
                              >
                                <span>{selectedProduct.name}</span>
                                <button
                                  type="button"
                                  onClick={resetDraftEntry}
                                  className="text-[#F0CF65] hover:text-rose-400"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                            <div className="flex items-center gap-1 flex-1 min-w-[160px]">
                              {invoiceType === 'sale' && availableImeisForSelected.length > 0 ? (
                                <div className="w-full">
                                  <SearchableSelect
                                    options={imeiOptions}
                                    value={itemImei}
                                    onChange={setItemImei}
                                    emptyOptionLabel="اختر رقم IMEI المتاح بالمخزون..."
                                    searchPlaceholder="ابحث برقم IMEI أو اللون..."
                                  />
                                </div>
                              ) : (
                                <>
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={itemImei}
                                    onChange={(e) => setItemImei(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (selectedProduct) handleAddItem();
                                        else handleColumnItemEnterKey();
                                      }
                                    }}
                                    placeholder="رقم IMEI / السيريال..."
                                    className="w-full px-2 py-1 text-[11px] font-mono-num rounded"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setCameraScannerTarget('item_imei')}
                                    title="مسح IMEI بالكاميرا"
                                    className="px-2 py-1 bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/45 rounded hover:bg-[#D4AF37] hover:text-[#090B10] shrink-0"
                                  >
                                    <Camera className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}

                        {/* INSTANT AUTOCOMPLETE DROPDOWN DIRECTLY UNDER THE PRODUCT COLUMN */}
                        {inlineItemMenuOpen && barcodeScanInput.trim() !== '' && (
                          <div className="absolute right-0 left-0 top-full mt-1 z-50 bg-[#11151E] border border-[#D4AF37] rounded-lg shadow-2xl max-h-72 overflow-y-auto">
                            <div className="sticky top-0 z-10 bg-[#141925] text-[#F0CF65] px-2.5 py-1.5 flex items-center justify-between text-[11px] border-b border-[#252E40]">
                              <span className="font-bold">
                                {barcodeScanInput.trim()
                                  ? `نتائج البحث (${inlineFilteredProducts.length})`
                                  : `قائمة الأصناف السريعة (${inlineFilteredProducts.length})`}{' '}
                                — Enter للاختيار والانتقال للعدد | F9 للبحث الموسّع
                              </span>
                              <button
                                type="button"
                                onClick={() => setInlineItemMenuOpen(false)}
                                className="text-[#C2C9D6] hover:text-white"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {inlineFilteredProducts.length === 0 ? (
                              <div className="p-3 text-center space-y-2">
                                <div className="text-xs font-semibold text-[#C2C9D6]">
                                  لا يوجد صنف مطابق للبحث «{barcodeScanInput}»
                                </div>
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                  {barcodeScanInput.trim() && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        addProductByBarcodeOrImei(barcodeScanInput, false)
                                      }
                                      className="px-3 py-1.5 text-xs font-bold bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/45 rounded inline-flex items-center gap-1"
                                    >
                                      <Barcode className="w-3.5 h-3.5" />
                                      <span>فحص بالباركود / IMEI</span>
                                    </button>
                                  )}
                                  {onUpdateProduct && barcodeScanInput.trim() && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInlineItemMenuOpen(false);
                                        setLinkBarcodeTargetProdId('');
                                        setLinkBarcodeModal({ barcode: barcodeScanInput.trim() });
                                      }}
                                      className="px-3 py-1.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded inline-flex items-center gap-1"
                                    >
                                      <Barcode className="w-3.5 h-3.5" />
                                      <span>ربط الباركود بصنف موجود</span>
                                    </button>
                                  )}
                                  {onQuickCreateProduct && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInlineItemMenuOpen(false);
                                        openQuickProductModal(barcodeScanInput);
                                      }}
                                      className="btn-gold px-3 py-1.5 text-xs rounded inline-flex items-center gap-1"
                                    >
                                      <PackagePlus className="w-3.5 h-3.5" />
                                      <span>+ تعريف كصنف جديد وإدخاله الآن</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="divide-y divide-[#252E40]">
                                {inlineFilteredProducts.map((prod, pIdx) => {
                                  const unitPricePreview = computeUnitPriceForProduct(prod);
                                  const isHighlighted = pIdx === highlightedProdIdx;
                                  return (
                                    <div
                                      key={prod.id}
                                      onMouseEnter={() => setHighlightedProdIdx(pIdx)}
                                      onContextMenu={(e) =>
                                        openItemSalesHistoryContextMenu(e, {
                                          productId: prod.id,
                                          productName: prod.name,
                                          sku: prod.sku,
                                          targetRowIdx: null,
                                        })
                                      }
                                      className={`px-2.5 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                                        isHighlighted ? 'bg-[#D4AF37]/15' : 'hover:bg-[#1C2333]'
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => handleQuickInsertProductFromColumn(prod)}
                                        className="flex-1 text-right"
                                      >
                                        <div className="font-bold text-[#F3EFE6] flex flex-wrap items-center gap-1.5">
                                          <span>{prod.name}</span>
                                          <span className="text-[10px] font-mono-num px-1.5 py-0.5 bg-[#1C2333] text-[#C2C9D6] rounded">
                                            {prod.sku}
                                          </span>
                                          {prod.barcode && (
                                            <span className="text-[10px] font-mono-num text-[#F0CF65]">
                                              باركود: {prod.barcode}
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[10px] text-[#8B95A8] mt-0.5">
                                          المتوفر:{' '}
                                          <span
                                            className={`font-mono-num font-bold ${
                                              prod.stockQty > 0
                                                ? 'text-emerald-400'
                                                : 'text-rose-400'
                                            }`}
                                          >
                                            {prod.stockQty} {prod.unit || 'حبه'}
                                          </span>
                                        </div>
                                      </button>

                                      <div className="flex items-center gap-2 shrink-0">
                                        <span
                                          className="font-mono-num font-bold text-[#F0CF65]"
                                          dir="ltr"
                                        >
                                          {formatMoney(unitPricePreview, invoiceCurrency)}
                                        </span>
                                        {prod.requiresImei && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              handleSelectProduct(prod.id);
                                              setBarcodeScanInput(prod.name);
                                              setNewRowBarcodeInput(prod.barcode || prod.sku);
                                              setInlineItemMenuOpen(false);
                                            }}
                                            className="px-2 py-1 text-[10px] font-bold bg-[#161C28] border border-[#D4AF37]/45 text-[#F0CF65] rounded hover:bg-[#D4AF37] hover:text-[#090B10]"
                                            title="اختيار رقم IMEI قبل الإضافة"
                                          >
                                            IMEI
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* 1b. HIDDEN STEALTH COST FIELD NEXT TO NEW ITEM (no-print) */}
                    {canViewCost && (
                      <td className="no-print py-1.5 px-1 text-center border border-[#252E40] bg-[#0B0F17]/70">
                        {selectedProduct ? (
                          (() => {
                            const activeRate =
                              invoiceCurrency === settings.baseCurrency
                                ? 1
                                : normalizeExchangeRateValue(
                                    exchangeRate,
                                    invoiceCurrency,
                                    settings.baseCurrency
                                  );
                            const newBaseCost =
                              invoiceType === 'purchase' || invoiceType === 'purchase_return'
                                ? convertToBaseExact(Number(itemPrice) || 0, activeRate, 6) ||
                                  Number(selectedProduct.costPrice || 0)
                                : Number(selectedProduct.costPrice || 0);
                            const newInvCost =
                              invoiceCurrency === settings.baseCurrency
                                ? newBaseCost
                                : convertBaseToForeignExact(newBaseCost, activeRate, 6);
                            const isNewRevealed =
                              showHiddenCostField || revealedCostRowKey === 'new';
                            return (
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() =>
                                  setRevealedCostRowKey((prev) =>
                                    prev === 'new' ? null : 'new'
                                  )
                                }
                                title="مرر الماوس أو اضغط لإظهار تكلفة الصنف المحدد بالملي"
                                className="group/newcostcell w-full min-h-[38px] px-1.5 py-0.5 rounded border border-dashed border-[#252E40] hover:border-[#D4AF37]/60 bg-[#11151E]/80 flex flex-col items-center justify-center transition-colors"
                              >
                                {isNewRevealed ? (
                                  <div className="flex flex-col items-center leading-tight" dir="ltr">
                                    <span className="font-mono-num font-bold text-[11px] text-[#F0CF65]">
                                      {formatExactCost(newInvCost, invoiceCurrency, 6)}
                                    </span>
                                    {invoiceCurrency !== settings.baseCurrency && (
                                      <span className="font-mono-num text-[9px] text-[#8B95A8]">
                                        {formatExactCost(newBaseCost, settings.baseCurrency, 6)}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <>
                                    <span className="group-hover/newcostcell:hidden inline-flex items-center gap-1 text-[10px] font-mono-num text-[#64748B] tracking-widest">
                                      <EyeOff className="w-3 h-3 opacity-60" />
                                      <span>••••</span>
                                    </span>
                                    <div
                                      className="hidden group-hover/newcostcell:flex flex-col items-center leading-tight"
                                      dir="ltr"
                                    >
                                      <span className="font-mono-num font-bold text-[11px] text-[#F0CF65]">
                                        {formatExactCost(newInvCost, invoiceCurrency, 6)}
                                      </span>
                                      {invoiceCurrency !== settings.baseCurrency && (
                                        <span className="font-mono-num text-[9px] text-[#8B95A8]">
                                          {formatExactCost(newBaseCost, settings.baseCurrency, 6)}
                                        </span>
                                      )}
                                    </div>
                                  </>
                                )}
                              </button>
                            );
                          })()
                        ) : (
                          <span className="text-[10px] text-[#475569] font-mono-num">•••</span>
                        )}
                      </td>
                    )}

                    {/* 2. COMPACT BARCODE / SERIAL ENTRY COLUMN */}
                    <td className="py-1.5 px-1 border border-[#252E40]">
                      <div className="flex items-center gap-0.5">
                        <input
                          ref={newRowBarcodeRef}
                          type="text"
                          dir="ltr"
                          value={newRowBarcodeInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setNewRowBarcodeInput(val);
                            if (autoAddOnBarcodeMatch && isHardwareScanBurst(val)) {
                              const added = addProductByBarcodeOrImei(val, true);
                              if (added) {
                                setNewRowBarcodeInput('');
                                setBarcodeScanInput('');
                                setInlineItemMenuOpen(false);
                              }
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleNewRowBarcodeEnter();
                            } else if (e.key === 'F9') {
                              e.preventDefault();
                              openOnyxPickerModal('new', newRowBarcodeInput);
                            }
                          }}
                          placeholder="باركود"
                          className="w-full h-10 min-w-0 px-1.5 text-[11px] font-mono-num font-semibold rounded text-center"
                        />
                        <button
                          type="button"
                          onClick={() => setCameraScannerTarget('invoice_pos')}
                          title="مسح الباركود بالكاميرا"
                          className="p-1.5 h-10 bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/45 rounded hover:bg-[#D4AF37] hover:text-[#090B10] shrink-0"
                        >
                          <Camera className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>

                    {/* 3. UNIT */}
                    <td className="py-1.5 px-1 text-center text-[11px] text-[#8B95A8] border border-[#252E40]">
                      {selectedProduct?.unit || 'حبه'}
                    </td>

                    {/* 4. ENLARGED NEW ROW QUANTITY INPUT */}
                    <td className="py-1.5 px-1 text-center border border-[#252E40]">
                      <input
                        ref={newRowQtyRef}
                        type="number"
                        min={0.001}
                        step="any"
                        disabled={Boolean(itemImei.trim() || selectedProduct?.requiresImei)}
                        value={itemQty}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 0) setItemQty(v);
                        }}
                        onBlur={() =>
                          setItemQty((prev) =>
                            sanitizeLineQty(
                              prev,
                              itemImei.trim() || (selectedProduct?.requiresImei ? '1' : '')
                            )
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (selectedProduct) focusAndSelectField(newRowPriceRef.current);
                            else openOnyxPickerModal('new', barcodeScanInput || newRowBarcodeInput);
                          }
                        }}
                        className="w-full h-10 px-2 text-center text-base font-mono-num font-extrabold rounded"
                      />
                    </td>

                    {/* 5. ENLARGED NEW ROW PRICE INPUT (with stealth hover-only cost corner for selected item) */}
                    <td className="relative py-1.5 px-1.5 text-left font-mono-num border border-[#252E40]" dir="ltr">
                      <input
                        ref={newRowPriceRef}
                        type="number"
                        min={0}
                        step="any"
                        value={itemPrice}
                        onChange={(e) => {
                          itemPriceEditedRef.current = true;
                          setItemPrice(Math.max(0, Number(e.target.value) || 0));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (selectedProduct) {
                              focusAndSelectField(newRowNoteRef.current);
                            } else {
                              openOnyxPickerModal('new', barcodeScanInput || newRowBarcodeInput);
                            }
                          }
                        }}
                        className="w-full h-10 px-2 text-left text-base font-mono-num font-extrabold rounded"
                      />
                    </td>

                    {/* 6. LINE TOTAL */}
                    <td
                      className="py-1.5 px-2 text-left text-sm font-mono-num font-extrabold text-[#F0CF65] border border-[#252E40]"
                      dir="ltr"
                    >
                      {selectedProduct
                        ? formatMoney((Number(itemQty) || 1) * (Number(itemPrice) || 0), invoiceCurrency)
                        : '—'}
                    </td>

                    {/* 7. STOCK */}
                    <td className="py-1.5 px-1 text-center text-[11px] font-mono-num font-bold border border-[#252E40]">
                      {selectedProduct ? (
                        <span
                          className={
                            selectedProduct.stockQty > 0 ? 'text-emerald-400' : 'text-rose-400'
                          }
                        >
                          {selectedProduct.stockQty}
                        </span>
                      ) : (
                        <span className="text-[#8B95A8]">—</span>
                      )}
                    </td>

                    {/* 7b. NEW ITEM NOTE */}
                    <td className="py-1.5 px-1.5 border border-[#252E40]">
                      <input
                        ref={newRowNoteRef}
                        type="text"
                        value={itemNote}
                        maxLength={250}
                        onChange={(e) => setItemNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (selectedProduct) {
                              handleAddItem();
                            } else {
                              openOnyxPickerModal('new', barcodeScanInput || newRowBarcodeInput);
                            }
                          }
                        }}
                        placeholder="ملاحظة الصنف..."
                        className="w-full h-10 px-2 text-xs font-semibold text-amber-100 bg-[#0D1119] border border-[#252E40] focus:border-amber-400 rounded placeholder:text-[#8B95A8]"
                      />
                    </td>

                    {/* 8. ADD / PICK ACTION */}
                    <td className="py-1.5 px-1 text-center border border-[#252E40]">
                      {selectedProduct ? (
                        <button
                          type="button"
                          onClick={handleAddItem}
                          className="btn-gold w-full h-10 px-1.5 text-[11px] rounded whitespace-nowrap"
                        >
                          إدراج
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openOnyxPickerModal('new', barcodeScanInput || newRowBarcodeInput)}
                          className="w-full h-10 px-1 text-[10px] font-bold text-[#F0CF65] bg-[#161C28] border border-[#D4AF37]/40 rounded hover:bg-[#D4AF37] hover:text-[#090B10] whitespace-nowrap"
                        >
                          + اختر
                        </button>
                      )}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="bg-[#141925] font-bold text-[#F3EFE6] border-t-2 border-[#D4AF37]/50 text-xs">
                    <td colSpan={2} className="py-1.5 px-2.5 text-right border border-[#252E40]">
                      عدد الأصناف: <span className="font-mono-num text-[#F0CF65]">{items.length}</span>
                    </td>
                    {canViewCost && (
                      <td className="no-print py-1.5 px-1.5 text-center border border-[#252E40] bg-[#0B0F17]/70">
                        {showHiddenCostField ? (
                          <span className="font-mono-num text-[11px] font-bold text-[#F0CF65]" dir="ltr">
                            {formatExactCost(profitStats.totalCostBase, settings.baseCurrency, 6)}
                          </span>
                        ) : (
                          <span
                            title="إجمالي التكلفة السري — اضغط على أيقونة العين بالأعلى للإظهار"
                            className="text-[10px] font-mono-num text-[#64748B] tracking-widest"
                          >
                            ••••
                          </span>
                        )}
                      </td>
                    )}
                    <td colSpan={2} className="py-1.5 px-1 border border-[#252E40]" />
                    <td className="py-1.5 px-2 text-center text-sm font-mono-num font-extrabold text-[#F0CF65] border border-[#252E40]">
                      {items.reduce((s, it) => s + it.qty, 0)}
                    </td>
                    <td className="py-1.5 px-2 text-center border border-[#252E40] text-[11px]">
                      المجموع
                    </td>
                    <td
                      className="py-1.5 px-2 text-left text-sm font-mono-num font-extrabold text-[#F0CF65] bg-[#1C2333] border border-[#252E40]"
                      dir="ltr"
                    >
                      {formatMoney(subtotal, invoiceCurrency)}
                    </td>
                    <td colSpan={3} className="py-1.5 px-1 border border-[#252E40]" />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* 5. SINGLE-ROW HORIZONTAL ERP BOTTOM SUMMARY BAR (تماماً مثل شريط الإجماليات السفلي في الصورة) */}
            <div className="space-y-1">
              {(invoicePreSaveWarnings.belowCost.length > 0 || invoicePreSaveWarnings.isFuture) && (
                <div className="mb-1.5 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded bg-amber-500/12 border border-amber-400/45 text-[11px] font-bold text-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  {invoicePreSaveWarnings.belowCost.length > 0 && (
                    <span>
                      تنبيه بيع أقل من التكلفة ({invoicePreSaveWarnings.belowCost.length} صنف — أولها:{' '}
                      {invoicePreSaveWarnings.belowCost[0].name} بخسارة{' '}
                      {formatMoney(invoicePreSaveWarnings.belowCost[0].lossPerUnit, invoiceCurrency)} للوحدة)
                    </span>
                  )}
                  {invoicePreSaveWarnings.isFuture && (
                    <span>تنبيه: تاريخ الفاتورة مستقبلي ({date})</span>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5 bg-[#0D111A] border border-[#252E40] rounded p-1.5 text-[11px]">
                {/* الإجمالي */}
                <div className="inline-flex items-stretch rounded overflow-hidden border border-[#252E40]">
                  <span className="erp-summary-label px-2 py-1 font-bold text-[10px] flex items-center">
                    الإجمالي
                  </span>
                  <span className="px-2 py-1 font-mono-num font-extrabold text-xs text-[#F3EFE6] bg-[#11151E]" dir="ltr">
                    {formatMoney(subtotal, invoiceCurrency)}
                  </span>
                </div>

                {/* المعادل محلي */}
                <div className="inline-flex items-stretch rounded overflow-hidden border border-[#252E40]">
                  <span className="erp-summary-label px-2 py-1 font-bold text-[10px] flex items-center">
                    المعادل محلي
                  </span>
                  <span className="px-2 py-1 font-mono-num font-bold text-xs text-[#C2C9D6] bg-[#11151E]" dir="ltr">
                    {formatMoney(convertToBase(grandTotal, exchangeRate), settings.baseCurrency)}
                  </span>
                </div>

                {/* إجمالي الخصم */}
                <div className="inline-flex items-stretch rounded overflow-hidden border border-[#252E40]">
                  <span className="erp-summary-label px-1.5 py-1 font-bold text-[10px] flex items-center gap-1">
                    <span>الخصم</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDiscountMode((m) => (m === 'amount' ? 'percent' : 'amount'))
                      }
                      className="px-1 rounded bg-black/25 text-[9px] underline"
                      title="تبديل بين خصم بالمبلغ أو النسبة %"
                    >
                      {discountMode === 'percent' ? '%' : 'مبلغ'}
                    </button>
                  </span>
                  {discountMode === 'percent' ? (
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      dir="ltr"
                      value={discountPercent}
                      onChange={(e) => {
                        setDiscountPercent(
                          Math.min(100, Math.max(0, Number(e.target.value) || 0))
                        );
                        setHasUnsavedChanges(true);
                      }}
                      className="w-16 px-1.5 py-0.5 text-center font-mono-num font-bold text-xs border-0 rounded-none"
                    />
                  ) : (
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      dir="ltr"
                      value={discount}
                      onChange={(e) => {
                        setDiscount(Math.max(0, Number(e.target.value) || 0));
                        setHasUnsavedChanges(true);
                      }}
                      className="w-20 px-1.5 py-0.5 text-center font-mono-num font-bold text-xs border-0 rounded-none"
                    />
                  )}
                </div>

                {/* الضريبة % */}
                <div className="inline-flex items-stretch rounded overflow-hidden border border-[#252E40]">
                  <span className="erp-summary-label px-1.5 py-1 font-bold text-[10px] flex items-center">
                    ضريبة %
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step="0.5"
                    dir="ltr"
                    value={taxRate}
                    onChange={(e) =>
                      setTaxRate(Math.max(0, Number(e.target.value) || 0))
                    }
                    title={`قيمة الضريبة: ${formatMoney(tax, invoiceCurrency)}`}
                    className="w-14 px-1.5 py-0.5 text-center font-mono-num font-bold text-xs border-0 rounded-none"
                  />
                </div>

                {/* المدفوع */}
                <div
                  className="inline-flex items-stretch rounded overflow-hidden border border-[#252E40]"
                  title={
                    isCurrentCreditReturn
                      ? 'مرتجع آجل — لا يُخصم من الصندوق، يُسجّل مباشرة على حساب العميل/المورد'
                      : undefined
                  }
                >
                  <span className="erp-summary-label px-2 py-1 font-bold text-[10px] flex items-center">
                    المدفوع
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    dir="ltr"
                    disabled={isCurrentCreditReturn}
                    value={isCurrentCreditReturn ? '0' : paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    placeholder={isCurrentCreditReturn ? '0' : String(grandTotal)}
                    className={`w-24 px-1.5 py-0.5 text-center font-mono-num font-bold text-xs border-0 rounded-none ${
                      isCurrentCreditReturn
                        ? 'text-slate-400 cursor-not-allowed opacity-80'
                        : 'text-emerald-400'
                    }`}
                  />
                </div>

                {/* المتبقي / الفرق */}
                <div className="inline-flex items-stretch rounded overflow-hidden border border-[#252E40]">
                  <span className="erp-summary-label px-2 py-1 font-bold text-[10px] flex items-center">
                    الفرق / المتبقي
                  </span>
                  <span
                    className={`px-2 py-1 font-mono-num font-extrabold text-xs ${
                      Math.max(0, grandTotal - effectivePaid) > 0
                        ? 'text-amber-400 bg-amber-500/10'
                        : 'text-[#C2C9D6] bg-[#11151E]'
                    }`}
                    dir="ltr"
                  >
                    {formatMoney(Math.max(0, grandTotal - effectivePaid), invoiceCurrency)}
                  </span>
                </div>

                {/* صافي الفاتورة + زر الحفظ */}
                <div className="mr-auto flex items-center gap-1.5">
                  <div className="inline-flex items-stretch rounded overflow-hidden border border-[#D4AF37]/60">
                    <span className="erp-summary-label px-2 py-1 font-extrabold text-[11px] flex items-center">
                      الصافي
                    </span>
                    <span className="px-2.5 py-1 font-mono-num font-extrabold text-sm text-[#F0CF65] bg-[#161C28]" dir="ltr">
                      {formatMoney(grandTotal, invoiceCurrency)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      bixolonThermalAfterSaveRef.current = false;
                      directPrintAfterSaveRef.current = false;
                      openSaveDateConfirmModal();
                    }}
                    disabled={saving || items.length === 0}
                    className="btn-gold px-3.5 py-1.5 text-xs font-extrabold rounded disabled:opacity-40 whitespace-nowrap"
                  >
                    {saving
                      ? 'جارٍ...'
                      : editingInvoice
                      ? 'حفظ التعديل (F10)'
                      : 'حفظ وترحيل (F10)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      bixolonThermalAfterSaveRef.current = true;
                      directPrintAfterSaveRef.current = false;
                      openSaveDateConfirmModal();
                    }}
                    disabled={saving || items.length === 0}
                    className="px-3 py-1.5 text-xs font-extrabold rounded bg-amber-600 hover:bg-amber-700 text-white inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                    title="حفظ الفاتورة وطباعتها مباشرة على طابعة BIXOLON الحرارية"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{saving ? 'جارٍ...' : 'طباعة بكسولون'}</span>
                  </button>
                  {onPrintInvoiceDirect && (
                    <button
                      type="button"
                      onClick={() => {
                        bixolonThermalAfterSaveRef.current = false;
                        directPrintAfterSaveRef.current = true;
                        openSaveDateConfirmModal();
                      }}
                      disabled={saving || items.length === 0}
                      title="حفظ وترحيل الفاتورة وطباعتها مباشرة (اختصار F11)"
                      className="px-3 py-1.5 text-xs font-extrabold rounded bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{saving ? 'جارٍ...' : 'حفظ وترحيل وطباعة (F11)'}</span>
                    </button>
                  )}

                  {/* STEALTH HOVER-ONLY COST CORNER AT FAR EDGE OF INVOICE (no-print, invisible to customers unless hovered) */}
                  {canViewCost && (
                    <div
                      className="no-print group/edgecost relative self-stretch flex items-end justify-center pl-0.5 pr-1 select-none"
                      aria-label="تكلفة الفاتورة"
                    >
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full bg-[#2A3347]/55 border border-[#3E4B66]/45 group-hover/edgecost:bg-[#D4AF37] group-hover/edgecost:border-[#F0CF65] transition-colors cursor-default mb-0.5"
                      />
                      <div
                        dir="rtl"
                        className="pointer-events-none opacity-0 invisible group-hover/edgecost:opacity-100 group-hover/edgecost:visible transition-all duration-150 absolute bottom-full left-0 mb-2 z-50 w-72 sm:w-80 bg-[#0B0F17] border border-[#D4AF37]/60 rounded-xl shadow-2xl p-3 text-[11px] text-[#F3EFE6] space-y-2"
                      >
                        <div className="flex items-center justify-between border-b border-[#252E40] pb-1.5">
                          <span className="font-bold text-[#F0CF65]">
                            ملخص التكلفة السري (لا يُطبع)
                          </span>
                          <span className="text-[10px] text-[#8B95A8] font-mono-num">
                            {items.length} صنف
                          </span>
                        </div>

                        {items.length === 0 ? (
                          <div className="text-[11px] text-[#8B95A8] text-center py-1">
                            أضف أصنافاً للفاتورة لعرض التكلفة هنا عند التمرير
                          </div>
                        ) : (
                          <>
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#C2C9D6]">إجمالي التكلفة:</span>
                                <span className="font-mono-num font-extrabold text-[#F0CF65]" dir="ltr">
                                  {formatExactCost(
                                    invoiceCurrency === settings.baseCurrency
                                      ? profitStats.totalCostBase
                                      : convertBaseToForeignExact(
                                          profitStats.totalCostBase,
                                          exchangeRate || 1,
                                          6
                                        ),
                                    invoiceCurrency,
                                    6
                                  )}
                                </span>
                              </div>
                              {invoiceCurrency !== settings.baseCurrency && (
                                <div className="flex items-center justify-between gap-2 text-[10px] text-[#8B95A8]">
                                  <span>التكلفة بالعملة المحلية:</span>
                                  <span className="font-mono-num font-bold" dir="ltr">
                                    {formatExactCost(
                                      profitStats.totalCostBase,
                                      settings.baseCurrency,
                                      6
                                    )}
                                  </span>
                                </div>
                              )}
                              {invoiceType !== 'purchase' && invoiceType !== 'purchase_return' && (
                                <>
                                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#252E40]">
                                    <span className="text-[#C2C9D6]">صافي الربح المتوقع:</span>
                                    <span
                                      className={`font-mono-num font-extrabold ${
                                        profitStats.netProfitBase >= 0
                                          ? 'text-emerald-400'
                                          : 'text-rose-400'
                                      }`}
                                      dir="ltr"
                                    >
                                      {formatExactCost(
                                        profitStats.netProfitBase,
                                        settings.baseCurrency,
                                        6
                                      )}{' '}
                                      ({profitStats.marginPct}%)
                                    </span>
                                  </div>
                                  {profitStats.belowCostCount > 0 && (
                                    <div className="px-2 py-1 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[10px] font-bold">
                                      تنبيه: {profitStats.belowCostCount} صنف بسعر أقل من التكلفة!
                                    </div>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="pt-1.5 border-t border-[#252E40] space-y-1 max-h-32 overflow-y-auto">
                              {items.slice(0, 8).map((row, rIdx) => {
                                const pRef = products.find((p) => p.id === row.productId);
                                const activeRate =
                                  invoiceCurrency === settings.baseCurrency
                                    ? 1
                                    : normalizeExchangeRateValue(
                                        exchangeRate,
                                        invoiceCurrency,
                                        settings.baseCurrency
                                      );
                                const invNetF = subtotal > 0 ? Math.max(0, taxable / subtotal) : 1;
                                const effectiveBaseCost =
                                  invoiceType === 'purchase' || invoiceType === 'purchase_return'
                                    ? convertToBaseExact(
                                        Math.max(0, Number(row.unitPrice) || 0) * invNetF,
                                        activeRate,
                                        6
                                      )
                                    : Number(row.costPrice) > 0
                                    ? Number(row.costPrice)
                                    : Math.max(0, Number(pRef?.costPrice || 0));
                                const uCost =
                                  invoiceCurrency === settings.baseCurrency
                                    ? effectiveBaseCost
                                    : convertBaseToForeignExact(effectiveBaseCost, activeRate, 6);
                                return (
                                  <div
                                    key={`${row.productId}_${rIdx}`}
                                    className="flex items-center justify-between gap-2 text-[10px]"
                                  >
                                    <span className="truncate text-[#C2C9D6]">
                                      {row.name} ×{row.qty}
                                    </span>
                                    <span
                                      className="font-mono-num text-[#F0CF65] shrink-0"
                                      dir="ltr"
                                    >
                                      {formatExactCost(uCost, invoiceCurrency, 6)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact 1-Line Tafqeet */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-0.5 text-[10px] text-[#F0CF65]/90 font-semibold">
                <span>{amountToArabicWords(grandTotal, invoiceCurrency)}</span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Onyx Pro Dark & Gold Invoices Ledger */
        <div className="bg-[#11151E] border border-[#252E40] rounded-xl overflow-hidden shadow-sm">
          <div>
            <div className="p-3 bg-[#0D111A] border-b border-[#252E40] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', 'جميع الفواتير'],
                    ['sale', 'فواتير المبيعات'],
                    ['purchase', 'فواتير المشتريات'],
                    ['sale_return', 'مرتجع مبيعات'],
                    ['purchase_return', 'مرتجع مشتريات'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilterType(key)}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
                      filterType === key
                        ? 'btn-gold'
                        : 'bg-[#161C28] text-[#C2C9D6] border-[#252E40] hover:border-[#D4AF37]/50 hover:text-[#F0CF65]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-[#D4AF37] absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="بحث برقم الفاتورة، العميل/المورد، الصنف، أو IMEI..."
                  className="w-full pr-8 pl-3 py-1.5 text-xs rounded-lg"
                />
              </div>
            </div>

            {actionNotice && (
              <div
                className={`mx-3 mt-3 px-3.5 py-2.5 rounded-lg border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                  actionNotice.kind === 'error'
                    ? 'bg-red-50 border-red-300 text-red-900'
                    : actionNotice.kind === 'warning'
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                }`}
              >
                <span className="flex-1 min-w-[220px]">{actionNotice.text}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {actionNotice.showBridgeActions && (
                    <>
                      <button
                        type="button"
                        onClick={handleDownloadSilentBridge}
                        className="px-2.5 py-1 text-[11px] font-bold bg-emerald-600 text-white rounded hover:bg-emerald-700 whitespace-nowrap"
                      >
                        تفعيل بدون نافذة (AMH-Direct-Print.bat)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCheckSilentBridgeConnection()}
                        className="px-2.5 py-1 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded hover:bg-sky-800 whitespace-nowrap"
                      >
                        فحص الاتصال الآن
                      </button>
                      {actionNotice.fallbackInvoice && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetInv = actionNotice.fallbackInvoice!;
                            const remAccountLabel = formatInvoiceRemainingAccountBalanceLabel(
                              targetInv,
                              parties,
                              invoices,
                              vouchers,
                              settings
                            );
                            void printInvoiceThermalBixolon(targetInv, settings, {
                              allowBrowserDialogFallback: true,
                              remainingAccountBalanceText: remAccountLabel,
                            });
                          }}
                          className="px-2.5 py-1 text-[11px] font-bold bg-amber-600 text-white rounded hover:bg-amber-700 whitespace-nowrap"
                        >
                          طباعة عبر المتصفح (لمرة واحدة)
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePairUsbBixolon()}
                        className="px-2.5 py-1 text-[11px] font-bold bg-slate-700 text-white rounded hover:bg-slate-800 whitespace-nowrap"
                      >
                        ربط USB مباشر
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setActionNotice(null)}
                    aria-label="إغلاق التنبيه"
                    className="p-0.5 rounded hover:bg-black/10"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {filteredInvoices.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-bold text-slate-800">لا توجد فواتير مطابقة للبحث</p>
                <p className="text-xs text-slate-500">
                  اضغط على «إنشاء فاتورة جديدة» لإصدار فاتورة مبيعات أو مشتريات سريعة.
                </p>
              </div>
            ) : (
              <div
                ref={invoicesTableScrollRef}
                className="overflow-x-auto overflow-y-auto max-h-[72dvh] rounded-b-xl"
              >
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#141925] text-[#F0CF65] border-b border-slate-300">
                      <th className="py-3 px-3.5 text-right font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        رقم الفاتورة
                      </th>
                      <th className="py-3 px-3.5 text-right font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        التاريخ والوقت
                      </th>
                      <th className="py-3 px-3.5 text-right font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        نوع الفاتورة · الدفع
                      </th>
                      <th className="py-3 px-3.5 text-right font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        العميل / المورد
                      </th>
                      <th className="py-3 px-3.5 text-right font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        المستودع · المسجِّل
                      </th>
                      <th className="py-3 px-3.5 text-left font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        صافي الفاتورة
                      </th>
                      <th className="py-3 px-3.5 text-left font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        المدفوع
                      </th>
                      <th className="py-3 px-3.5 text-left font-extrabold whitespace-nowrap border-l border-slate-700/60">
                        المتبقي
                      </th>
                      <th className="py-3 px-3.5 text-center font-extrabold whitespace-nowrap">
                        إجراءات الفاتورة
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <VirtualTableSpacerRow heightPx={virtualInvoices.topSpacerPx} colSpan={9} />
                    {filteredInvoices.slice(virtualInvoices.startIndex, virtualInvoices.endIndex).map((inv, localIdx) => {
                      const idx = virtualInvoices.startIndex + localIdx;
                      const isForeign = inv.currency !== settings.baseCurrency;
                      const fxRate = inv.exchangeRate && inv.exchangeRate > 0 ? inv.exchangeRate : 1;
                      return (
                        <tr
                          key={inv.id}
                          className={`${
                            idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'
                          } hover:bg-sky-50/60 transition-colors`}
                        >
                          <td className="py-3 px-3.5 border-l border-slate-200/70 whitespace-nowrap">
                            <div className="font-mono-num font-extrabold text-sky-800 flex items-center gap-1.5 whitespace-nowrap" dir="ltr">
                              <span>{inv.invoiceNo}</span>
                              {duplicateInvoiceNos.has(String(inv.invoiceNo || '').trim()) && (
                                <span
                                  className="px-1.5 py-0.5 text-[9px] bg-amber-100 text-amber-900 rounded border border-amber-300"
                                  title={`معرف السجل الفريد: ${inv.id}`}
                                >
                                  #{inv.id.slice(-5)}
                                </span>
                              )}
                            </div>
                            {getPhoneOperationLabel(inv) && (
                              <div className="mt-1">
                                <span className="inline-block px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold whitespace-nowrap">
                                  {getPhoneOperationLabel(inv)}
                                </span>
                              </div>
                            )}
                            {inv.originalNo && (
                              <div className="text-[10px] text-amber-700 font-semibold mt-1 whitespace-nowrap">
                                سابقاً:{' '}
                                <span className="font-mono-num" dir="ltr">
                                  {inv.originalNo}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3.5 font-mono-num text-slate-700 border-l border-slate-200/70 whitespace-nowrap">
                            <div className="font-bold text-slate-900 tracking-wide" dir="ltr">
                              {inv.date}
                            </div>
                            <OperationTimeBadge
                              createdAt={inv.createdAt}
                              updatedAt={inv.updatedAt}
                              referenceDate={inv.date}
                              stacked
                              className="mt-1.5"
                            />
                          </td>
                          <td className="py-3 px-3.5 font-semibold text-slate-800 border-l border-slate-200/70 whitespace-nowrap">
                            <div className="font-bold text-slate-900">
                              {INVOICE_TYPE_LABELS[inv.invoiceType]}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {PAYMENT_METHOD_LABELS[inv.paymentMethod]}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 border-l border-slate-200/70">
                            <div className="font-bold text-slate-900 whitespace-nowrap">
                              {inv.partyName}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 whitespace-nowrap">
                              {inv.items.length} بند
                              {inv.whatsappSentAt ? ' · أُرسلت واتساب' : ''}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 border-l border-slate-200/70 whitespace-nowrap">
                            <div className="font-semibold text-slate-800">
                              {WAREHOUSE_LABELS[inv.warehouse]}
                            </div>
                            <div className="text-[11px] text-indigo-800 font-semibold mt-0.5">
                              {inv.recordedBy || 'المدير'}
                            </div>
                          </td>
                          <td
                            className="py-3 px-3.5 text-left font-mono-num font-extrabold text-slate-900 bg-slate-50/70 border-l border-slate-200/70 whitespace-nowrap"
                            dir="ltr"
                          >
                            <div>{formatMoney(inv.total, inv.currency)}</div>
                            {isForeign && (
                              <div className="text-[10px] text-slate-500 font-normal mt-0.5">
                                ≈ {formatMoney(convertToBase(inv.total, fxRate), settings.baseCurrency)}
                              </div>
                            )}
                          </td>
                          <td
                            className="py-3 px-3.5 text-left font-mono-num text-emerald-800 border-l border-slate-200/70 whitespace-nowrap"
                            dir="ltr"
                          >
                            {formatMoney(inv.paidAmount, inv.currency)}
                          </td>
                          <td
                            className="py-3 px-3.5 text-left font-mono-num border-l border-slate-200/70 whitespace-nowrap"
                            dir="ltr"
                          >
                            <span
                              className={
                                inv.remainingAmount > 0
                                  ? 'text-amber-700 font-extrabold'
                                  : 'text-emerald-700 font-semibold'
                              }
                            >
                              {formatMoney(inv.remainingAmount, inv.currency)}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1">
                              {canEditPosted && (
                                <button
                                  type="button"
                                  onClick={() => startEditInvoice(inv)}
                                  className="px-2 py-1 text-[11px] font-bold text-slate-800 bg-white border border-slate-400 hover:bg-slate-100 flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>تعديل</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const remAccountLabel = formatInvoiceRemainingAccountBalanceLabel(
                                    inv,
                                    parties,
                                    invoices,
                                    vouchers,
                                    settings
                                  );
                                  void printInvoiceThermalBixolon(inv, settings, {
                                    remainingAccountBalanceText: remAccountLabel,
                                  })
                                    .then((res) => {
                                      if (!res.ok || res.modeUsed === 'bridge_required') {
                                        setActionNotice({
                                          kind: 'warning',
                                          text: res.message,
                                          showBridgeActions: true,
                                          fallbackInvoice: inv,
                                        });
                                      } else if (res.modeUsed === 'auto_driver') {
                                        setActionNotice({
                                          kind: 'warning',
                                          text: `تم إرسال الفاتورة ${inv.invoiceNo} بصفحة واحدة. لإلغاء نافذة المتصفح والطباعة الصامتة مباشرة على BIXOLON SRP-350V، فعّل AMH-Direct-Print.bat.`,
                                          showBridgeActions: true,
                                        });
                                      } else if (res.message) {
                                        setActionNotice({ kind: 'success', text: res.message });
                                      }
                                    })
                                    .catch((err) => {
                                      setActionNotice({
                                        kind: 'error',
                                        text:
                                          err instanceof Error
                                            ? `تعذر طباعة الفاتورة ${inv.invoiceNo}: ${err.message}`
                                            : `تعذر طباعة الفاتورة ${inv.invoiceNo}.`,
                                        showBridgeActions: true,
                                        fallbackInvoice: inv,
                                      });
                                    });
                                }}
                                title="طباعة حرارية مباشرة على طابعة BIXOLON 80mm / 58mm"
                                className="px-2 py-1 text-[11px] font-bold text-white bg-amber-600 border border-amber-700 hover:bg-amber-700 flex items-center gap-1 whitespace-nowrap"
                              >
                                <Printer className="w-3 h-3" />
                                <span>طباعة بكسولون</span>
                              </button>
                              {onPrintInvoiceDirect && (
                                <button
                                  type="button"
                                  onClick={() => onPrintInvoiceDirect(inv)}
                                  title="طباعة الفاتورة مباشرة فوراً"
                                  className="px-2 py-1 text-[11px] font-bold text-white bg-emerald-600 border border-emerald-700 hover:bg-emerald-700 flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Printer className="w-3 h-3" />
                                  <span>طباعة</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onPreviewInvoice(inv)}
                                className="px-2 py-1 text-[11px] font-bold text-sky-900 bg-sky-50 border border-sky-400 hover:bg-sky-100 flex items-center gap-1 whitespace-nowrap"
                              >
                                <Eye className="w-3 h-3" />
                                <span>معاينة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicateInvoice(inv)}
                                title="تكرار الفاتورة كفاتورة جديدة"
                                className="p-1 text-slate-700 hover:text-sky-800 hover:bg-sky-50 border border-slate-300"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onWhatsAppInvoice(inv, false)}
                                title="إرسال عبر واتساب"
                                className="p-1 text-emerald-700 hover:bg-emerald-50 border border-emerald-300"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </button>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteError(null);
                                    setDeleteConfirmInvoice(inv);
                                  }}
                                  title="حذف الفاتورة"
                                  className="p-1 text-red-600 hover:bg-red-50 border border-red-300"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    <VirtualTableSpacerRow heightPx={virtualInvoices.bottomSpacerPx} colSpan={9} />
                  </tbody>
                </table>
                {filteredInvoices.length > 80 && (
                  <div className="px-3.5 py-2 flex items-center justify-between border-t border-slate-200 bg-slate-50/70 text-[11px] text-slate-600">
                    <span>إجمالي الفواتير المطابقة: <strong className="tabular-nums text-slate-900">{filteredInvoices.length}</strong></span>
                    <span className="text-slate-500">تمرير افتراضي فوري نشط</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Customers & Suppliers Quick Edit Directory Modal */}
      {partyManagerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl my-auto">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-extrabold text-slate-900">
                  تعديل وإدارة العملاء والموردين
                </h3>
                <p className="text-[11px] text-slate-500">
                  ابحث عن أي عميل أو مورد لتعديل كافة خصائصه أو اختياره مباشرة للفاتورة
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPartyManagerOpen(false);
                    openQuickPartyModal(partyManagerSearch.trim());
                  }}
                  className="btn-gold px-3 py-1.5 text-xs font-bold rounded-lg inline-flex items-center gap-1"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>إضافة عميل / مورد جديد</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPartyManagerOpen(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={partyManagerSearch}
                  onChange={(e) => setPartyManagerSearch(e.target.value)}
                  placeholder="ابحث بالاسم أو الهاتف أو التصنيف أو العنوان..."
                  className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-1">
                {(() => {
                  const activePartyList = parties.filter((p) => p && (p as { isDeleted?: boolean }).isDeleted !== true);
                  return (
                    [
                      ['all', `الكل (${activePartyList.length})`],
                      ['customer', `العملاء (${activePartyList.filter((p) => p.partyType !== 'supplier').length})`],
                      ['supplier', `الموردون (${activePartyList.filter((p) => p.partyType !== 'customer').length})`],
                    ] as const
                  );
                })().map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setPartyManagerFilter(k)}
                    className={`px-2.5 py-1.5 text-[11px] font-bold rounded-md border ${
                      partyManagerFilter === k
                        ? 'btn-gold border-transparent'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {(() => {
                const q = partyManagerSearch.trim().toLowerCase();
                const list = parties.filter((p) => {
                  if (!p || (p as { isDeleted?: boolean }).isDeleted === true) return false;
                  if (partyManagerFilter === 'customer' && p.partyType === 'supplier') return false;
                  if (partyManagerFilter === 'supplier' && p.partyType === 'customer') return false;
                  if (!q) return true;
                  return (
                    p.name.toLowerCase().includes(q) ||
                    (p.phone || '').toLowerCase().includes(q) ||
                    (p.category || '').toLowerCase().includes(q) ||
                    (p.address || '').toLowerCase().includes(q)
                  );
                });
                if (list.length === 0) {
                  return (
                    <div className="p-8 text-center space-y-3">
                      <div className="text-xs text-slate-500">
                        لا يوجد عميل أو مورد مطابق للبحث الحالي.
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPartyManagerOpen(false);
                          openQuickPartyModal(partyManagerSearch.trim());
                        }}
                        className="btn-gold px-4 py-2 text-xs font-bold rounded-lg inline-flex items-center gap-1.5"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>
                          {partyManagerSearch.trim()
                            ? `إضافة "${partyManagerSearch.trim()}" كعميل / مورد جديد`
                            : 'إضافة عميل أو مورد جديد'}
                        </span>
                      </button>
                    </div>
                  );
                }
                return list.map((p) => (
                  <div
                    key={p.id}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span>{p.name}</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                          {p.partyType === 'supplier'
                            ? 'مورد (2101)'
                            : p.partyType === 'both'
                            ? 'عميل ومورد'
                            : 'عميل (1201)'}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {p.category || 'عام'} · {PRICE_TIER_LABELS[p.priceTier || 'retail']}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                        {p.phone && (
                          <span className="font-mono-num" dir="ltr">
                            {p.phone}
                          </span>
                        )}
                        {p.address && <span>· {p.address}</span>}
                        {p.notes && <span>· {p.notes}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectParty(p.id);
                          setPartyManagerOpen(false);
                        }}
                        className="px-2.5 py-1 text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200 rounded-md hover:bg-sky-100"
                      >
                        اختيار للفاتورة
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPartyManagerOpen(false);
                          openEditPartyModal(p);
                        }}
                        className="px-2.5 py-1 text-[11px] font-bold bg-white text-slate-800 border border-slate-300 rounded-md hover:bg-slate-100 inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>تعديل كافة الخصائص</span>
                      </button>
                    </div>
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Full-Properties Add / Edit Customer & Supplier Modal */}
      {quickPartyOpen && (
        <div className="fixed inset-0 z-[55] bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveQuickParty}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl my-auto"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
                  {editingPartyTarget
                    ? `تعديل بطاقة: ${editingPartyTarget.name}`
                    : 'بطاقة عميل أو تاجر / مورد جديد (كافة الخصائص)'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {editingPartyTarget
                    ? 'عدّل كافة البيانات والخصائص والأرصدة الافتتاحية وإعدادات التذكير'
                    : 'أضف عميلاً أو مورداً جديداً بكامل الخصائص المحاسبية ليُحفظ ويُختار مباشرة في الفاتورة'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQpError(null);
                  setQuickPartyOpen(false);
                  setEditingPartyTarget(null);
                }}
                aria-label="إغلاق"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {qpError && (
              <div className="mx-5 mt-3 p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-semibold shrink-0">
                {qpError}
              </div>
            )}

            <div className="p-4 sm:p-5 flex-1 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              {/* Accounting Tree Info Banner */}
              <div
                className={`sm:col-span-2 p-2.5 rounded-lg border text-[11px] leading-relaxed ${
                  qpType === 'supplier'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
                }`}
              >
                {qpType === 'supplier' ? (
                  <span>
                    <strong>الموقع في دليل الحسابات:</strong> شجرة{' '}
                    <strong>الخصوم والالتزامات (2)</strong> ←{' '}
                    <strong>الموردون والذمم الدائنة (2101)</strong>
                  </span>
                ) : (
                  <span>
                    <strong>الموقع في دليل الحسابات:</strong> شجرة <strong>الأصول (1)</strong> ←{' '}
                    <strong>العملاء والذمم المدينة (1201)</strong>
                  </span>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">
                  الاسم الكامل / اسم التاجر أو الشركة *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={qpName}
                  onChange={(e) => setQpName(e.target.value)}
                  placeholder="أدخل اسم العميل أو المورد..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">نوع الحساب</label>
                <select
                  value={qpType}
                  onChange={(e) => {
                    const nextType = e.target.value as PartyType;
                    setQpType(nextType);
                    setQpCategory('عام');
                    if (!editingPartyTarget) {
                      const nextDir: 'debit' | 'credit' =
                        nextType === 'supplier' ? 'credit' : 'debit';
                      setQpOpeningDirections({ YER: nextDir, SAR: nextDir, USD: nextDir });
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="customer">عميل (الأصول 1201)</option>
                  <option value="supplier">تاجر / مورد (الخصوم 2101)</option>
                  <option value="both">عميل ومورد معاً</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {qpType === 'supplier' ? 'تصنيف المورد' : 'تصنيف العميل'}
                </label>
                <select
                  value={qpCategory}
                  onChange={(e) => setQpCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {(() => {
                    const cats =
                      qpType === 'supplier'
                        ? settings.supplierCategories?.length
                          ? settings.supplierCategories
                          : DEFAULT_SUPPLIER_CATEGORIES
                        : settings.customerCategories?.length
                        ? settings.customerCategories
                        : DEFAULT_CUSTOMER_CATEGORIES;
                    const normalized = cats.includes('عام') ? cats : ['عام', ...cats];
                    const finalCats =
                      qpCategory && !normalized.includes(qpCategory)
                        ? [qpCategory, ...normalized]
                        : normalized;
                    return finalCats.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ));
                  })()}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">فئة التسعير</label>
                <select
                  value={qpPriceTier}
                  onChange={(e) => setQpPriceTier(e.target.value as PriceTier)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {Object.entries(PRICE_TIER_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  رقم الهاتف / واتساب ({getCountryPrefix(settings.whatsappCountryCode)})
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    dir="ltr"
                    value={qpPhone}
                    onChange={(e) => setQpPhone(e.target.value)}
                    placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                    className="flex-1 min-w-0 px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                  />
                  <ContactPickerButton
                    compact
                    parties={parties}
                    countryCode={settings.whatsappCountryCode}
                    label="جهات الاتصال"
                    onSelect={(contacts) => {
                      const contact = contacts[0];
                      if (!contact) return;
                      setQpPhone(contact.phone);
                      if (!qpName.trim() && contact.name) setQpName(contact.name);
                    }}
                  />
                </div>
              </div>

              {/* Isolated Opening Balances per Currency (YER / SAR / USD) */}
              <div className="sm:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="font-bold text-slate-800">
                    الرصيد الافتتاحي (أول المدة) — منفصل لكل عملة بدون خلط
                  </div>
                  <span className="text-[10px] text-slate-500">
                    أدخل المبلغ في خانته فقط واترك باقي العملات صفراً
                  </span>
                </div>
                <div className="space-y-1.5">
                  {ALL_CURRENCIES.map((cur) => (
                    <div
                      key={cur}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2"
                    >
                      <div className="sm:col-span-4 text-[11px] font-bold text-slate-800">
                        {CURRENCY_NAMES[cur]}
                      </div>
                      <div className="sm:col-span-4 relative">
                        <input
                          type="number"
                          min={0}
                          step={cur === 'YER' ? '1' : '0.01'}
                          value={qpOpeningAmounts[cur]}
                          onChange={(e) =>
                            setQpOpeningAmounts((prev) => ({
                              ...prev,
                              [cur]: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          placeholder="0"
                          className="w-full px-2.5 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md text-xs"
                        />
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-400 pointer-events-none">
                          {CURRENCY_SYMBOLS[cur]}
                        </span>
                      </div>
                      <div className="sm:col-span-4">
                        <select
                          value={qpOpeningDirections[cur]}
                          onChange={(e) =>
                            setQpOpeningDirections((prev) => ({
                              ...prev,
                              [cur]: e.target.value as 'debit' | 'credit',
                            }))
                          }
                          className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md text-[11px]"
                        >
                          <option value="debit">عليه لنا (مدين)</option>
                          <option value="credit">له علينا (دائن)</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <label className="font-bold text-slate-700">
                    سقف الحساب / الائتمان لكل عملة (0 = بدون سقف)
                  </label>
                  <span className="text-[10px] text-slate-500">
                    كل عملة بسقفها المستقل بدون تحويل أو خلط
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ALL_CURRENCIES.map((cur) => (
                    <div key={cur} className="bg-white border border-slate-200 rounded-lg p-2">
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        سقف {CURRENCY_NAMES[cur]} ({cur})
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          dir="ltr"
                          value={qpCreditLimits[cur]}
                          onChange={(e) =>
                            setQpCreditLimits((prev) => ({
                              ...prev,
                              [cur]: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-md text-xs"
                        />
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-400 pointer-events-none">
                          {CURRENCY_SYMBOLS[cur]}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">البريد الإلكتروني</label>
                <input
                  type="email"
                  dir="ltr"
                  value={qpEmail}
                  onChange={(e) => setQpEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">العنوان</label>
                <input
                  type="text"
                  value={qpAddress}
                  onChange={(e) => setQpAddress(e.target.value)}
                  placeholder="المدينة، الشارع، المحل..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              {/* Debt Reminder Settings */}
              <div className="sm:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={qpDebtReminderEnabled}
                    onChange={(e) => setQpDebtReminderEnabled(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#D4AF37]"
                  />
                  <span>تفعيل تذكيرات الديون التلقائية لهذا العميل</span>
                </label>
                {qpDebtReminderEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        تكرار التذكير
                      </label>
                      <select
                        value={qpDebtReminderFrequency}
                        onChange={(e) =>
                          setQpDebtReminderFrequency(e.target.value as DebtReminderFrequency)
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      >
                        {Object.entries(DEBT_FREQUENCY_LABELS)
                          .filter(([k]) => k !== 'none')
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        قناة الإرسال
                      </label>
                      <select
                        value={qpDebtReminderChannel}
                        onChange={(e) =>
                          setQpDebtReminderChannel(e.target.value as DebtReminderChannel)
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      >
                        {Object.entries(DEBT_CHANNEL_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        ملاحظة مخصصة في رسالة التذكير (اختياري)
                      </label>
                      <input
                        type="text"
                        value={qpDebtReminderNote}
                        onChange={(e) => setQpDebtReminderNote(e.target.value)}
                        placeholder="مثال: نرجو السداد قبل نهاية الأسبوع..."
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={qpNotes}
                  onChange={(e) => setQpNotes(e.target.value)}
                  placeholder="مثال: عميل جملة، مواعيد السداد، بيانات إضافية..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setQuickPartyOpen(false);
                  setEditingPartyTarget(null);
                }}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={qpSaving}
                className="btn-gold px-4 py-2 text-xs font-bold rounded-lg disabled:opacity-50"
              >
                {qpSaving
                  ? 'جارٍ الحفظ...'
                  : editingPartyTarget
                  ? 'حفظ تعديلات الحساب'
                  : 'حفظ واختيار للفاتورة'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Delete Invoice Warning Confirmation Modal */}
      {deleteConfirmInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-red-900">
                    تحذير هام قبل حذف الفاتورة
                  </h3>
                  <p className="text-[11px] text-red-700">
                    هذا الإجراء نهائي ولا يمكن التراجع عنه بعد التأكيد
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingInvoice}
                onClick={() => {
                  setDeleteError(null);
                  setDeleteConfirmInvoice(null);
                }}
                aria-label="إغلاق"
                className="p-1 text-red-700 hover:bg-red-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              {deleteError && (
                <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-red-900 font-semibold leading-relaxed">
                  تعذر حذف الفاتورة: {deleteError}
                </div>
              )}

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">رقم الفاتورة:</span>
                  <span className="font-mono-num font-bold text-slate-900">
                    {deleteConfirmInvoice.invoiceNo}{' '}
                    <span className="text-[10px] font-normal text-slate-500">
                      (#{deleteConfirmInvoice.id.slice(-5)})
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">النوع والتاريخ:</span>
                  <span className="font-medium text-slate-800">
                    {INVOICE_TYPE_LABELS[deleteConfirmInvoice.invoiceType]} ·{' '}
                    <span className="font-mono-num">{deleteConfirmInvoice.date}</span>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">العميل / المورد:</span>
                  <span className="font-semibold text-slate-900">
                    {deleteConfirmInvoice.partyName}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-slate-200">
                  <span className="text-slate-600 font-semibold">إجمالي الفاتورة:</span>
                  <span className="font-mono-num font-bold text-red-700" dir="ltr">
                    {formatMoney(deleteConfirmInvoice.total, deleteConfirmInvoice.currency)}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-950 space-y-1.5 leading-relaxed">
                <div className="font-bold text-amber-900">
                  عند تأكيد حذف هذه الفاتورة سيقوم النظام تلقائياً بـ:
                </div>
                <ul className="list-disc pr-4 space-y-1 text-[11px]">
                  <li>حذف الفاتورة نهائياً من سجل الفواتير.</li>
                  <li>إعادة تسوية كميات المخزون والأرقام التسلسلية (IMEI) المرتبطة بها.</li>
                  <li>عكس أثر الفاتورة على رصيد العميل/المورد ونقاط الولاء.</li>
                  <li>حذف القيد المحاسبي المرحّل آلياً وعكس أثره على أرصدة الحسابات والصندوق.</li>
                </ul>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingInvoice}
                onClick={() => {
                  setDeleteError(null);
                  setDeleteConfirmInvoice(null);
                }}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                تراجع وإلغاء
              </button>
              <button
                type="button"
                disabled={deletingInvoice}
                onClick={async () => {
                  const target = deleteConfirmInvoice;
                  setDeletingInvoice(true);
                  setDeleteError(null);
                  try {
                    await onDeleteInvoice(target);
                    if (editingInvoice?.id === target.id) {
                      setEditingInvoice(null);
                      setMode('list');
                    }
                    setDeleteConfirmInvoice(null);
                    setActionNotice({
                      kind: 'success',
                      text: `تم حذف الفاتورة ${target.invoiceNo} وعكس قيودها وأرصدتها بنجاح.`,
                    });
                  } catch (err) {
                    const rawMsg = err instanceof Error ? err.message : String(err ?? '');
                    let friendly = rawMsg || 'حدث خطأ غير متوقع أثناء الحذف.';
                    if (rawMsg) {
                      try {
                        const parsed = JSON.parse(rawMsg) as { error?: string };
                        if (parsed?.error) friendly = parsed.error;
                      } catch {
                        friendly = rawMsg;
                      }
                    }
                    setDeleteError(friendly);
                  } finally {
                    setDeletingInvoice(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingInvoice ? 'جارٍ الحذف وعكس القيود...' : 'نعم، حذف الفاتورة نهائياً'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Auto-Saved First Invoice + Clear or Keep Data Confirmation Modal */}
      {autoSavePrompt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-emerald-950">
                    {autoSavePrompt.savedInvoice
                      ? 'تم حفظ الفاتورة الأولى تلقائياً'
                      : 'بدء فاتورة جديدة'}
                  </h3>
                  <p className="text-[11px] text-emerald-800">
                    {autoSavePrompt.savedInvoice
                      ? 'تم ترحيل الفاتورة الأولى وحفظها بنجاح قبل الانتقال للفاتورة الجديدة'
                      : 'اختر هل تريد تفريغ البيانات الحالية أم الإبقاء عليها'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAutoSavePrompt(null)}
                aria-label="إغلاق"
                className="p-1 text-emerald-800 hover:bg-emerald-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {autoSavePrompt.savedInvoice && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">رقم الفاتورة المحفوظة:</span>
                    <span className="font-mono-num font-bold text-sky-800">
                      {autoSavePrompt.savedInvoice.invoiceNo}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">العميل / المورد:</span>
                    <span className="font-semibold text-slate-900">
                      {autoSavePrompt.savedInvoice.partyName}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">الإجمالي المرحّل:</span>
                    <span className="font-mono-num font-bold text-emerald-700" dir="ltr">
                      {formatMoney(
                        autoSavePrompt.savedInvoice.total,
                        autoSavePrompt.savedInvoice.currency
                      )}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-200 flex items-center gap-2">
                    {onPrintInvoiceDirect && (
                      <button
                        type="button"
                        onClick={() => onPrintInvoiceDirect(autoSavePrompt.savedInvoice!)}
                        className="flex-1 py-1.5 px-2.5 text-[11px] font-bold bg-emerald-600 border border-emerald-700 text-white rounded-md hover:bg-emerald-700 inline-flex items-center justify-center gap-1"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>طباعة فورية</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onPreviewInvoice(autoSavePrompt.savedInvoice!)}
                      className="flex-1 py-1.5 px-2.5 text-[11px] font-medium bg-white border border-sky-200 text-sky-700 rounded-md hover:bg-sky-50 inline-flex items-center justify-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>معاينة</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onWhatsAppInvoice(autoSavePrompt.savedInvoice!, false)}
                      className="flex-1 py-1.5 px-2.5 text-[11px] font-medium bg-white border border-emerald-200 text-emerald-700 rounded-md hover:bg-emerald-50 inline-flex items-center justify-center gap-1"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>إرسال واتساب</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg text-slate-800 font-medium leading-relaxed">
                هل تريد <strong className="text-sky-900">تفريغ بيانات الفاتورة</strong> لبدء
                الفاتورة الجديدة فارغة، أم{' '}
                <strong className="text-slate-900">الإبقاء على البيانات الحالية</strong> للتعديل
                عليها؟
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleKeepDataForNewInvoice}
                className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-100"
              >
                لا، الإبقاء على البيانات كما هي
              </button>
              <button
                type="button"
                onClick={handleConfirmClearForNewInvoice}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg"
              >
                نعم، تفريغ البيانات (فاتورة فارغة)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add New Product Modal (Directly Inside Invoices) */}
      {quickProductOpen && onQuickCreateProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleQuickCreateProductSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-xl"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-sky-50/70 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-slate-900 text-[#F4D87B] flex items-center justify-center shrink-0">
                  <PackagePlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    إضافة صنف جديد سريعاً داخل الفاتورة
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    يُحفظ الصنف في المخزون تلقائياً ويمكن إدراجه مباشرة في الفاتورة الحالية
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQprError(null);
                  setQuickProductOpen(false);
                }}
                aria-label="إغلاق"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-white/80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {qprError && (
              <div className="mx-5 mt-3 p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-semibold shrink-0">
                {qprError}
              </div>
            )}

            <div className="p-5 flex-1 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">اسم الصنف / المنتج *</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={qprName}
                  onChange={(e) => setQprName(toUpperEnglishProductName(e.target.value))}
                  placeholder="مثال: آيفون 16 برو ماكس 256GB أو شاحن أنكر 65 واط..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">الباركود (Barcode)</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={qprBarcode}
                      onChange={(e) => setQprBarcode(e.target.value)}
                      placeholder="امسح أو اكتب الباركود"
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setCameraScannerTarget('quick_product_barcode')}
                      title="قراءة الباركود بالكاميرا"
                      className="px-2.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg shrink-0 inline-flex items-center justify-center"
                    >
                      <Camera className="w-4 h-4 text-sky-300" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">رمز الصنف (SKU)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={qprSku}
                    onChange={(e) => setQprSku(e.target.value)}
                    placeholder="SKU-1001"
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">التصنيف</label>
                  <select
                    value={qprCategory}
                    onChange={(e) => setQprCategory(e.target.value as ProductCategory)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">الماركة (اختياري)</label>
                  <input
                    type="text"
                    value={qprBrand}
                    onChange={(e) => setQprBrand(e.target.value)}
                    placeholder="Apple / Samsung / Anker"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">الوحدة</label>
                  <input
                    type="text"
                    value={qprUnit}
                    onChange={(e) => setQprUnit(e.target.value)}
                    placeholder="قطعة / كرتون / علبة"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    الرصيد الافتتاحي بالمخزن
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={qprStockQty}
                    onChange={(e) => setQprStockQty(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                  />
                  {invoiceType === 'purchase' && (
                    <p className="mt-1 text-[10px] text-amber-700 font-semibold">
                      اتركه 0 عند الشراء — ستُضاف الكمية المشتراة وتُحسب التكلفة تلقائياً عند حفظ الفاتورة.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    سعر التكلفة ({settings.baseCurrency})
                  </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={qprCostPrice}
                      onChange={(e) => setQprCostPrice(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 font-mono-num bg-white border border-slate-300 rounded-lg"
                    />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    سعر البيع ({settings.baseCurrency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={qprRetailPrice}
                    onChange={(e) => setQprRetailPrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 font-mono-num bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    سعر الجملة ({settings.baseCurrency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={qprWholesalePrice}
                    onChange={(e) => setQprWholesalePrice(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="اختياري"
                    className="w-full px-3 py-2 font-mono-num bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg">
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-emerald-950">
                  <input
                    type="checkbox"
                    checked={qprAutoInsert}
                    onChange={(e) => setQprAutoInsert(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span>إدراج الصنف مباشرة في الفاتورة الحالية بعد الحفظ</span>
                </label>
                {qprAutoInsert && (
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-medium text-emerald-900">الكمية بالفاتورة:</label>
                    <input
                      type="number"
                      min={0.001}
                      step="any"
                      value={qprInsertQty}
                      onChange={(e) =>
                        setQprInsertQty(Math.max(0.001, Number(e.target.value) || 1))
                      }
                      className="w-16 px-2 py-1 text-center font-mono-num bg-white border border-emerald-300 rounded-md"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={qprRequiresImei}
                  onChange={(e) => setQprRequiresImei(e.target.checked)}
                  className="w-4 h-4 accent-sky-700"
                />
                <span>يتطلب تتبع رقم تسلسلي / IMEI لكل قطعة</span>
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={qprSaving}
                onClick={() => setQuickProductOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={qprSaving || !qprName.trim()}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <PackagePlus className="w-3.5 h-3.5" />
                <span>
                  {qprSaving
                    ? 'جارٍ الحفظ...'
                    : qprAutoInsert
                    ? 'حفظ وإدراج الصنف في الفاتورة'
                    : 'حفظ الصنف بالمخزون'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Precision PDF / Excel / CSV Importer Modal for Purchase & Sale Invoices */}
      {pdfImportOpen && onQuickCreateProduct && (
        <PdfProductImportModal
          mode="invoice"
          invoiceType={invoiceType}
          currency={invoiceCurrency}
          baseCurrency={settings.baseCurrency}
          exchangeRate={
            invoiceCurrency === settings.baseCurrency
              ? 1
              : normalizeExchangeRateValue(exchangeRate, invoiceCurrency, settings.baseCurrency)
          }
          exchangeRatesByCurrency={effectiveRates}
          defaultWarehouse="main"
          products={sellableProducts}
          onCreateProduct={onQuickCreateProduct}
          onUpdateProduct={onUpdateProduct}
          onConfirmInvoiceItems={(imported: InvoiceImportedLinePayload[], detectedHeader) => {
            if (detectedHeader) {
              if (detectedHeader.invoiceType) {
                setInvoiceType(detectedHeader.invoiceType);
              }
              if (detectedHeader.currency) {
                handleChangeInvoiceCurrency(detectedHeader.currency);
              }
              if (detectedHeader.date) {
                setDate(detectedHeader.date);
              }
              if (detectedHeader.discount > 0) {
                setDiscountMode('amount');
                setDiscount(detectedHeader.discount);
              }
              let resolvedIsCashWalkIn = isCashWalkInCustomer(partyId, partyName);
              if (detectedHeader.partyName && String(detectedHeader.partyName).trim()) {
                const cleanPName = String(detectedHeader.partyName).trim().replace(/\s+/g, ' ');
                const matchedParty = parties.find(
                  (p) => String(p?.name || '').trim().toLowerCase() === cleanPName.toLowerCase()
                );
                if (matchedParty) {
                  setPartyId(matchedParty.id);
                  setPartyName(matchedParty.name);
                  if (matchedParty.phone) setPartyPhone(matchedParty.phone);
                  resolvedIsCashWalkIn = isCashWalkInCustomer(matchedParty.id, matchedParty.name);
                } else {
                  setPartyId('');
                  setPartyName(cleanPName);
                  if (detectedHeader.partyPhone) {
                    setPartyPhone(detectedHeader.partyPhone);
                  }
                  resolvedIsCashWalkIn = isCashWalkInCustomer('', cleanPName);
                }
              }
              if (detectedHeader.paymentMethod) {
                if (
                  resolvedIsCashWalkIn &&
                  (detectedHeader.paymentMethod === 'credit' ||
                    detectedHeader.paymentMethod === 'installment')
                ) {
                  setPaymentMethod('cash');
                  setPaidAmount('');
                  showCashCustomerNotice('تنبيه: العميل نقدي', 'تم حفظ طريقة السداد نقداً تلقائياً');
                } else {
                  setPaymentMethod(detectedHeader.paymentMethod);
                  if (detectedHeader.paymentMethod === 'credit') {
                    setPaidAmount('0');
                  } else if (detectedHeader.paidAmount > 0) {
                    setPaidAmount(String(detectedHeader.paidAmount));
                  }
                }
              } else if (resolvedIsCashWalkIn) {
                setPaymentMethod('cash');
                setPaidAmount('');
              } else if (!manualPaymentChosenRef.current) {
                setPaymentMethod('credit');
                setPaidAmount('0');
              }
              if (detectedHeader.notes) {
                setNotes((prev) =>
                  prev ? `${prev} | ${detectedHeader.notes}` : detectedHeader.notes
                );
              }
            }

            const newLines: InvoiceItem[] = imported.map((imp) => {
              const safeQty = sanitizeLineQty(imp.qty, imp.imei);
              return {
                productId: imp.productId,
                name: imp.notes ? `${imp.name} (${imp.notes})` : imp.name,
                sku: imp.sku,
                qty: safeQty,
                unitPrice: imp.unitPrice,
                costPrice: imp.costPrice,
                ...(imp.imei ? { imei: imp.imei } : {}),
                total: safeMul(safeQty, imp.unitPrice, 2),
              };
            });
            setMode('create');
            const remainingCap = Math.max(0, MAX_INVOICE_ITEMS - items.length);
            const acceptedLines = newLines.slice(0, remainingCap);
            if (acceptedLines.length > 0) {
              setItems((prev) => [...prev, ...acceptedLines].slice(0, MAX_INVOICE_ITEMS));
              setHasUnsavedChanges(true);
            }
            setScanFeedback({
              kind: newLines.length > remainingCap ? 'error' : 'success',
              message:
                newLines.length > remainingCap
                  ? `تم استيراد (${acceptedLines.length}) صنف فقط لأن الحد الأقصى للفاتورة هو ${MAX_INVOICE_ITEMS} صنفاً.`
                  : `تم استيراد وإدراج (${acceptedLines.length}) صنف بنجاح في الفاتورة${
                      detectedHeader?.partyName ? ` (${detectedHeader.partyName})` : ''
                    }.`,
            });
          }}
          onClose={() => setPdfImportOpen(false)}
        />
      )}
      {/* Camera Barcode / IMEI Scanner Modal */}
      {cameraScannerTarget && (
        <CameraBarcodeScannerModal
          title={
            cameraScannerTarget === 'invoice_pos'
              ? 'إضافة الأصناف للفاتورة عبر الكاميرا'
              : cameraScannerTarget === 'item_imei'
              ? 'قراءة الرقم التسلسلي (IMEI) عبر الكاميرا'
              : cameraScannerTarget === 'edit_product_barcode'
              ? 'مسح باركود لتعديله أو ربطه بالصنف'
              : 'مسح باركود الصنف الجديد'
          }
          subtitle={
            cameraScannerTarget === 'invoice_pos'
              ? 'وجّه الكاميرا نحو باركود المنتج أو رقم IMEI — يدعم المسح المستمر لعدة أصناف متتالية'
              : cameraScannerTarget === 'item_imei'
              ? 'وجّه الكاميرا نحو ملصق IMEI على عبوة الجهاز'
              : cameraScannerTarget === 'edit_product_barcode'
              ? 'وجّه الكاميرا نحو ملصق الباركود لربطه ببطاقة الصنف فوراً'
              : 'وجّه الكاميرا نحو باركود الصنف لإدراجه في البطاقة'
          }
          allowContinuous={cameraScannerTarget === 'invoice_pos'}
          defaultContinuous={cameraScannerTarget === 'invoice_pos'}
          onDetect={handleInvoiceCameraDetect}
          onClose={() => setCameraScannerTarget(null)}
        />
      )}
      {/* Onyx Pro Dedicated F9 / Enter Product Search & Selection Modal Window */}
      {onyxPickerModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setOnyxPickerModal(null)}
        >
          <div
            className="bg-[#11151E] border border-[#D4AF37]/55 rounded-xl w-full max-w-4xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3 bg-[#0D111A] border-b border-[#D4AF37]/30 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg btn-gold flex items-center justify-center font-mono text-xs font-extrabold shrink-0">
                  F9
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#F0CF65]">
                    البحث واختيار الصنف — نظام أونكس برو
                  </h3>
                  <p className="text-[11px] text-[#8B95A8]">
                    {onyxPickerModal.targetRowIdx === 'new'
                      ? 'ابحث بالاسم أو الباركود أو الرمز واضغط Enter أو انقر على الصنف لإضافته مباشرة في الفاتورة'
                      : `استبدال الصنف في السطر رقم ${(onyxPickerModal.targetRowIdx as number) + 1} — اضغط Enter أو انقر للاختيار`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onQuickCreateProduct && (
                  <button
                    type="button"
                    onClick={() => {
                      const q = onyxModalQuery;
                      setOnyxPickerModal(null);
                      openQuickProductModal(q);
                    }}
                    className="btn-gold px-3 py-1.5 text-xs rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    <span>+ صنف جديد</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOnyxPickerModal(null)}
                  className="p-1.5 text-[#C2C9D6] hover:text-[#F0CF65] rounded-lg border border-[#252E40]"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Search & Filter Bar */}
            <div className="p-3 bg-[#141925] border-b border-[#252E40] flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-[#D4AF37] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={onyxModalSearchRef}
                  type="text"
                  value={onyxModalQuery}
                  onChange={(e) => {
                    setOnyxModalQuery(e.target.value);
                    setOnyxModalHighlightIdx(0);
                  }}
                  onKeyDown={(e) => {
                    const maxVisibleIdx = Math.max(
                      0,
                      Math.min(200, onyxModalFilteredProducts.length) - 1
                    );
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setOnyxModalHighlightIdx((prev) => Math.min(prev + 1, maxVisibleIdx));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setOnyxModalHighlightIdx((prev) => Math.max(0, prev - 1));
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      const targetRow = onyxPickerModal.targetRowIdx;
                      setOnyxPickerModal(null);
                      setTimeout(() => {
                        if (targetRow === 'new') {
                          barcodeInputRef.current?.focus();
                        } else {
                          focusErpSelector(`[data-inv-row="${targetRow}"][data-inv-col="name"]`);
                        }
                      }, 30);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const picked =
                        onyxModalFilteredProducts[
                          Math.min(onyxModalHighlightIdx, maxVisibleIdx)
                        ];
                      if (picked) {
                        handlePickProductFromOnyxModal(picked);
                      }
                    }
                  }}
                  placeholder="ابحث باسم الصنف، الباركود، رمز الصنف، الماركة، أو المورد..."
                  className="w-full pr-9 pl-3 py-2 text-xs font-semibold rounded-lg"
                />
              </div>

              <select
                value={onyxModalCategory}
                onChange={(e) => {
                  setOnyxModalCategory(e.target.value as 'all' | ProductCategory);
                  setOnyxModalHighlightIdx(0);
                }}
                className="px-2.5 py-2 text-xs font-semibold rounded-lg"
              >
                <option value="all">جميع التصنيفات</option>
                {(Object.entries(CATEGORY_LABELS) as [ProductCategory, string][]).map(
                  ([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  )
                )}
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2C9D6] cursor-pointer select-none px-2">
                <input
                  type="checkbox"
                  checked={onyxModalInStockOnly}
                  onChange={(e) => {
                    setOnyxModalInStockOnly(e.target.checked);
                    setOnyxModalHighlightIdx(0);
                  }}
                  className="w-3.5 h-3.5 accent-[#D4AF37]"
                />
                <span>المتوفر فقط</span>
              </label>

              <div className="text-[11px] font-mono-num font-bold text-[#F0CF65] px-2">
                {onyxModalFilteredProducts.length} صنف
              </div>
            </div>

            {/* In-modal synced horizontal scroll progress indicator */}
            <div dir="ltr" className="h-[3px] w-full bg-[#1C2333] shrink-0 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#B48A18] via-[#D9B23B] to-[#F6E08E] origin-left transition-transform duration-75 will-change-transform"
                style={{ transform: `scaleX(${Math.max(0.02, onyxModalScrollPct / 100)})` }}
              />
            </div>

            {/* Onyx Pro Multi-Column Product Lookup Table */}
            <div
              ref={onyxPickerScrollRef}
              data-amh-scroll-target="onyx_item_picker"
              data-amh-scroll-label="الأصناف"
              onScroll={(e) => {
                const el = e.currentTarget;
                const max = Math.max(0, el.scrollHeight - el.clientHeight);
                setOnyxModalScrollPct(max > 0 ? Math.min(100, Math.round((el.scrollTop / max) * 100)) : 0);
              }}
              className="flex-1 overflow-y-auto"
            >
              {onyxModalFilteredProducts.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <p className="text-sm font-bold text-[#F3EFE6]">
                    لا توجد أصناف مطابقة للبحث «{onyxModalQuery}»
                  </p>
                  {onQuickCreateProduct && (
                    <button
                      type="button"
                      onClick={() => {
                        const q = onyxModalQuery;
                        setOnyxPickerModal(null);
                        openQuickProductModal(q);
                      }}
                      className="btn-gold px-4 py-2 text-xs rounded-lg inline-flex items-center gap-1.5"
                    >
                      <PackagePlus className="w-4 h-4" />
                      <span>+ تعريف صنف جديد وإضافته للفاتورة الآن</span>
                    </button>
                  )}
                </div>
              ) : (
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#141925] text-[#F0CF65]">
                    <tr>
                      <th className="py-2 px-2 text-center font-bold border-b border-l border-[#252E40] w-10">
                        م
                      </th>
                      <th className="py-2 px-2.5 text-right font-bold border-b border-l border-[#252E40] w-36">
                        الباركود / الرمز
                      </th>
                      <th className="py-2 px-3 text-right font-bold border-b border-l border-[#252E40]">
                        اسم الصنف
                      </th>
                      <th className="py-2 px-2 text-center font-bold border-b border-l border-[#252E40] w-16">
                        الوحدة
                      </th>
                      <th className="py-2 px-2 text-center font-bold border-b border-l border-[#252E40] w-20">
                        المتوفر
                      </th>
                      <th className="py-2 px-2.5 text-left font-bold border-b border-l border-[#252E40] w-28">
                        السعر ({invoiceCurrency})
                      </th>
                      <th className="py-2 px-2 text-center font-bold border-b border-[#252E40] w-20">
                        اختيار
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {onyxModalFilteredProducts.slice(0, 200).map((prod, pIdx) => {
                      const pricePreview = computeUnitPriceForProduct(prod);
                      const isHl = pIdx === onyxModalHighlightIdx;
                      return (
                        <tr
                          key={prod.id}
                          onMouseEnter={() => setOnyxModalHighlightIdx(pIdx)}
                          onClick={() => handlePickProductFromOnyxModal(prod)}
                          onContextMenu={(e) =>
                            openItemSalesHistoryContextMenu(e, {
                              productId: prod.id,
                              productName: prod.name,
                              sku: prod.sku,
                              targetRowIdx: null,
                            })
                          }
                          className={`cursor-pointer border-b border-[#252E40] transition-colors ${
                            isHl
                              ? 'bg-[#D4AF37]/20 text-[#F3EFE6]'
                              : pIdx % 2 === 1
                              ? 'bg-[#151B28] hover:bg-[#1C2333]'
                              : 'bg-[#11151E] hover:bg-[#1C2333]'
                          }`}
                        >
                          <td className="py-2 px-2 text-center font-mono-num font-bold text-[#F0CF65] border-l border-[#252E40]">
                            {pIdx + 1}
                          </td>
                          <td
                            className="py-2 px-2.5 font-mono-num text-[11px] text-[#C2C9D6] border-l border-[#252E40]"
                            dir="ltr"
                          >
                            <div>{prod.barcode || prod.sku}</div>
                            {prod.barcode && prod.sku && prod.barcode !== prod.sku && (
                              <div className="text-[10px] text-[#8B95A8]">{prod.sku}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 border-l border-[#252E40]">
                            <div className="font-bold text-[#F3EFE6]">{prod.name}</div>
                            {(prod.brand || prod.supplierName) && (
                              <div className="text-[10px] text-[#8B95A8]">
                                {[prod.brand, prod.supplierName].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center text-[#C2C9D6] border-l border-[#252E40]">
                            {prod.unit || 'قطعة'}
                          </td>
                          <td className="py-2 px-2 text-center font-mono-num font-bold border-l border-[#252E40]">
                            <span
                              className={prod.stockQty > 0 ? 'text-emerald-400' : 'text-rose-400'}
                            >
                              {prod.stockQty}
                            </span>
                          </td>
                          <td
                            className="py-2 px-2.5 text-left font-mono-num font-bold text-[#F0CF65] border-l border-[#252E40]"
                            dir="ltr"
                          >
                            {formatMoney(pricePreview, invoiceCurrency)}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <div className="inline-flex items-center gap-1">
                              {onUpdateProduct && (
                                <button
                                  type="button"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setEditProdModal(prod);
                                    setEditProdName(toUpperEnglishProductName(prod.name || ''));
                                    setEditProdBarcode(prod.barcode || '');
                                    setEditProdSku(prod.sku || '');
                                    setEditProdCost(Number(prod.costPrice) || 0);
                                    setEditProdRetail(Number(prod.retailPrice) || 0);
                                    setEditProdSemiWholesale(Number(prod.semiWholesalePrice) || 0);
                                    setEditProdWholesale(Number(prod.wholesalePrice) || 0);
                                    setEditProdMinStock(Number(prod.minStock) || 2);
                                  }}
                                  title="تعديل الصنف أو ربط باركود"
                                  className={`px-2 py-1 text-[10px] font-bold rounded border whitespace-nowrap inline-flex items-center gap-1 ${
                                    !prod.barcode?.trim()
                                      ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 hover:bg-amber-500/30'
                                      : 'bg-[#161C28] text-sky-300 border-[#252E40] hover:border-sky-400/60'
                                  }`}
                                >
                                  {!prod.barcode?.trim() ? (
                                    <>
                                      <Barcode className="w-3 h-3" />
                                      <span>+ باركود</span>
                                    </>
                                  ) : (
                                    <>
                                      <Pencil className="w-3 h-3" />
                                      <span>تعديل</span>
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  handlePickProductFromOnyxModal(prod);
                                }}
                                className={`px-2.5 py-1 text-[11px] font-bold rounded whitespace-nowrap ${
                                  isHl
                                    ? 'btn-gold'
                                    : 'bg-[#161C28] text-[#F0CF65] border border-[#D4AF37]/45'
                                }`}
                              >
                                اختيار
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer Shortcuts Hint */}
            <div className="px-4 py-2 bg-[#0D111A] border-t border-[#252E40] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8B95A8]">
              <span>
                التنقل السريع: <strong className="text-[#F0CF65] font-mono-num">↑ ↓</strong> للتمرير ·{' '}
                <strong className="text-[#F0CF65] font-mono-num">Enter</strong> للاختيار والإدراج الفوري ·{' '}
                <strong className="text-[#F0CF65] font-mono-num">Esc</strong> للإغلاق
              </span>
              <button
                type="button"
                onClick={() => setOnyxPickerModal(null)}
                className="px-3 py-1 text-xs font-semibold bg-[#161C28] border border-[#252E40] text-[#C2C9D6] rounded hover:border-[#D4AF37]"
              >
                إغلاق (Esc)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Edit Product & Barcode Modal (directly from Invoice) */}
      {editProdModal && onUpdateProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editProdName.trim()) {
                setEditProdError('يرجى إدخال اسم الصنف.');
                return;
              }
              if (
                (Number(editProdCost) || 0) < 0 ||
                (Number(editProdRetail) || 0) < 0 ||
                (Number(editProdSemiWholesale) || 0) < 0 ||
                (Number(editProdWholesale) || 0) < 0 ||
                (Number(editProdMinStock) || 0) < 0
              ) {
                setEditProdError('الأسعار والحد الأدنى للمخزون يجب أن تكون 0 أو أكبر.');
                return;
              }
              setEditProdError(null);
              setSavingEditProd(true);
              try {
                const cleanBarcode = editProdBarcode.trim();
                const cleanName = toUpperEnglishProductName(editProdName.trim());
                const cleanSku = editProdSku.trim();
                await onUpdateProduct(editProdModal.id, {
                  name: cleanName,
                  barcode: cleanBarcode,
                  sku: cleanSku,
                  costPrice: Math.max(0, Number(editProdCost) || 0),
                  retailPrice: Math.max(0, Number(editProdRetail) || 0),
                  semiWholesalePrice: Math.max(0, Number(editProdSemiWholesale) || 0),
                  wholesalePrice: Math.max(0, Number(editProdWholesale) || 0),
                  minStock: Math.max(0, Number(editProdMinStock) || 0),
                });
                const nextUpdatedCost = Math.max(0, Number(editProdCost) || 0);
                // Sync updated name/sku/costPrice into any matching rows in current invoice
                setItems((prev) =>
                  prev.map((row) =>
                    row.productId === editProdModal.id
                      ? {
                          ...row,
                          name: cleanName,
                          sku: cleanSku || row.sku,
                          costPrice:
                            invoiceType === 'sale' || invoiceType === 'sale_return'
                              ? nextUpdatedCost
                              : row.costPrice,
                        }
                      : row
                  )
                );
                setScanFeedback({
                  kind: 'success',
                  message: cleanBarcode
                    ? `تم تحديث بطاقة الصنف «${cleanName}» وربطه بالباركود (${cleanBarcode}) بنجاح ✓`
                    : `تم تحديث بيانات الصنف «${cleanName}» بنجاح ✓`,
                });
                setEditProdError(null);
                setEditProdModal(null);
              } finally {
                setSavingEditProd(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-amber-50/70 shrink-0">
              <div className="flex items-center gap-2">
                <Barcode className="w-5 h-5 text-amber-700" />
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    تعديل بطاقة الصنف وربط الباركود
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    تعديل فوري من داخل الفاتورة — يتم الحفظ مباشرة في المخزون
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditProdError(null);
                  setEditProdModal(null);
                }}
                aria-label="إغلاق"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-amber-100/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editProdError && (
              <div className="mx-5 mt-3 p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-semibold shrink-0">
                {editProdError}
              </div>
            )}

            <div className="p-5 flex-1 overflow-y-auto space-y-3.5 text-xs text-slate-800">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">اسم الصنف *</label>
                <input
                  type="text"
                  required
                  value={editProdName}
                  onChange={(e) => setEditProdName(toUpperEnglishProductName(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    الباركود (امسح بالماسح أو الكاميرا)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={editProdBarcode}
                      onChange={(e) => setEditProdBarcode(e.target.value)}
                      placeholder="امسح أو اكتب الباركود..."
                      className="flex-1 px-3 py-2 font-mono-num border border-amber-400 bg-amber-50/40 rounded-lg text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setCameraScannerTarget('edit_product_barcode')}
                      title="مسح الباركود بالكاميرا"
                      className="px-2.5 py-2 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg shrink-0"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">رمز الصنف (SKU)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={editProdSku}
                    onChange={(e) => setEditProdSku(e.target.value)}
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">التكلفة</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={editProdCost}
                    onChange={(e) => setEditProdCost(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">قطاعي</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editProdRetail}
                    onChange={(e) => setEditProdRetail(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">نصف جملة</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editProdSemiWholesale}
                    onChange={(e) => setEditProdSemiWholesale(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">جملة</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editProdWholesale}
                    onChange={(e) => setEditProdWholesale(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditProdModal(null)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingEditProd}
                className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg disabled:opacity-50"
              >
                {savingEditProd ? 'جارٍ الحفظ...' : 'حفظ تعديل الصنف والباركود'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Link Unregistered Barcode to Existing Product Modal */}
      {linkBarcodeModal && onUpdateProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const target = products.find((p) => p.id === linkBarcodeTargetProdId);
              if (!target) return;
              setLinkingBarcode(true);
              try {
                await onUpdateProduct(target.id, {
                  barcode: linkBarcodeModal.barcode,
                });
                const updatedProd: Product = {
                  ...target,
                  barcode: linkBarcodeModal.barcode,
                };
                handleQuickInsertProductFromColumn(updatedProd);
                playBarcodeBeep('success');
                setBarcodeScanInput('');
                setScanFeedback({
                  kind: 'success',
                  message: `تم ربط الباركود (${linkBarcodeModal.barcode}) بالصنف «${target.name}» وإضافته للفاتورة ✓`,
                });
                setLinkBarcodeModal(null);
                setLinkBarcodeTargetProdId('');
              } finally {
                setLinkingBarcode(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-amber-50/70">
              <div className="flex items-center gap-2">
                <Barcode className="w-5 h-5 text-amber-700" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  ربط الباركود بصنف موجود
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLinkBarcodeModal(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-800">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                <div className="text-[11px] text-amber-900 font-medium">الباركود غير المسجل:</div>
                <div className="font-mono-num text-base font-extrabold text-amber-950 mt-0.5" dir="ltr">
                  {linkBarcodeModal.barcode}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  اختر الصنف الموجود لربطه بهذا الباركود وإدراجه فوراً بالفاتورة *
                </label>
                <SearchableSelect
                  options={products.map((p) => ({
                    value: p.id,
                    label: p.name,
                    subLabel: p.barcode ? `باركود حالي: ${p.barcode}` : 'بدون باركود مسجل',
                    meta: `مخزون: ${p.stockQty}`,
                    keywords: `${p.name} ${p.sku || ''} ${p.barcode || ''} ${p.brand || ''}`,
                  }))}
                  value={linkBarcodeTargetProdId}
                  onChange={setLinkBarcodeTargetProdId}
                  emptyOptionLabel="ابحث واختر الصنف..."
                  searchPlaceholder="ابحث باسم الصنف أو الرمز..."
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkBarcodeModal(null)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={linkingBarcode || !linkBarcodeTargetProdId}
                className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg disabled:opacity-50"
              >
                {linkingBarcode ? 'جارٍ الربط...' : 'ربط الباركود وإضافة الصنف للفاتورة'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm & Adjust Day in Invoice Date Modal before Save & Post */}
      {saveDateConfirmOpen && (() => {
        const activeDraftDate = /^\d{4}-\d{2}-\d{2}$/.test(saveDateDraft)
          ? saveDateDraft
          : date || todayISO();
        const [draftY, draftM, draftD] = activeDraftDate.split('-');
        const currentDayNum = Number(draftD) || 1;
        const maxDaysInMonth = getDaysInMonthForISO(activeDraftDate);
        const weekdayLabel = formatArabicWeekday(activeDraftDate);
        const isCashSavePreview = isCashWalkInCustomer(partyId, partyName);

        const applyDraftDate = (nextIso: string) => {
          setSaveDateDraft(nextIso);
        };

        const confirmAndPostWithDate = () => {
          const finalIso = /^\d{4}-\d{2}-\d{2}$/.test(saveDateDraft)
            ? saveDateDraft
            : date || todayISO();
          setDate(finalIso);
          if (invoiceCurrency !== settings.baseCurrency) {
            const dated = getEffectiveRatesForDate(settings, finalIso).rates;
            const nextRate = dated[invoiceCurrency];
            if (nextRate && nextRate > 0) setExchangeRate(nextRate);
          }
          setSaveDateConfirmOpen(false);
          void handleSubmitInvoice(finalIso);
        };

        const cancelModal = () => {
          bixolonThermalAfterSaveRef.current = false;
          directPrintAfterSaveRef.current = false;
          setSaveDateConfirmOpen(false);
        };

        const isPrintQueued =
          bixolonThermalAfterSaveRef.current || directPrintAfterSaveRef.current;

        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelModal();
              } else if (e.key === 'F11') {
                e.preventDefault();
                e.stopPropagation();
                if (!bixolonThermalAfterSaveRef.current && !directPrintAfterSaveRef.current) {
                  if (onPrintInvoiceDirect) {
                    directPrintAfterSaveRef.current = true;
                  } else {
                    bixolonThermalAfterSaveRef.current = true;
                  }
                }
                confirmAndPostWithDate();
              } else if (e.key === 'F10') {
                e.preventDefault();
                e.stopPropagation();
                confirmAndPostWithDate();
              }
            }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                confirmAndPostWithDate();
              }}
              className="w-full max-w-md bg-[#0D1119] border border-[#D4AF37]/50 rounded-xl overflow-hidden shadow-2xl text-[#F3EFE6]"
              dir="rtl"
            >
              {/* Header */}
              <div className="px-4 py-3 bg-[#141925] border-b border-[#252E40] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
                    <CalendarDays className="w-4 h-4 text-[#F0CF65]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-[#F0CF65]">
                      تعديل اليوم في التاريخ قبل الترحيل
                    </h3>
                    <p className="text-[11px] text-[#9AA5B8]">
                      تأكد من يوم وتاريخ الفاتورة قبل الحفظ النهائي
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={cancelModal}
                  className="p-1.5 rounded-lg text-[#9AA5B8] hover:text-white hover:bg-[#1E2638] transition-colors"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="p-4 space-y-3.5 text-xs">
                {/* Brief Invoice Summary */}
                <div className="px-3 py-2 rounded-lg bg-[#141925] border border-[#252E40] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-[#D4AF37]/15 text-[#F0CF65] text-[10px] font-bold">
                      {INVOICE_TYPE_LABELS[invoiceType]}
                    </span>
                    <span className="font-bold text-white truncate">
                      {partyName || 'عميل نقدي'}
                    </span>
                    {isCashSavePreview && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[10px] font-extrabold">
                        نقدي
                      </span>
                    )}
                  </div>
                  <div className="font-mono-num font-extrabold text-[#F0CF65]" dir="ltr">
                    {formatMoney(grandTotal, invoiceCurrency)}
                  </div>
                </div>

                {/* Live Full Date Display */}
                <div className="p-3 rounded-xl bg-[#141925] border border-[#D4AF37]/30 text-center space-y-1">
                  <div className="text-[11px] text-[#9AA5B8]">التاريخ المختار للفاتورة</div>
                  <div className="flex items-center justify-center gap-2">
                    {weekdayLabel && (
                      <span className="px-2 py-0.5 rounded-md bg-[#D4AF37]/15 text-[#F0CF65] font-bold text-xs">
                        {weekdayLabel}
                      </span>
                    )}
                    <span className="font-mono-num text-xl font-extrabold text-white tracking-wider" dir="ltr">
                      {activeDraftDate}
                    </span>
                  </div>
                </div>

                {/* Day-of-Month Focused Adjuster */}
                <div className="p-3 rounded-xl bg-[#111622] border border-[#252E40] space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[#F0CF65]">تعديل اليوم (Day)</span>
                    <span className="text-[#8B95A8] font-mono-num" dir="ltr">
                      {draftY}-{draftM} (1–{maxDaysInMonth})
                    </span>
                  </div>

                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => applyDraftDate(addDaysISO(activeDraftDate, -1))}
                      className="h-10 px-3 rounded-lg bg-[#1A2130] hover:bg-[#232D42] border border-[#2F3B52] text-[#E5E9F0] font-bold inline-flex items-center gap-1 transition-colors"
                      title="ترجيع التاريخ يوماً (-1)"
                    >
                      <ChevronRight className="w-4 h-4 text-[#F0CF65]" />
                      <span>-1 يوم</span>
                    </button>

                    <div className="flex items-center border border-[#D4AF37]/55 rounded-lg bg-[#090D14] overflow-hidden">
                      <input
                        ref={saveDateDayInputRef}
                        type="number"
                        min={1}
                        max={maxDaysInMonth}
                        value={currentDayNum}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          if (!Number.isFinite(raw)) return;
                          applyDraftDate(setDayOfMonthISO(activeDraftDate, raw));
                        }}
                        dir="ltr"
                        aria-label="رقم اليوم في الشهر"
                        className="w-20 h-10 text-center font-mono-num text-lg font-extrabold text-[#F0CF65] bg-transparent border-0 focus:outline-none focus:ring-0"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => applyDraftDate(addDaysISO(activeDraftDate, 1))}
                      className="h-10 px-3 rounded-lg bg-[#1A2130] hover:bg-[#232D42] border border-[#2F3B52] text-[#E5E9F0] font-bold inline-flex items-center gap-1 transition-colors"
                      title="تقديم التاريخ يوماً (+1)"
                    >
                      <span>+1 يوم</span>
                      <ChevronLeft className="w-4 h-4 text-[#F0CF65]" />
                    </button>
                  </div>

                  {/* Quick Day Shortcuts */}
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => applyDraftDate(addDaysISO(todayISO(), -1))}
                      className={`py-1.5 px-2 rounded-md text-[11px] font-bold border transition-colors ${
                        activeDraftDate === addDaysISO(todayISO(), -1)
                          ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#F0CF65]'
                          : 'bg-[#161C28] border-[#252E40] text-[#C2C9D6] hover:bg-[#1E2638]'
                      }`}
                    >
                      أمس
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDraftDate(todayISO())}
                      className={`py-1.5 px-2 rounded-md text-[11px] font-bold border transition-colors ${
                        activeDraftDate === todayISO()
                          ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#F0CF65]'
                          : 'bg-[#161C28] border-[#252E40] text-[#C2C9D6] hover:bg-[#1E2638]'
                      }`}
                    >
                      اليوم
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDraftDate(addDaysISO(todayISO(), 1))}
                      className={`py-1.5 px-2 rounded-md text-[11px] font-bold border transition-colors ${
                        activeDraftDate === addDaysISO(todayISO(), 1)
                          ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#F0CF65]'
                          : 'bg-[#161C28] border-[#252E40] text-[#C2C9D6] hover:bg-[#1E2638]'
                      }`}
                    >
                      غداً
                    </button>
                  </div>
                </div>

                {/* Full Date Picker (Optional Month/Year adjustment) */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#141925] border border-[#252E40]">
                  <label className="text-[11px] font-semibold text-[#C2C9D6] shrink-0">
                    التاريخ الكامل:
                  </label>
                  <input
                    type="date"
                    value={activeDraftDate}
                    onChange={(e) => {
                      if (e.target.value) applyDraftDate(e.target.value);
                    }}
                    className="px-2 py-1 text-xs font-mono-num font-bold bg-[#090D14] border border-[#2F3B52] rounded text-white"
                  />
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-4 py-3 bg-[#141925] border-t border-[#252E40] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelModal}
                  className="px-4 py-2 text-xs font-bold bg-[#1A2130] hover:bg-[#232D42] border border-[#2F3B52] text-[#C2C9D6] rounded-lg transition-colors"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className={`${
                    isPrintQueued
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'btn-gold'
                  } px-5 py-2 text-xs font-extrabold rounded-lg inline-flex items-center gap-1.5 shadow-md disabled:opacity-50 transition-colors`}
                >
                  {isPrintQueued ? (
                    <Printer className="w-4 h-4" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {isPrintQueued
                      ? editingInvoice
                        ? 'تأكيد وحفظ التعديل وطباعة (F11)'
                        : 'تأكيد وحفظ وترحيل وطباعة (F11)'
                      : editingInvoice
                      ? 'تأكيد التاريخ وحفظ التعديل'
                      : 'تأكيد التاريخ وحفظ وترحيل'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Right-Click Item Sales History Popup (Recent Customers & Selling Prices) */}
      {itemSalesHistoryMenu && (() => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const cardWidth = Math.min(430, vw - 24);
        const estimatedHeight = 400;
        const isSmallScreen = vw < 640;
        const clampedLeft = Math.max(12, Math.min(itemSalesHistoryMenu.x - cardWidth / 2, vw - cardWidth - 12));
        const clampedTop = Math.max(12, Math.min(itemSalesHistoryMenu.y + 8, vh - estimatedHeight - 12));
        const canApplyPrice = itemSalesHistoryMenu.targetRowIdx !== null;

        return (
          <div
            className="fixed inset-0 z-[90] bg-black/45 sm:bg-black/25"
            onClick={() => setItemSalesHistoryMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setItemSalesHistoryMenu(null);
            }}
          >
            <div
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              style={
                isSmallScreen
                  ? {
                      position: 'fixed',
                      left: '12px',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                    }
                  : {
                      position: 'fixed',
                      left: `${clampedLeft}px`,
                      top: `${clampedTop}px`,
                      width: `${cardWidth}px`,
                    }
              }
              className="bg-[#0D1119] border border-[#D4AF37]/65 rounded-xl shadow-2xl overflow-hidden text-[#F3EFE6]"
            >
              {/* Header */}
              <div className="px-3.5 py-2.5 bg-[#141925] border-b border-[#252E40] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
                    <History className="w-4 h-4 text-[#F0CF65]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[#F0CF65] truncate">
                      {invoiceType === 'sale_return'
                        ? `مبيعات العميل (${partyName || 'المحدد'}) فقط: ${itemSalesHistoryMenu.productName}`
                        : `آخر العملاء وأسعار البيع: ${itemSalesHistoryMenu.productName}`}
                    </div>
                    <div className="text-[10px] text-[#9AA5B8]">
                      {itemSalesHistoryRows.length > 0
                        ? `تم العثور على ${itemSalesHistoryRows.length} عملية بيع${
                            invoiceType === 'sale_return' ? ` للعميل «${partyName || 'المحدد'}»` : ''
                          }${canApplyPrice ? ' — اضغط على أي سطر لاعتماد سعره' : ''}`
                        : invoiceType === 'sale_return'
                        ? `مبيعات العميل «${partyName || 'المحدد'}» السابقة لهذا الصنف`
                        : 'سجل أسعار المبيعات السابقة لهذا الصنف'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setItemSalesHistoryMenu(null)}
                  className="p-1 rounded text-[#9AA5B8] hover:text-white hover:bg-[#1E2638] shrink-0"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body List */}
              <div className="max-h-80 overflow-y-auto divide-y divide-[#252E40]">
                {itemSalesHistoryRows.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-[#9AA5B8]">
                    {invoiceType === 'sale_return'
                      ? `لم يتم بيع هذا الصنف سابقاً للعميل «${partyName || 'المحدد'}» في فواتير المبيعات.`
                      : 'لم يتم بيع هذا الصنف لأي عميل سابقاً في فواتير المبيعات.'}
                  </div>
                ) : (
                  itemSalesHistoryRows.map((row, rIdx) => (
                    <div
                      key={`${row.invoiceId}-${rIdx}`}
                      onClick={() => {
                        if (typeof itemSalesHistoryMenu.targetRowIdx === 'number') {
                          handleUpdateLinePrice(
                            itemSalesHistoryMenu.targetRowIdx,
                            row.priceInCurrentCurrency
                          );
                          setItemSalesHistoryMenu(null);
                        } else if (itemSalesHistoryMenu.targetRowIdx === 'new') {
                          setItemPrice(row.priceInCurrentCurrency);
                          setItemSalesHistoryMenu(null);
                        }
                      }}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs transition-colors ${
                        row.isCurrentCustomer
                          ? 'bg-[#D4AF37]/12 hover:bg-[#D4AF37]/20'
                          : 'hover:bg-[#161D2C]'
                      } ${canApplyPrice ? 'cursor-pointer' : ''}`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-white truncate">
                            {row.partyName}
                          </span>
                          {row.isCurrentCustomer && (
                            <span className="px-1.5 py-0.2 rounded bg-[#D4AF37]/25 text-[#F0CF65] border border-[#D4AF37]/45 text-[9px] font-bold">
                              العميل الحالي
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                              row.paymentMethod === 'cash'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {PAYMENT_METHOD_LABELS[row.paymentMethod]}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#8B95A8] flex items-center gap-2 font-mono-num">
                          <span>{row.date}</span>
                          <span>·</span>
                          <span>{row.invoiceNo}</span>
                          <span>·</span>
                          <span>الكمية: {row.qty}</span>
                        </div>
                      </div>

                      <div className="text-left shrink-0 space-y-0.5" dir="ltr">
                        <div className="font-mono-num text-sm font-extrabold text-[#F0CF65]">
                          {formatMoney(row.unitPrice, row.currency)}
                        </div>
                        {row.currency !== invoiceCurrency && (
                          <div className="font-mono-num text-[10px] text-emerald-300">
                            ≈ {formatMoney(row.priceInCurrentCurrency, invoiceCurrency)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Footer */}
              <div className="px-3.5 py-2 bg-[#141925] border-t border-[#252E40] flex items-center justify-between text-[10px] text-[#8B95A8]">
                <span>
                  {canApplyPrice
                    ? 'انقر على أي عميل لاعتماد سعره في الفاتورة'
                    : 'آخر عمليات البيع المسجلة'}
                </span>
                <button
                  type="button"
                  onClick={() => setItemSalesHistoryMenu(null)}
                  className="px-2.5 py-1 rounded bg-[#1A2130] hover:bg-[#232D42] text-[#C2C9D6] font-bold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Prompt: Negative-Stock Product Import Confirmation */}
      {negStockPrompt && (
        <div
          className="fixed inset-0 z-[9990] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-amber-300 rounded-2xl shadow-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-slate-900">
                  استيراد منتج (الرصيد بالسالب)
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  الصنف <strong className="text-slate-900">{negStockPrompt.product.name}</strong>{' '}
                  رصيده الحالي{' '}
                  <strong className="font-mono-num text-red-700" dir="ltr">
                    {negStockPrompt.product.stockQty}
                  </strong>{' '}
                  ولا يكفي لهذه الكمية. هل تريد استيراد منتج من مورد الآن؟
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNegStockPrompt(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                لا
              </button>
              <button
                type="button"
                onClick={openQuickImportFromNegPrompt}
                className="px-4 py-2 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
              >
                نعم — استيراد منتج
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Quick Product Import Modal */}
      {quickImportModal && (
        <div
          className="fixed inset-0 z-[9995] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveQuickImport}
            className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md w-full overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="font-display text-sm font-bold">استيراد منتج سريع</div>
              <button
                type="button"
                onClick={() => setQuickImportModal(null)}
                className="text-slate-300 hover:text-white text-xs px-2 py-1"
              >
                إغلاق
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">المنتج</label>
                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-bold text-slate-900 flex items-center justify-between gap-2">
                  <span className="truncate">{quickImportModal.product.name}</span>
                  <span className="font-mono-num text-[11px] text-red-700 shrink-0" dir="ltr">
                    المتاح: {quickImportModal.product.stockQty}
                  </span>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">المورد</label>
                <SearchableSelect
                  options={parties
                    .filter((pt) => pt.partyType === 'supplier' || pt.partyType === 'both')
                    .map((pt) => ({
                      value: pt.id,
                      label: pt.name,
                      sublabel: pt.phone || undefined,
                    }))}
                  value={quickImportModal.supplierId}
                  onChange={(val) =>
                    setQuickImportModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            supplierId: val,
                            paymentMethod: val ? 'credit' : 'cash',
                          }
                        : prev
                    )
                  }
                  emptyOptionLabel="مورد نقدي"
                  placeholder="اختر المورد..."
                  searchPlaceholder="ابحث عن اسم المورد..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">التاريخ</label>
                  <input
                    type="date"
                    required
                    value={quickImportModal.date}
                    onChange={(e) =>
                      setQuickImportModal((prev) =>
                        prev ? { ...prev, date: e.target.value } : prev
                      )
                    }
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">طريقة الدفع</label>
                  <select
                    value={quickImportModal.supplierId ? quickImportModal.paymentMethod : 'cash'}
                    disabled={!quickImportModal.supplierId}
                    onChange={(e) =>
                      setQuickImportModal((prev) =>
                        prev ? { ...prev, paymentMethod: e.target.value as PaymentMethod } : prev
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="credit">آجل (على حساب المورد)</option>
                    <option value="cash">نقدي</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">الكمية</label>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    required
                    value={quickImportModal.qty}
                    onChange={(e) =>
                      setQuickImportModal((prev) =>
                        prev ? { ...prev, qty: Math.max(1, Number(e.target.value) || 1) } : prev
                      )
                    }
                    className="w-full px-3 py-2 font-mono-num font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">السعر</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={quickImportModal.unitPrice}
                    onChange={(e) =>
                      setQuickImportModal((prev) =>
                        prev ? { ...prev, unitPrice: Math.max(0, Number(e.target.value) || 0) } : prev
                      )
                    }
                    className="w-full px-3 py-2 font-mono-num font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">العملة</label>
                  <select
                    value={quickImportModal.currency}
                    onChange={(e) =>
                      setQuickImportModal((prev) =>
                        prev ? { ...prev, currency: e.target.value as CurrencyCode } : prev
                      )
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="YER">YER (ر.ي)</option>
                    <option value="SAR">SAR (ر.س)</option>
                  </select>
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between text-emerald-900">
                <span>الإجمالي:</span>
                <strong className="font-mono-num text-sm" dir="ltr">
                  {formatMoney(
                    (Number(quickImportModal.qty) || 0) * (Number(quickImportModal.unitPrice) || 0),
                    quickImportModal.currency
                  )}
                </strong>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickImportModal(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-white"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingQuickImport}
                className="px-5 py-2 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white shadow-xs"
              >
                {savingQuickImport ? 'جاري الحفظ...' : 'حفظ وإدراج في الفاتورة'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Per-Currency Credit Limit Exceeded In-App Confirmation Modal */}
      {creditLimitConfirmModal && (
        <div className="fixed inset-0 z-[80] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-rose-300 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-900 font-extrabold text-sm">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                <span>تنبيه تجاوز سقف الحساب ({creditLimitConfirmModal.currency})</span>
              </div>
              <button
                type="button"
                onClick={() => setCreditLimitConfirmModal(null)}
                className="p-1 text-rose-700 hover:bg-rose-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-800">
              <p className="leading-relaxed">
                الفاتورة الآجلة لحساب <strong className="text-slate-950">{creditLimitConfirmModal.partyName}</strong> ستتجاوز السقف المحدد بعملة{' '}
                <strong>{CURRENCY_NAMES[creditLimitConfirmModal.currency]}</strong>:
              </p>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 font-mono-num">
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">الرصيد الحالي:</span>
                  <strong dir="ltr">
                    {formatMoney(
                      creditLimitConfirmModal.currentBalance,
                      creditLimitConfirmModal.currency
                    )}
                  </strong>
                </div>
                <div className="flex justify-between text-amber-800">
                  <span className="font-sans">صافي الآجل في الفاتورة:</span>
                  <strong dir="ltr">
                    +{' '}
                    {formatMoney(
                      creditLimitConfirmModal.invoiceAdded,
                      creditLimitConfirmModal.currency
                    )}
                  </strong>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200 text-rose-700">
                  <span className="font-sans font-bold">الرصيد المتوقع بعد الفاتورة:</span>
                  <strong dir="ltr">
                    {formatMoney(
                      creditLimitConfirmModal.projectedBalance,
                      creditLimitConfirmModal.currency
                    )}
                  </strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span className="font-sans font-bold">السقف المسموح للعملة:</span>
                  <strong dir="ltr">
                    {formatMoney(creditLimitConfirmModal.limit, creditLimitConfirmModal.currency)}
                  </strong>
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreditLimitConfirmModal(null)}
                className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                تراجع وتعديل الفاتورة
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetDate = creditLimitConfirmModal.overrideDate;
                  setCreditLimitConfirmModal(null);
                  void handleSubmitInvoice(targetDate, true);
                }}
                className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg"
              >
                تأكيد التجاوز وحفظ الفاتورة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
