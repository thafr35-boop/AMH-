import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  MessageCircle,
  Package,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import {
  Account,
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CashboxType,
  CURRENCY_NAMES,
  CurrencyCode,
  exportToCsv,
  formatMoney,
  Invoice,
  INVOICE_TYPE_LABELS,
  Party,
  Product,
  RepairCard,
  REPAIR_STATUS_LABELS,
  todayISO,
  Voucher,
  VOUCHER_TYPE_LABELS,
  VoucherLine,
  InvoiceItem,
  InvoiceType,
  PaymentMethod,
  RepairStatus,
  WarehouseCode,
  WorkspaceSettings,
} from '../../types/amh';
import {
  computeAccountMultiCurrencyStatement,
  computeAllAccountsMultiCurrencyMap,
  computeAllPartiesMultiCurrencyMap,
  computePartyMultiCurrencyStatement,
  isAnyCashboxAccountCode,
  isCreditReturnInvoice,
  MultiCurrencyStatementRow,
} from '../../lib/multiCurrencyStatement';
import {
  dispatchStatementPdfToWhatsApp,
  generateAccountStatementPdfFile,
  PdfStatementPayload,
  printAccountStatementPdf,
  savePdfDocumentToDevice,
} from '../../lib/statementPdf';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import { printHtmlDocument } from '../../lib/htmlPrint';
import {
  StatementOpenedRecord,
  StatementRecordModal,
} from './StatementRecordModal';

type ScopeMode =
  | 'all_accounts'
  | 'all_customers'
  | 'single_customer'
  | 'all_cashboxes'
  | 'single_cashbox'
  | 'all_suppliers'
  | 'single_supplier'
  | 'expenses_maintenance'
  | 'single_account';

type ExpenseSubScope = 'all' | 'maintenance_costs' | 'expenses' | 'employees';

type TxTypeChip =
  | 'sale'
  | 'purchase'
  | 'returns'
  | 'vouchers'
  | 'items'
  | 'collections'
  | 'maintenance';

type PaymentFilter = 'ALL' | 'cash' | 'credit';
type DatePreset = 'today' | 'week' | 'month' | 'last_month' | 'all' | 'custom';

interface StatementDisplayRow {
  key: string;
  date: string;
  docNo: string;
  docTypeLabel: string;
  txTypes: TxTypeChip[];
  paymentKind: 'cash' | 'credit' | 'other';
  accountLabel: string;
  description: string;
  itemDetailsText: string;
  notes: string;
  debit: number;
  credit: number;
  runningBalance: number;
  currency: CurrencyCode;
  subItems?: { label: string; detail: string; amountText?: string }[];
  linkedInvoice?: Invoice;
  linkedVoucher?: Voucher;
  linkedRepair?: RepairCard;
  productIds: string[];
  searchBlob: string;
}

interface CurrencyCardSummary {
  currency: CurrencyCode;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  count: number;
  isFilteredNet?: boolean;
  isPeriodFiltered?: boolean;
  actualAccountBalance?: number;
}

interface Props {
  parties: Party[];
  accounts: Account[];
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs?: RepairCard[];
  products?: Product[];
  settings: WorkspaceSettings;
  onUpdateInvoice?: (
    existingInvoice: Invoice,
    input: {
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
      templateStyle?: Invoice['templateStyle'];
      notes?: string;
      date?: string;
    }
  ) => Promise<Invoice | null>;
  onUpdateVoucher?: (
    existingVoucher: Voucher,
    input: {
      date: string;
      description: string;
      cashbox: CashboxType;
      currency?: CurrencyCode;
      nativeAmount?: number;
      partyId?: string;
      partyName?: string;
      partyPhone?: string;
      lines: VoucherLine[];
    }
  ) => Promise<Voucher | null>;
  onUpdateRepair?: (
    repair: RepairCard,
    patch: Partial<{
      customerName: string;
      customerPhone: string;
      deviceModel: string;
      imei: string;
      reportedFault: string;
      technicalDiagnosis: string;
      technicianName: string;
      status: RepairStatus;
      laborCost: number;
      advancePaid: number;
      warrantyDays: number;
      notes: string;
      currency: CurrencyCode;
    }>
  ) => Promise<void>;
  onDeleteInvoice?: (invoice: Invoice) => Promise<void>;
  onDeleteVoucher?: (voucher: Voucher) => Promise<void>;
  onDeleteRepair?: (repair: RepairCard) => Promise<void>;
  onOpenInvoiceInModule?: (invoice: Invoice) => void;
  onPreviewInvoice?: (invoice: Invoice) => void;
  onOpenVoucherInModule?: (voucher: Voucher) => void;
  onOpenRepairInModule?: (repair: RepairCard) => void;
  initialPartyId?: string;
  initialAccountId?: string;
  readOnly?: boolean;
}

const SCOPE_OPTIONS: { id: ScopeMode; label: string; icon: typeof Users }[] = [
  { id: 'all_accounts', label: 'كل الحسابات', icon: BookOpen },
  { id: 'all_customers', label: 'كل العملاء', icon: Users },
  { id: 'single_customer', label: 'عميل محدد', icon: Users },
  { id: 'all_cashboxes', label: 'كل الصناديق', icon: Wallet },
  { id: 'single_cashbox', label: 'صندوق محدد', icon: Wallet },
  { id: 'all_suppliers', label: 'كل الموردين', icon: Building2 },
  { id: 'single_supplier', label: 'مورد محدد', icon: Building2 },
  { id: 'expenses_maintenance', label: 'المصروفات / الصيانة', icon: Wrench },
  { id: 'single_account', label: 'حساب عام', icon: BookOpen },
];

const TX_TYPE_CHIPS: { id: TxTypeChip; label: string }[] = [
  { id: 'sale', label: 'فواتير البيع' },
  { id: 'purchase', label: 'فواتير الشراء' },
  { id: 'returns', label: 'المرتجعات' },
  { id: 'vouchers', label: 'السندات' },
  { id: 'items', label: 'حركات الأصناف' },
  { id: 'collections', label: 'تحصيل الديون' },
  { id: 'maintenance', label: 'أوراق الصيانة' },
];

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

function normalizeArabicText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGIT_MAP[ch] || ch)
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function roundDec(n: number): number {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

function addDays(baseIso: string, delta: number): string {
  const dt = new Date(`${baseIso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return todayISO();
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function getLastMonthRange(today: string): { from: string; to: string } {
  const dt = new Date(`${today}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return { from: today, to: today };
  const firstOfThisMonth = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1));
  const lastOfPrevMonth = new Date(firstOfThisMonth.getTime() - 86_400_000);
  const firstOfPrevMonth = new Date(
    Date.UTC(lastOfPrevMonth.getUTCFullYear(), lastOfPrevMonth.getUTCMonth(), 1)
  );
  return {
    from: firstOfPrevMonth.toISOString().slice(0, 10),
    to: lastOfPrevMonth.toISOString().slice(0, 10),
  };
}

function extractRepairDate(r: RepairCard): string {
  if (typeof r.deliveredAt === 'string' && r.deliveredAt.trim()) {
    return r.deliveredAt.trim().slice(0, 10);
  }
  if (typeof r.expectedDeliveryDate === 'string' && r.expectedDeliveryDate.trim()) {
    return r.expectedDeliveryDate.trim().slice(0, 10);
  }
  if (typeof r.createdAt === 'string' && r.createdAt.trim()) {
    return r.createdAt.trim().slice(0, 10);
  }
  if (r.createdAt && typeof r.createdAt === 'object') {
    const rec = r.createdAt as { seconds?: unknown; toDate?: () => Date };
    if (typeof rec.toDate === 'function') {
      try {
        return rec.toDate().toISOString().slice(0, 10);
      } catch {
        // ignore
      }
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      return new Date(rec.seconds * 1000).toISOString().slice(0, 10);
    }
  }
  return todayISO();
}

function escHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isCollectionVoucher(v: Voucher): boolean {
  if (v.voucherType !== 'receipt') return false;
  const hay = normalizeArabicText(`${v.description} ${v.sourceModule || ''} ${v.partyName || ''}`);
  return (
    hay.includes('تحصيل') ||
    hay.includes('سداد') ||
    hay.includes('دفعه') ||
    hay.includes('قسط') ||
    hay.includes('قبض') ||
    Boolean(v.partyId)
  );
}

function isExpenseLine(code: string, name: string): boolean {
  const n = normalizeArabicText(name);
  return code.startsWith('5') || n.includes('مصروف') || n.includes('ايجار') || n.includes('كهرباء') || n.includes('انترنت');
}

function isEmployeeLine(code: string, name: string): boolean {
  const n = normalizeArabicText(name);
  return n.includes('موظف') || n.includes('راتب') || n.includes('رواتب') || n.includes('مرتب') || n.includes('عهده') || n.includes('سلفه') || code.startsWith('5101');
}

function isMaintenanceCostLine(code: string, name: string, desc: string): boolean {
  const n = normalizeArabicText(`${name} ${desc}`);
  return n.includes('صيان') || n.includes('قطع غيار') || n.includes('ورشه') || code.startsWith('520');
}

export function AccountStatementTabView({
  parties,
  accounts,
  invoices,
  vouchers,
  repairs = [],
  products = [],
  settings,
  onUpdateInvoice,
  onUpdateVoucher,
  onUpdateRepair,
  onDeleteInvoice,
  onDeleteVoucher,
  onDeleteRepair,
  onOpenInvoiceInModule,
  onPreviewInvoice,
  onOpenVoucherInModule,
  onOpenRepairInModule,
  initialPartyId,
  initialAccountId,
  readOnly = false,
}: Props) {
  const [scopeMode, setScopeMode] = useState<ScopeMode>('all_accounts');
  const [expenseSubScope, setExpenseSubScope] = useState<ExpenseSubScope>('all');
  const [pickerSearch, setPickerSearch] = useState('');
  const [selectedPartyId, setSelectedPartyId] = useState<string>(initialPartyId || '');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(initialAccountId || '');
  const [selectedTypes, setSelectedTypes] = useState<TxTypeChip[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [productSearch, setProductSearch] = useState('');
  const [itemsViewMode, setItemsViewMode] = useState<'detailed' | 'summary'>('detailed');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [includeItemDetails, setIncludeItemDetails] = useState(true);
  const [showFilters, setShowFilters] = useState(true);
  const [pageSize, setPageSize] = useState<number>(100);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [busyAction, setBusyAction] = useState<'pdf' | 'print_a4' | 'print_thermal' | 'whatsapp' | 'table_pdf' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [pendingDeleteRow, setPendingDeleteRow] = useState<StatementDisplayRow | null>(null);
  const [deletingRow, setDeletingRow] = useState(false);

  // In-place opened record ref — store { kind, id } so saving immediately reflects live data!
  const [openedRef, setOpenedRef] = useState<{ kind: 'invoice' | 'voucher' | 'repair'; id: string } | null>(null);
  const savedScrollYRef = useRef<number>(0);
  const rootContainerRef = useRef<HTMLDivElement | null>(null);
  const savedInnerScrollsRef = useRef<Array<{ el: HTMLElement; top: number }>>([]);

  // 150ms debounce for instant search
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      setCurrentPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (initialPartyId) {
      const target = parties.find((p) => p.id === initialPartyId);
      if (target) {
        setScopeMode(target.partyType === 'supplier' ? 'single_supplier' : 'single_customer');
        setSelectedPartyId(target.id);
      }
    }
  }, [initialPartyId, parties]);

  useEffect(() => {
    if (initialAccountId) {
      const target = accounts.find((a) => a.id === initialAccountId);
      if (target) {
        setScopeMode(isAnyCashboxAccountCode(target.code) ? 'single_cashbox' : 'single_account');
        setSelectedAccountId(target.id);
      }
    }
  }, [initialAccountId, accounts]);

  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';

  // Live balances maps (cached by accounting engine)
  const partyBalancesMap = useMemo(
    () => computeAllPartiesMultiCurrencyMap(parties, invoices, vouchers, settings),
    [parties, invoices, vouchers, settings]
  );

  const accountBalancesMap = useMemo(
    () => computeAllAccountsMultiCurrencyMap(accounts, vouchers, invoices, settings),
    [accounts, vouchers, invoices, settings]
  );

  const normPicker = normalizeArabicText(pickerSearch);

  const customerOptions = useMemo(() => {
    return parties
      .filter((p) => p.partyType === 'customer' || p.partyType === 'both')
      .filter(
        (p) =>
          !normPicker ||
          normalizeArabicText(p.name).includes(normPicker) ||
          normalizeArabicText(p.phone || '').includes(normPicker) ||
          normalizeArabicText(p.accountCode || '').includes(normPicker)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [parties, normPicker]);

  const supplierOptions = useMemo(() => {
    return parties
      .filter((p) => p.partyType === 'supplier' || p.partyType === 'both')
      .filter(
        (p) =>
          !normPicker ||
          normalizeArabicText(p.name).includes(normPicker) ||
          normalizeArabicText(p.phone || '').includes(normPicker) ||
          normalizeArabicText(p.accountCode || '').includes(normPicker)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [parties, normPicker]);

  const cashboxOptions = useMemo(() => {
    return accounts
      .filter((a) => !a.isGroup && isAnyCashboxAccountCode(a.code))
      .filter(
        (a) =>
          !normPicker ||
          normalizeArabicText(a.name).includes(normPicker) ||
          normalizeArabicText(a.code).includes(normPicker)
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts, normPicker]);

  const glAccountOptions = useMemo(() => {
    return accounts
      .filter((a) => !a.isGroup)
      .filter(
        (a) =>
          !normPicker ||
          normalizeArabicText(a.name).includes(normPicker) ||
          normalizeArabicText(a.code).includes(normPicker)
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts, normPicker]);

  const filteredProducts = useMemo(() => {
    const q = normalizeArabicText(productSearch);
    return products
      .filter(
        (p) =>
          !q ||
          normalizeArabicText(p.name).includes(q) ||
          normalizeArabicText(p.sku || '').includes(q)
      )
      .slice(0, 200);
  }, [products, productSearch]);

  const needsSinglePicker =
    scopeMode === 'single_customer' ||
    scopeMode === 'single_supplier' ||
    scopeMode === 'single_cashbox' ||
    scopeMode === 'single_account';

  const singlePickerOptions = useMemo(() => {
    if (scopeMode === 'single_customer') return customerOptions;
    if (scopeMode === 'single_supplier') return supplierOptions;
    if (scopeMode === 'single_cashbox') return cashboxOptions;
    if (scopeMode === 'single_account') return glAccountOptions;
    return [];
  }, [scopeMode, customerOptions, supplierOptions, cashboxOptions, glAccountOptions]);

  useEffect(() => {
    if (scopeMode === 'single_customer' && customerOptions.length > 0 && !customerOptions.some((p) => p.id === selectedPartyId)) {
      setSelectedPartyId(customerOptions[0].id);
    } else if (scopeMode === 'single_supplier' && supplierOptions.length > 0 && !supplierOptions.some((p) => p.id === selectedPartyId)) {
      setSelectedPartyId(supplierOptions[0].id);
    } else if (scopeMode === 'single_cashbox' && cashboxOptions.length > 0 && !cashboxOptions.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(cashboxOptions[0].id);
    } else if (scopeMode === 'single_account' && glAccountOptions.length > 0 && !glAccountOptions.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(glAccountOptions[0].id);
    }
  }, [scopeMode, customerOptions, supplierOptions, cashboxOptions, glAccountOptions, selectedPartyId, selectedAccountId]);

  const activeParty = useMemo(
    () =>
      scopeMode === 'single_customer' || scopeMode === 'single_supplier'
        ? parties.find((p) => p.id === selectedPartyId) || null
        : null,
    [scopeMode, parties, selectedPartyId]
  );

  const activeAccount = useMemo(
    () =>
      scopeMode === 'single_cashbox' || scopeMode === 'single_account'
        ? accounts.find((a) => a.id === selectedAccountId) || null
        : null,
    [scopeMode, accounts, selectedAccountId]
  );

  const formatBalancePreview = (entity: Party | Account): string => {
    if ('partyType' in entity) {
      const m = partyBalancesMap.get(entity.id);
      if (!m) return '';
      const active = m.currencySummaries.filter((s) => Math.abs(s.closingBalance || 0) > 0.009);
      if (active.length === 0) return '0';
      return active.map((s) => formatMoney(s.closingBalance || 0, s.currency)).join(' | ');
    }
    const m = accountBalancesMap.get(entity.id);
    if (!m) return '';
    const active = ALL_CURRENCIES.filter((c) => Math.abs(m[c]?.closingBalance || 0) > 0.009);
    if (active.length === 0) return '0';
    return active.map((c) => formatMoney(m[c]?.closingBalance || 0, c)).join(' | ');
  };

  const applyDatePreset = (preset: DatePreset) => {
    setDatePreset(preset);
    setCurrentPage(1);
    const today = todayISO();
    if (preset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (preset === 'week') {
      setFromDate(addDays(today, -6));
      setToDate(today);
    } else if (preset === 'month') {
      setFromDate(`${today.slice(0, 8)}01`);
      setToDate(today);
    } else if (preset === 'last_month') {
      const range = getLastMonthRange(today);
      setFromDate(range.from);
      setToDate(range.to);
    } else if (preset === 'all') {
      setFromDate('');
      setToDate('');
    }
  };

  const toggleTxTypeChip = (chip: TxTypeChip) => {
    setCurrentPage(1);
    setSelectedTypes((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip]
    );
  };

  const resetAllFilters = () => {
    setDatePreset('all');
    setFromDate('');
    setToDate('');
    setCurrencyFilter('ALL');
    setPaymentFilter('ALL');
    setSelectedTypes([]);
    setSelectedProductId('');
    setProductSearch('');
    setSearchInput('');
    setDebouncedSearch('');
    setExpenseSubScope('all');
    setSortOrder('desc');
    setIncludeItemDetails(true);
    setCurrentPage(1);
    setFeedback(null);
  };

  // Single-entity exact statement from the core AMH multi-currency engine
  const singleEntityStatement = useMemo(() => {
    if (activeParty) {
      return computePartyMultiCurrencyStatement(activeParty, invoices, vouchers, settings, {
        fromDate,
        toDate,
        currencyFilter,
        includeInvoiceDetails: includeItemDetails,
        includeVoucherDetails: true,
        allParties: parties,
      });
    }
    if (activeAccount) {
      return computeAccountMultiCurrencyStatement(activeAccount, vouchers, invoices, settings, {
        fromDate,
        toDate,
        currencyFilter,
        includeInvoiceDetails: includeItemDetails,
        includeVoucherDetails: true,
      });
    }
    return null;
  }, [
    activeParty,
    activeAccount,
    invoices,
    vouchers,
    parties,
    settings,
    fromDate,
    toDate,
    currencyFilter,
    includeItemDetails,
  ]);

  // Lifetime unfiltered entity summaries so filtered views always show actual account balance separately
  const lifetimeEntitySummaries = useMemo(() => {
    if (!fromDate && !toDate) {
      return singleEntityStatement?.currencySummaries || null;
    }
    if (activeParty) {
      return computePartyMultiCurrencyStatement(activeParty, invoices, vouchers, settings, {
        currencyFilter: 'ALL',
        includeInvoiceDetails: false,
        includeVoucherDetails: false,
        allParties: parties,
      }).currencySummaries;
    }
    if (activeAccount) {
      return computeAccountMultiCurrencyStatement(activeAccount, vouchers, invoices, settings, {
        currencyFilter: 'ALL',
        includeInvoiceDetails: false,
        includeVoucherDetails: false,
      }).currencySummaries;
    }
    return null;
  }, [
    fromDate,
    toDate,
    singleEntityStatement,
    activeParty,
    activeAccount,
    invoices,
    vouchers,
    parties,
    settings,
  ]);

  const isDebitNormal = useMemo(() => {
    if (activeParty) return activeParty.partyType !== 'supplier';
    if (activeAccount) return activeAccount.type === 'asset' || activeAccount.type === 'expense';
    if (scopeMode === 'all_suppliers') return false;
    return true;
  }, [activeParty, activeAccount, scopeMode]);

  const activeScopedParties = useMemo(
    () => parties.filter((p) => p && (p as { isDeleted?: boolean }).isDeleted !== true),
    [parties]
  );

  const partyById = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of activeScopedParties) map.set(p.id, p);
    return map;
  }, [activeScopedParties]);

  const partyByNormName = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of activeScopedParties) {
      const k = normalizeArabicText(p.name);
      if (k && !map.has(k)) map.set(k, p);
    }
    return map;
  }, [activeScopedParties]);

  const scopedGroupOpeningByCur = useMemo(() => {
    const out: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    if (scopeMode !== 'all_customers' && scopeMode !== 'all_suppliers') return out;
    const targetParties = activeScopedParties.filter((p) =>
      scopeMode === 'all_customers'
        ? p.partyType !== 'supplier'
        : p.partyType === 'supplier' || p.partyType === 'both'
    );
    const signFactor = scopeMode === 'all_suppliers' ? -1 : 1;
    for (const p of targetParties) {
      const stmt =
        fromDate || toDate
          ? computePartyMultiCurrencyStatement(p, invoices, vouchers, settings, {
              fromDate,
              toDate,
              currencyFilter: 'ALL',
              includeInvoiceDetails: false,
              includeVoucherDetails: false,
              allParties: activeScopedParties,
            })
          : partyBalancesMap.get(p.id);
      if (!stmt) continue;
      for (const s of stmt.currencySummaries || []) {
        if (s.currency in out) {
          out[s.currency] = roundDec(out[s.currency] + (Number(s.openingBalance) || 0) * signFactor);
        }
      }
    }
    return out;
  }, [
    scopeMode,
    activeScopedParties,
    fromDate,
    toDate,
    invoices,
    vouchers,
    settings,
    partyBalancesMap,
  ]);

  // Build unified normalized rows for the active scope
  const rawScopedRows = useMemo<StatementDisplayRow[]>(() => {
    const convertCoreRow = (
      row: MultiCurrencyStatementRow,
      idx: number,
      partyNameOverride?: string
    ): StatementDisplayRow => {
      const txTypes: TxTypeChip[] = [];
      let paymentKind: 'cash' | 'credit' | 'other' = 'other';
      let accountLabel = partyNameOverride || activeParty?.name || activeAccount?.name || '—';
      let notes = '';
      let productIds: string[] = [];
      let itemDetailsText = '';

      if (row.linkedInvoice) {
        const inv = row.linkedInvoice;
        if (inv.invoiceType === 'sale') txTypes.push('sale');
        else if (inv.invoiceType === 'purchase') txTypes.push('purchase');
        else txTypes.push('returns');
        if ((inv.items || []).length > 0) txTypes.push('items');
        paymentKind = inv.paymentMethod === 'credit' ? 'credit' : 'cash';
        accountLabel = inv.partyName || accountLabel;
        notes = inv.notes || '';
        productIds = (inv.items || []).map((it) => it.productId || '').filter(Boolean);
        itemDetailsText = (inv.items || [])
          .map((it) => `${it.name} ×${it.qty}${it.imei ? ` [${it.imei}]` : ''}`)
          .join(' ، ');
      } else if (row.linkedVoucher) {
        const v = row.linkedVoucher;
        txTypes.push('vouchers');
        if (isCollectionVoucher(v)) txTypes.push('collections');
        const dn = normalizeArabicText(`${v.description} ${v.sourceModule || ''}`);
        if (dn.includes('صيان') || v.sourceModule === 'repair') txTypes.push('maintenance');
        paymentKind = 'cash';
        const cbLabel = CASHBOX_LABELS[v.cashbox] || v.cashbox || '';
        accountLabel = [partyNameOverride || v.partyName, cbLabel].filter(Boolean).join(' · ') || accountLabel;
        notes = v.description || '';
      } else {
        const dn = normalizeArabicText(`${row.docTypeLabel} ${row.description}`);
        if (dn.includes('صيان')) txTypes.push('maintenance');
        if (dn.includes('تحصيل') || dn.includes('سداد') || dn.includes('قسط')) txTypes.push('collections');
      }

      const subText = (row.subItems || []).map((s) => `${s.label} ${s.detail} ${s.amountText || ''}`).join(' ');
      return {
        key: `${partyNameOverride ? `${partyNameOverride}-` : ''}${row.id || `core-${row.docNo}`}-${idx}`,
        date: row.date,
        docNo: row.docNo,
        docTypeLabel: row.docTypeLabel,
        txTypes,
        paymentKind,
        accountLabel,
        description: row.description,
        itemDetailsText,
        notes,
        debit: roundDec(row.debit || 0),
        credit: roundDec(row.credit || 0),
        runningBalance: roundDec(row.runningBalance || 0),
        currency: row.currency || baseCur,
        subItems: row.subItems,
        linkedInvoice: row.linkedInvoice,
        linkedVoucher: row.linkedVoucher,
        productIds,
        searchBlob: normalizeArabicText(
          `${row.date} ${row.docNo} ${row.docTypeLabel} ${accountLabel} ${row.description} ${itemDetailsText} ${notes} ${row.debit} ${row.credit} ${row.currency} ${subText}`
        ),
      };
    };

    // Single entity mode: use exact statement engine + attach matching repair cards if applicable
    if (singleEntityStatement) {
      const list = singleEntityStatement.rows.map((r, i) => convertCoreRow(r, i));
      if (activeParty) {
        const existingTicketNos = new Set(list.map((r) => r.docNo));
        for (const rep of repairs) {
          if (!rep || (rep as { isDeleted?: boolean }).isDeleted === true) continue;
          const sameCustomer =
            (rep.customerId && rep.customerId === activeParty.id) ||
            normalizeArabicText(rep.customerName) === normalizeArabicText(activeParty.name);
          if (!sameCustomer || existingTicketNos.has(rep.ticketNo)) continue;
          const rDate = extractRepairDate(rep);
          if (fromDate && rDate < fromDate) continue;
          if (toDate && rDate > toDate) continue;
          const rCur = rep.currency || baseCur;
          if (currencyFilter !== 'ALL' && rCur !== currencyFilter) continue;
          const total = roundDec(rep.totalCost || 0);
          const itemText = `${rep.deviceModel} — ${rep.reportedFault} (ورقة صيانة غير مرحّلة · ${formatMoney(total, rCur)})`;
          list.push({
            key: `rep-${rep.id}`,
            date: rDate,
            docNo: rep.ticketNo,
            docTypeLabel: `ورقة صيانة — غير مرحّلة (${REPAIR_STATUS_LABELS[rep.status]})`,
            txTypes: ['maintenance'],
            paymentKind: (rep.remainingAmount || 0) > 0.01 ? 'credit' : 'cash',
            accountLabel: rep.customerName,
            description: itemText,
            itemDetailsText: (rep.partsUsed || []).map((p) => `${p.name} ×${p.qty}`).join(' ، '),
            notes: rep.notes || rep.technicalDiagnosis || '',
            debit: 0,
            credit: 0,
            runningBalance: 0,
            currency: rCur,
            linkedRepair: rep,
            productIds: [],
            searchBlob: normalizeArabicText(
              `${rDate} ${rep.ticketNo} ${rep.customerName} ${rep.deviceModel} ${rep.imei || ''} ${rep.reportedFault} ${rep.notes || ''} ${total}`
            ),
          });
        }
      }
      return list;
    }

    // Group customer / supplier scopes: delegate each party to the exact core multi-currency statement engine
    // so totals, voucher-line splits, FX conversions, and paidAmount deductions match Debts 1:1.
    if (scopeMode === 'all_customers' || scopeMode === 'all_suppliers') {
      const targetParties = activeScopedParties.filter((p) =>
        scopeMode === 'all_customers'
          ? p.partyType !== 'supplier'
          : p.partyType === 'supplier' || p.partyType === 'both'
      );
      const list: StatementDisplayRow[] = [];
      let rowCounter = 0;
      for (const p of targetParties) {
        const stmt = computePartyMultiCurrencyStatement(p, invoices, vouchers, settings, {
          fromDate,
          toDate,
          currencyFilter,
          includeInvoiceDetails: includeItemDetails,
          includeVoucherDetails: true,
          allParties: activeScopedParties,
        });
        for (const r of stmt.rows) {
          list.push(convertCoreRow(r, rowCounter++, p.name));
        }
      }
      if (scopeMode === 'all_customers') {
        const existingTicketNos = new Set(list.map((r) => r.docNo));
        for (const rep of repairs) {
          if (!rep || (rep as { isDeleted?: boolean }).isDeleted === true) continue;
          if (existingTicketNos.has(rep.ticketNo)) continue;
          const rDate = extractRepairDate(rep);
          if (fromDate && rDate < fromDate) continue;
          if (toDate && rDate > toDate) continue;
          const rCur = rep.currency || baseCur;
          if (currencyFilter !== 'ALL' && rCur !== currencyFilter) continue;
          const total = roundDec(rep.totalCost || 0);
          const partsText = (rep.partsUsed || []).map((p) => `${p.name} ×${p.qty}`).join(' ، ');
          list.push({
            key: `rep-${rep.id}`,
            date: rDate,
            docNo: rep.ticketNo,
            docTypeLabel: `ورقة صيانة — غير مرحّلة (${REPAIR_STATUS_LABELS[rep.status]})`,
            txTypes: ['maintenance'],
            paymentKind: (rep.remainingAmount || 0) > 0.01 ? 'credit' : 'cash',
            accountLabel: rep.customerName,
            description: `${rep.deviceModel} — ${rep.reportedFault}${
              total > 0 ? ` (${formatMoney(total, rCur)})` : ''
            }`,
            itemDetailsText: partsText,
            notes: rep.notes || rep.technicalDiagnosis || '',
            debit: 0,
            credit: 0,
            runningBalance: 0,
            currency: rCur,
            linkedRepair: rep,
            productIds: [],
            searchBlob: normalizeArabicText(
              `${rDate} ${rep.ticketNo} ${rep.customerName} ${rep.customerPhone || ''} ${rep.deviceModel} ${rep.imei || ''} ${rep.reportedFault} ${partsText} ${rep.notes || ''} ${total} ${rCur}`
            ),
          });
        }
      }
      list.sort((a, b) => {
        const dc = a.date.localeCompare(b.date);
        if (dc !== 0) return dc;
        return a.docNo.localeCompare(b.docNo);
      });
      const runningByCur: Record<string, number> = {
        YER: scopedGroupOpeningByCur.YER || 0,
        SAR: scopedGroupOpeningByCur.SAR || 0,
        USD: scopedGroupOpeningByCur.USD || 0,
      };
      for (const row of list) {
        const prev = runningByCur[row.currency] || 0;
        const next = isDebitNormal ? prev + row.debit - row.credit : prev + row.credit - row.debit;
        runningByCur[row.currency] = roundDec(next);
        row.runningBalance = runningByCur[row.currency];
      }
      return list;
    }

    // Multi / Global scopes
    const list: StatementDisplayRow[] = [];

    const includeInvoices =
      scopeMode === 'all_accounts' ||
      scopeMode === 'all_cashboxes';

    if (includeInvoices) {
      for (const inv of invoices) {
        if (!inv || inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) continue;
        if (scopeMode === 'all_cashboxes' && inv.paymentMethod === 'credit' && !(inv.paidAmount > 0)) continue;

        const d = (inv.date || '').slice(0, 10);
        if (fromDate && d < fromDate) continue;
        if (toDate && d > toDate) continue;
        const cur = inv.currency || baseCur;
        if (currencyFilter !== 'ALL' && cur !== currencyFilter) continue;

        const amount = roundDec(scopeMode === 'all_cashboxes' && inv.paymentMethod === 'credit' ? inv.paidAmount || 0 : inv.total || 0);
        const isReturn = inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return';
        const txTypes: TxTypeChip[] = [];
        if (inv.invoiceType === 'sale') txTypes.push('sale');
        else if (inv.invoiceType === 'purchase') txTypes.push('purchase');
        else txTypes.push('returns');
        if ((inv.items || []).length > 0) txTypes.push('items');

        let debit = 0;
        let credit = 0;
        if (scopeMode === 'all_cashboxes') {
          if (inv.invoiceType === 'sale' || inv.invoiceType === 'purchase_return') debit = amount;
          else credit = amount;
        } else {
          if (inv.invoiceType === 'sale' || inv.invoiceType === 'purchase_return') debit = amount;
          else credit = amount;
        }

        const cbLabel = inv.cashbox ? CASHBOX_LABELS[inv.cashbox] || inv.cashbox : '';
        const accountLabel =
          scopeMode === 'all_cashboxes'
            ? [cbLabel || 'الصندوق الرئيسي', inv.partyName].filter(Boolean).join(' · ')
            : inv.partyName || cbLabel || '—';

        const itemDetailsText = includeItemDetails
          ? (inv.items || [])
              .map((it) => `${it.name} ×${it.qty}${it.imei ? ` [${it.imei}]` : ''}`)
              .join(' ، ')
          : '';

        list.push({
          key: `inv-${inv.id}`,
          date: d,
          docNo: inv.invoiceNo,
          docTypeLabel: `${INVOICE_TYPE_LABELS[inv.invoiceType]}${inv.paymentMethod === 'credit' ? ' (آجل)' : ' (نقداً)'}`,
          txTypes,
          paymentKind: inv.paymentMethod === 'credit' ? 'credit' : 'cash',
          accountLabel,
          description: `${INVOICE_TYPE_LABELS[inv.invoiceType]} — ${inv.partyName}`,
          itemDetailsText,
          notes: inv.notes || '',
          debit,
          credit,
          runningBalance: 0,
          currency: cur,
          linkedInvoice: inv,
          productIds: (inv.items || []).map((it) => it.productId || '').filter(Boolean),
          subItems: includeItemDetails
            ? (inv.items || []).map((it) => ({
                label: 'صنف',
                detail: `${it.name} — الكمية: ${it.qty} × ${formatMoney(it.unitPrice, cur)}${it.imei ? ` (IMEI: ${it.imei})` : ''}`,
                amountText: formatMoney(it.total, cur),
              }))
            : undefined,
          searchBlob: normalizeArabicText(
            `${d} ${inv.invoiceNo} ${INVOICE_TYPE_LABELS[inv.invoiceType]} ${inv.partyName} ${inv.partyPhone || ''} ${itemDetailsText} ${inv.notes || ''} ${amount} ${cur} ${isReturn ? 'مرتجع' : ''}`
          ),
        });

        // Mirror computePartyMultiCurrencyStatement: deduct paidAmount on non-cashbox ledgers
        const paidNative = roundDec(inv.paidAmount || 0);
        if (scopeMode !== 'all_cashboxes' && paidNative > 0) {
          const skipReturnCash =
            (inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return') &&
            isCreditReturnInvoice(inv);
          if (!skipReturnCash) {
            let paidDebit = 0;
            let paidCredit = 0;
            let paidDocNo = `${inv.invoiceNo}-سداد`;
            let paidTypeLabel = 'دفعة فاتورة';
            let paidDesc = `دفعة مسددة على فاتورة رقم ${inv.invoiceNo}`;
            if (inv.invoiceType === 'sale') {
              paidCredit = paidNative;
              paidDesc = `دفعة مسددة على فاتورة مبيعات رقم ${inv.invoiceNo}`;
            } else if (inv.invoiceType === 'sale_return') {
              paidDebit = paidNative;
              paidDocNo = `${inv.invoiceNo}-رد`;
              paidTypeLabel = 'رد نقدي لمرتجع مبيعات';
              paidDesc = `مبلغ مسترد للعميل عن المرتجع رقم ${inv.invoiceNo}`;
            } else if (inv.invoiceType === 'purchase') {
              paidDebit = paidNative;
              paidTypeLabel = 'سداد فاتورة مشتريات';
              paidDesc = `دفعة مسددة للمورد على فاتورة مشتريات رقم ${inv.invoiceNo}`;
            } else if (inv.invoiceType === 'purchase_return') {
              paidCredit = paidNative;
              paidDocNo = `${inv.invoiceNo}-استرداد`;
              paidTypeLabel = 'استرداد مرتجع مشتريات';
              paidDesc = `استرداد نقدي من المورد عن المرتجع رقم ${inv.invoiceNo}`;
            }
            list.push({
              key: `inv-${inv.id}-paid`,
              date: d,
              docNo: paidDocNo,
              docTypeLabel: paidTypeLabel,
              txTypes: inv.invoiceType === 'sale' ? ['sale', 'collections'] : [...txTypes],
              paymentKind: 'cash',
              accountLabel,
              description: `${paidDesc} — ${inv.partyName}`,
              itemDetailsText: '',
              notes: inv.notes || '',
              debit: paidDebit,
              credit: paidCredit,
              runningBalance: 0,
              currency: cur,
              linkedInvoice: inv,
              productIds: [],
              searchBlob: normalizeArabicText(
                `${d} ${paidDocNo} ${paidTypeLabel} ${inv.partyName} ${paidDesc} ${paidNative} ${cur}`
              ),
            });
          }
        }
      }
    }

    // Vouchers
    for (const v of vouchers) {
      if (!v || v.status === 'reversed' || (v as { isDeleted?: boolean }).isDeleted === true) continue;
      // Avoid duplicating auto-generated invoice vouchers in global account statement
      if (scopeMode === 'all_accounts' && v.sourceModule === 'invoice') {
        continue;
      }

      const d = (v.date || '').slice(0, 10);
      if (fromDate && d < fromDate) continue;
      if (toDate && d > toDate) continue;
      const cur = v.currency || baseCur;
      if (currencyFilter !== 'ALL' && cur !== currencyFilter) continue;

      const hasExpense = (v.lines || []).some((l) => isExpenseLine(l.accountCode, l.accountName));
      const hasEmployee = (v.lines || []).some((l) => isEmployeeLine(l.accountCode, l.accountName));
      const hasMaint = (v.lines || []).some((l) => isMaintenanceCostLine(l.accountCode, l.accountName, v.description || ''));

      if (scopeMode === 'expenses_maintenance') {
        if (expenseSubScope === 'all' && !hasExpense && !hasEmployee && !hasMaint) continue;
        if (expenseSubScope === 'maintenance_costs' && !hasMaint) continue;
        if (expenseSubScope === 'expenses' && !hasExpense) continue;
        if (expenseSubScope === 'employees' && !hasEmployee) continue;
      }

      const nativeAmt = roundDec(v.nativeAmount ?? v.totalAmount ?? 0);
      const txTypes: TxTypeChip[] = ['vouchers'];
      if (isCollectionVoucher(v)) txTypes.push('collections');
      if (hasMaint || v.sourceModule === 'repair') txTypes.push('maintenance');

      let debit = 0;
      let credit = 0;
      if (scopeMode === 'all_cashboxes') {
        if (v.voucherType === 'receipt') debit = nativeAmt;
        else if (v.voucherType === 'payment') credit = nativeAmt;
        else continue;
      } else if (v.voucherType === 'receipt') {
        credit = nativeAmt;
      } else {
        debit = nativeAmt;
      }

      const cbLabel = CASHBOX_LABELS[v.cashbox] || v.cashbox || '';
      const accountLabel = [v.partyName, cbLabel].filter(Boolean).join(' · ') || 'قيد عام';

      list.push({
        key: `vch-${v.id}`,
        date: d,
        docNo: v.voucherNo,
        docTypeLabel: VOUCHER_TYPE_LABELS[v.voucherType] || v.voucherType,
        txTypes,
        paymentKind: 'cash',
        accountLabel,
        description: v.description || VOUCHER_TYPE_LABELS[v.voucherType],
        itemDetailsText: (v.lines || [])
          .map((l) => `${l.accountName} (${l.debit > 0 ? `مدين ${l.debit}` : `دائن ${l.credit}`})`)
          .join(' ، '),
        notes: v.description || '',
        debit,
        credit,
        runningBalance: 0,
        currency: cur,
        linkedVoucher: v,
        productIds: [],
        searchBlob: normalizeArabicText(
          `${d} ${v.voucherNo} ${VOUCHER_TYPE_LABELS[v.voucherType]} ${accountLabel} ${v.description || ''} ${nativeAmt} ${cur}`
        ),
      });
    }

    // Repair / Maintenance sheets
    // Unposted repair cards in customer/all scopes are displayed as reference-only (debit: 0)
    // so they never inflate debt balances ahead of Debt Collections / computePartyMultiCurrencyStatement.
    if (
      scopeMode === 'all_accounts' ||
      scopeMode === 'expenses_maintenance'
    ) {
      const existingDocNos = new Set(list.map((r) => r.docNo));
      for (const rep of repairs) {
        if (!rep || (rep as { isDeleted?: boolean }).isDeleted === true) continue;
        if (scopeMode === 'expenses_maintenance' && expenseSubScope === 'employees') continue;
        if (scopeMode !== 'expenses_maintenance' && existingDocNos.has(rep.ticketNo)) continue;
        const rDate = extractRepairDate(rep);
        if (fromDate && rDate < fromDate) continue;
        if (toDate && rDate > toDate) continue;
        const rCur = rep.currency || baseCur;
        if (currencyFilter !== 'ALL' && rCur !== currencyFilter) continue;

        const total = roundDec(rep.totalCost || 0);
        const partsText = (rep.partsUsed || []).map((p) => `${p.name} ×${p.qty}`).join(' ، ');
        const postRepairDebit = scopeMode === 'expenses_maintenance' ? total : 0;
        list.push({
          key: `rep-${rep.id}`,
          date: rDate,
          docNo: rep.ticketNo,
          docTypeLabel:
            scopeMode === 'expenses_maintenance'
              ? `ورقة صيانة (${REPAIR_STATUS_LABELS[rep.status]})`
              : `ورقة صيانة — غير مرحّلة (${REPAIR_STATUS_LABELS[rep.status]})`,
          txTypes: ['maintenance'],
          paymentKind: (rep.remainingAmount || 0) > 0.01 ? 'credit' : 'cash',
          accountLabel: rep.customerName,
          description: `${rep.deviceModel} — ${rep.reportedFault}${
            scopeMode !== 'expenses_maintenance' && total > 0 ? ` (${formatMoney(total, rCur)})` : ''
          }`,
          itemDetailsText: partsText,
          notes: rep.notes || rep.technicalDiagnosis || '',
          debit: postRepairDebit,
          credit: 0,
          runningBalance: 0,
          currency: rCur,
          linkedRepair: rep,
          productIds: [],
          searchBlob: normalizeArabicText(
            `${rDate} ${rep.ticketNo} ${rep.customerName} ${rep.customerPhone || ''} ${rep.deviceModel} ${rep.imei || ''} ${rep.reportedFault} ${partsText} ${rep.notes || ''} ${total} ${rCur}`
          ),
        });
      }
    }

    // Chronological sort (ascending first to compute accurate running balance per currency)
    list.sort((a, b) => {
      const dc = a.date.localeCompare(b.date);
      if (dc !== 0) return dc;
      return a.docNo.localeCompare(b.docNo);
    });

    const runningByCur: Record<string, number> = {};
    for (const row of list) {
      const prev = runningByCur[row.currency] || 0;
      const next = isDebitNormal ? prev + row.debit - row.credit : prev + row.credit - row.debit;
      runningByCur[row.currency] = roundDec(next);
      row.runningBalance = runningByCur[row.currency];
    }

    return list;
  }, [
    singleEntityStatement,
    activeParty,
    activeAccount,
    scopeMode,
    expenseSubScope,
    invoices,
    vouchers,
    repairs,
    parties,
    partyById,
    partyByNormName,
    scopedGroupOpeningByCur,
    fromDate,
    toDate,
    currencyFilter,
    includeItemDetails,
    baseCur,
    isDebitNormal,
  ]);

  // Apply transaction type chips, specific product filter, payment filter, debounced Arabic search
  const filteredRows = useMemo(() => {
    const qNorm = normalizeArabicText(debouncedSearch);
    const list = rawScopedRows.filter((row) => {
      if (selectedTypes.length > 0) {
        if (!selectedTypes.some((t) => row.txTypes.includes(t))) return false;
      }
      if (selectedProductId) {
        const matchesId = row.productIds.includes(selectedProductId);
        const prod = products.find((p) => p.id === selectedProductId);
        const matchesName = prod
          ? row.searchBlob.includes(normalizeArabicText(prod.name))
          : false;
        if (!matchesId && !matchesName) return false;
      }
      if (paymentFilter === 'cash' && row.paymentKind !== 'cash') return false;
      if (paymentFilter === 'credit' && row.paymentKind !== 'credit') return false;
      if (qNorm && !row.searchBlob.includes(qNorm)) return false;
      return true;
    });

    return sortOrder === 'desc' ? [...list].reverse() : list;
  }, [rawScopedRows, selectedTypes, selectedProductId, products, paymentFilter, debouncedSearch, sortOrder]);

  // Per-product Sold / Returned / Net summary (isolated by currency, deduplicated by invoice ID)
  const itemMovementsSummary = useMemo(() => {
    const seenInvIds = new Set<string>();
    const map = new Map<
      string,
      {
        key: string;
        productId: string;
        productName: string;
        currency: CurrencyCode;
        soldQty: number;
        soldValue: number;
        returnedQty: number;
        returnedValue: number;
        netQty: number;
        netValue: number;
        invoiceCount: number;
        kind: 'sale' | 'purchase' | 'mixed';
      }
    >();
    const prodFilterNorm = selectedProductId
      ? normalizeArabicText(products.find((p) => p.id === selectedProductId)?.name || '')
      : '';
    const searchNorm = normalizeArabicText(productSearch);

    for (const row of filteredRows) {
      const inv = row.linkedInvoice;
      if (!inv || inv.status === 'cancelled' || !Array.isArray(inv.items)) continue;
      if (seenInvIds.has(inv.id)) continue;
      seenInvIds.add(inv.id);

      const isSaleSide = inv.invoiceType === 'sale' || inv.invoiceType === 'sale_return';
      const isReturn = inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return';
      const cur: CurrencyCode = inv.currency || row.currency || baseCur;

      for (const it of inv.items) {
        if (!it || !it.name) continue;
        if (selectedProductId) {
          const idMatch = it.productId && it.productId === selectedProductId;
          const nmMatch = prodFilterNorm && normalizeArabicText(it.name).includes(prodFilterNorm);
          if (!idMatch && !nmMatch) continue;
        }
        if (searchNorm && !normalizeArabicText(it.name).includes(searchNorm)) {
          continue;
        }
        const nameKey = normalizeArabicText(it.name) || it.productId || it.name;
        const mapKey = `${nameKey}::${cur}`;
        const qty = Number(it.qty) || 0;
        const val = Number(it.total) || Number(((Number(it.qty) || 0) * (Number(it.unitPrice) || 0)).toFixed(2));
        const existing = map.get(mapKey);
        if (!existing) {
          map.set(mapKey, {
            key: mapKey,
            productId: it.productId || '',
            productName: it.name,
            currency: cur,
            soldQty: isReturn ? 0 : qty,
            soldValue: isReturn ? 0 : val,
            returnedQty: isReturn ? qty : 0,
            returnedValue: isReturn ? val : 0,
            netQty: isReturn ? -qty : qty,
            netValue: isReturn ? -val : val,
            invoiceCount: 1,
            kind: isSaleSide ? 'sale' : 'purchase',
          });
        } else {
          if (isReturn) {
            existing.returnedQty = roundDec(existing.returnedQty + qty);
            existing.returnedValue = roundDec(existing.returnedValue + val);
          } else {
            existing.soldQty = roundDec(existing.soldQty + qty);
            existing.soldValue = roundDec(existing.soldValue + val);
          }
          existing.netQty = roundDec(existing.soldQty - existing.returnedQty);
          existing.netValue = roundDec(existing.soldValue - existing.returnedValue);
          existing.invoiceCount += 1;
          if (existing.kind !== (isSaleSide ? 'sale' : 'purchase')) {
            existing.kind = 'mixed';
          }
        }
      }
    }

    const rows = Array.from(map.values()).sort((a, b) => {
      if (a.currency !== b.currency) return a.currency.localeCompare(b.currency);
      return b.netValue - a.netValue;
    });

    const totalsByCurrency = new Map<
      CurrencyCode,
      { soldQty: number; soldValue: number; returnedQty: number; returnedValue: number; netQty: number; netValue: number }
    >();
    for (const r of rows) {
      const t = totalsByCurrency.get(r.currency) || {
        soldQty: 0,
        soldValue: 0,
        returnedQty: 0,
        returnedValue: 0,
        netQty: 0,
        netValue: 0,
      };
      t.soldQty = roundDec(t.soldQty + r.soldQty);
      t.soldValue = roundDec(t.soldValue + r.soldValue);
      t.returnedQty = roundDec(t.returnedQty + r.returnedQty);
      t.returnedValue = roundDec(t.returnedValue + r.returnedValue);
      t.netQty = roundDec(t.netQty + r.netQty);
      t.netValue = roundDec(t.netValue + r.netValue);
      totalsByCurrency.set(r.currency, t);
    }

    const allPurchase = rows.length > 0 && rows.every((r) => r.kind === 'purchase');
    return { rows, totalsByCurrency: Array.from(totalsByCurrency.entries()), allPurchase };
  }, [filteredRows, selectedProductId, productSearch, products, baseCur]);

  // Live decimal-accurate summary cards per currency matching active filters
  const summaryCards = useMemo<CurrencyCardSummary[]>(() => {
    const hasDateFilter = Boolean(fromDate || toDate);
    const hasSecondaryFilter =
      selectedTypes.length > 0 ||
      Boolean(selectedProductId) ||
      paymentFilter !== 'ALL' ||
      Boolean(debouncedSearch.trim());

    const lifetimeMap = new Map<CurrencyCode, number>();
    for (const s of lifetimeEntitySummaries || singleEntityStatement?.currencySummaries || []) {
      lifetimeMap.set(s.currency, roundDec(s.closingBalance));
    }

    if (singleEntityStatement && !hasSecondaryFilter) {
      return (singleEntityStatement.currencySummaries || [])
        .filter((s) =>
          currencyFilter === 'ALL'
            ? Math.abs(s.openingBalance) > 0.009 ||
              Math.abs(s.totalDebit) > 0.009 ||
              Math.abs(s.totalCredit) > 0.009 ||
              Math.abs(s.closingBalance) > 0.009 ||
              s.movementsCount > 0
            : s.currency === currencyFilter
        )
        .map((s) => {
          const lifetimeClosing = lifetimeMap.get(s.currency);
          return {
            currency: s.currency,
            openingBalance: roundDec(s.openingBalance),
            totalDebit: roundDec(s.totalDebit),
            totalCredit: roundDec(s.totalCredit),
            closingBalance: roundDec(s.closingBalance),
            count: s.movementsCount,
            isPeriodFiltered: hasDateFilter,
            actualAccountBalance:
              hasDateFilter && typeof lifetimeClosing === 'number'
                ? lifetimeClosing
                : undefined,
          };
        });
    }

    const map = new Map<CurrencyCode, CurrencyCardSummary>();
    for (const r of filteredRows) {
      const cur = r.currency || baseCur;
      const existing =
        map.get(cur) || {
          currency: cur,
          openingBalance: 0,
          totalDebit: 0,
          totalCredit: 0,
          closingBalance: 0,
          count: 0,
        };
      existing.totalDebit = roundDec(existing.totalDebit + r.debit);
      existing.totalCredit = roundDec(existing.totalCredit + r.credit);
      existing.count += 1;
      map.set(cur, existing);
    }

    // Include exact multi-currency opening balances when viewing all customers or all suppliers
    // without secondary item/payment/search filters so closingBalance matches Debt Collections 1:1.
    if (
      !singleEntityStatement &&
      !hasSecondaryFilter &&
      (scopeMode === 'all_customers' || scopeMode === 'all_suppliers')
    ) {
      for (const cur of ALL_CURRENCIES) {
        if (currencyFilter !== 'ALL' && cur !== currencyFilter) continue;
        const openVal = roundDec(scopedGroupOpeningByCur[cur] || 0);
        if (Math.abs(openVal) > 0.009 || map.has(cur)) {
          const existing =
            map.get(cur) || {
              currency: cur,
              openingBalance: 0,
              totalDebit: 0,
              totalCredit: 0,
              closingBalance: 0,
              count: 0,
            };
          existing.openingBalance = openVal;
          map.set(cur, existing);
        }
      }
    }

    // Carry forward exact actual lifetime account closing balance when filters narrow rows
    if (singleEntityStatement && (hasSecondaryFilter || hasDateFilter)) {
      for (const s of lifetimeEntitySummaries || singleEntityStatement.currencySummaries || []) {
        const entry = map.get(s.currency);
        if (entry) {
          entry.isFilteredNet = Boolean(hasSecondaryFilter);
          entry.isPeriodFiltered = hasDateFilter;
          entry.actualAccountBalance = roundDec(s.closingBalance);
        }
      }
    }

    return ALL_CURRENCIES.filter((c) => map.has(c)).map((c) => {
      const entry = map.get(c)!;
      entry.isFilteredNet = Boolean(hasSecondaryFilter);
      entry.isPeriodFiltered = hasDateFilter;
      entry.closingBalance = roundDec(
        isDebitNormal
          ? entry.openingBalance + entry.totalDebit - entry.totalCredit
          : entry.openingBalance + entry.totalCredit - entry.totalDebit
      );
      return entry;
    });
  }, [
    singleEntityStatement,
    lifetimeEntitySummaries,
    filteredRows,
    fromDate,
    toDate,
    selectedTypes,
    selectedProductId,
    paymentFilter,
    debouncedSearch,
    currencyFilter,
    baseCur,
    isDebitNormal,
    scopeMode,
    scopedGroupOpeningByCur,
  ]);

  // Pagination for fast smooth scrolling
  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    if (pageSize === 0) return filteredRows;
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  // Resolve live opened record so edits immediately reflect inside both modal & table
  const openedRecord = useMemo<StatementOpenedRecord | null>(() => {
    if (!openedRef) return null;
    if (openedRef.kind === 'invoice') {
      const inv = invoices.find(
        (i) => i && i.id === openedRef.id && (i as { isDeleted?: boolean }).isDeleted !== true
      );
      return inv ? { kind: 'invoice', record: inv } : null;
    }
    if (openedRef.kind === 'voucher') {
      const v = vouchers.find(
        (x) => x && x.id === openedRef.id && (x as { isDeleted?: boolean }).isDeleted !== true
      );
      return v ? { kind: 'voucher', record: v } : null;
    }
    const r = repairs.find(
      (x) => x && x.id === openedRef.id && (x as { isDeleted?: boolean }).isDeleted !== true
    );
    return r ? { kind: 'repair', record: r } : null;
  }, [openedRef, invoices, vouchers, repairs]);

  const openRowInPlace = (row: StatementDisplayRow) => {
    savedScrollYRef.current = window.scrollY;
    const inner: Array<{ el: HTMLElement; top: number }> = [];
    let node: HTMLElement | null = rootContainerRef.current;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        node.scrollHeight > node.clientHeight
      ) {
        inner.push({ el: node, top: node.scrollTop });
      }
      node = node.parentElement;
    }
    savedInnerScrollsRef.current = inner;
    if (row.linkedInvoice) {
      setOpenedRef({ kind: 'invoice', id: row.linkedInvoice.id });
    } else if (row.linkedVoucher) {
      setOpenedRef({ kind: 'voucher', id: row.linkedVoucher.id });
    } else if (row.linkedRepair) {
      setOpenedRef({ kind: 'repair', id: row.linkedRepair.id });
    }
  };

  const closeOpenedModal = () => {
    setOpenedRef(null);
    const y = savedScrollYRef.current;
    const inner = savedInnerScrollsRef.current;
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: y, behavior: 'auto' });
      for (const item of inner) {
        try {
          item.el.scrollTop = item.top;
        } catch {
          // ignore detached element
        }
      }
    });
  };

  const scopeTitle = useMemo(() => {
    if (activeParty) return `${activeParty.partyType === 'supplier' ? 'مورد' : 'عميل'}: ${activeParty.name}`;
    if (activeAccount) return `حساب: ${activeAccount.name}`;
    if (scopeMode === 'all_customers') return 'كشف كل العملاء';
    if (scopeMode === 'all_suppliers') return 'كشف كل الموردين';
    if (scopeMode === 'all_cashboxes') return 'كشف كل الصناديق';
    if (scopeMode === 'expenses_maintenance') return 'كشف المصروفات وتكاليف الصيانة';
    return 'كشف الحساب الشامل (كل الحسابات)';
  }, [activeParty, activeAccount, scopeMode]);

  const buildPdfPayload = (): PdfStatementPayload => {
    const primary = summaryCards[0] || {
      currency: currencyFilter === 'ALL' ? baseCur : currencyFilter,
      openingBalance: 0,
      totalDebit: 0,
      totalCredit: 0,
      closingBalance: 0,
      count: 0,
    };
    return {
      title: scopeTitle,
      accountCode: activeParty?.accountCode || activeAccount?.code || '',
      accountName: activeParty?.name || activeAccount?.name || scopeTitle,
      subtitle: `${fromDate || 'البداية'} ← ${toDate || todayISO()} | ${filteredRows.length} حركة`,
      phone: activeParty?.phone || '',
      category: activeParty?.category || activeAccount?.type || '',
      fromDate: fromDate || 'البداية',
      toDate: toDate || todayISO(),
      openingBalance: primary.openingBalance,
      totalDebit: primary.totalDebit,
      totalCredit: primary.totalCredit,
      closingBalance: primary.closingBalance,
      isDebitNormal,
      currency: primary.currency,
      currencySummaries: summaryCards.map((s) => ({
        currency: s.currency,
        openingBalance: s.openingBalance,
        totalDebit: s.totalDebit,
        totalCredit: s.totalCredit,
        closingBalance: s.closingBalance,
        movementsCount: s.count,
      })),
      rows: filteredRows.map((r) => ({
        date: r.date,
        docNo: r.docNo,
        docTypeLabel: r.docTypeLabel,
        description: r.itemDetailsText ? `${r.description} — ${r.itemDetailsText}` : r.description,
        debit: r.debit,
        credit: r.credit,
        runningBalance: r.runningBalance,
        currency: r.currency,
        subItems: r.subItems,
      })),
    };
  };

  const handleDownloadStatementPdf = async () => {
    setBusyAction('pdf');
    setFeedback(null);
    try {
      const payload = buildPdfPayload();
      const generated = await generateAccountStatementPdfFile(payload, settings);
      const channel = await savePdfDocumentToDevice(generated.file, generated.blobUrl, generated.filename);
      window.setTimeout(() => URL.revokeObjectURL(generated.blobUrl), 60_000);
      setFeedback({
        kind: 'ok',
        text:
          channel === 'native'
            ? `تم حفظ كشف الحساب PDF في التنزيلات (${generated.pageCount} صفحة) ✓`
            : `تم تجهيز وتحميل كشف الحساب PDF (${generated.pageCount} صفحة) ✓`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadFilteredTablePdf = async () => {
    setBusyAction('table_pdf');
    setFeedback(null);
    try {
      const res = await downloadTableReportPdf(
        {
          title: scopeTitle,
          subtitle: `${fromDate || 'البداية'} ← ${toDate || todayISO()} | ${filteredRows.length} حركة`,
          filename: `كشف-حساب-${todayISO()}.pdf`,
          orientation: 'landscape',
          meta: [
            { label: 'النطاق', value: scopeTitle },
            { label: 'الفترة', value: `${fromDate || 'البداية'} ← ${toDate || todayISO()}` },
            { label: 'عدد الحركات', value: String(filteredRows.length) },
            { label: 'تاريخ الطباعة', value: todayISO() },
          ],
          summaryCards: summaryCards.map((s) => ({
            label: `الرصيد النهائي (${CURRENCY_NAMES[s.currency]})`,
            value: formatMoney(Math.abs(s.closingBalance), s.currency),
            tone: s.closingBalance > 0 ? 'negative' : s.closingBalance < 0 ? 'positive' : 'neutral',
          })),
          columns: [
            { label: 'التاريخ', width: 0.9, align: 'center', mono: true },
            { label: 'المرجع', width: 1.0, align: 'center', mono: true },
            { label: 'النوع', width: 1.1, align: 'center' },
            { label: 'الحساب / الصندوق', width: 1.5, align: 'right' },
            { label: 'البيان / الأصناف', width: 2.2, align: 'right' },
            { label: 'مدين', width: 1.0, align: 'left', mono: true, tone: 'debit' },
            { label: 'دائن', width: 1.0, align: 'left', mono: true, tone: 'credit' },
            { label: 'الرصيد', width: 1.1, align: 'left', mono: true, tone: 'bold' },
          ],
          rows: filteredRows.map((r) => [
            r.date,
            r.docNo,
            r.docTypeLabel,
            r.accountLabel,
            r.itemDetailsText ? `${r.description} | ${r.itemDetailsText}` : r.description,
            r.debit > 0 ? formatMoney(r.debit, r.currency) : '—',
            r.credit > 0 ? formatMoney(r.credit, r.currency) : '—',
            formatMoney(r.runningBalance, r.currency),
          ]),
        },
        settings
      );
      setFeedback({ kind: 'ok', text: `تم تحميل جدول الكشف PDF (${res.pageCount} صفحة) ✓` });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر إنشاء جدول PDF.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintA4 = async () => {
    setBusyAction('print_a4');
    try {
      await printAccountStatementPdf(buildPdfPayload(), settings);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر الطباعة.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintThermal = () => {
    setBusyAction('print_thermal');
    try {
      const company = settings.companyName || 'AMH للمحاسبة';
      const summaryHtml = summaryCards
        .map(
          (s) => `<div style="border-top:1px dashed #333;padding:4px 0;font-size:10px;">
            <div><strong>${escHtml(CURRENCY_NAMES[s.currency])} (${escHtml(s.currency)})</strong></div>
            <div style="display:flex;justify-content:space-between;"><span>سابق:</span><span>${escHtml(formatMoney(s.openingBalance, s.currency))}</span></div>
            <div style="display:flex;justify-content:space-between;"><span>مدين:</span><span>${escHtml(formatMoney(s.totalDebit, s.currency))}</span></div>
            <div style="display:flex;justify-content:space-between;"><span>دائن:</span><span>${escHtml(formatMoney(s.totalCredit, s.currency))}</span></div>
            <div style="display:flex;justify-content:space-between;font-weight:700;"><span>النهائي:</span><span>${escHtml(formatMoney(s.closingBalance, s.currency))}</span></div>
          </div>`
        )
        .join('');
      const rowsHtml = filteredRows
        .slice(0, 150)
        .map(
          (r) => `<div style="border-bottom:1px dotted #999;padding:3px 0;font-size:9.5px;">
            <div style="display:flex;justify-content:space-between;"><strong>${escHtml(r.docNo)}</strong><span>${escHtml(r.date)}</span></div>
            <div>${escHtml(r.docTypeLabel)} — ${escHtml(r.accountLabel)}</div>
            <div style="display:flex;justify-content:space-between;"><span>م: ${r.debit > 0 ? escHtml(formatMoney(r.debit, r.currency)) : '-'}</span><span>د: ${r.credit > 0 ? escHtml(formatMoney(r.credit, r.currency)) : '-'}</span></div>
          </div>`
        )
        .join('');
      const thermalTruncated = filteredRows.length > 150;
      const thermalWarningHtml = thermalTruncated
        ? `<div style="margin-top:8px;padding:6px;border-top:2px dashed #111;font-size:9.5px;text-align:center;font-weight:700;">تنبيه: تم طباعة أول 150 حركة من أصل ${filteredRows.length} حركة على الإيصال الحراري — للطباعة الكاملة استخدم A4 أو تحميل PDF.</div>`
        : '';
      printHtmlDocument(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>@page{size:80mm auto;margin:2mm;}body{font-family:Tahoma,Arial,sans-serif;direction:rtl;width:76mm;margin:0 auto;padding:4px;color:#111;}</style></head><body>
        <div style="text-align:center;border-bottom:2px solid #111;padding-bottom:6px;">
          <div style="font-size:13px;font-weight:800;">${escHtml(company)}</div>
          <div style="font-size:11px;font-weight:700;">${escHtml(scopeTitle)}</div>
          <div style="font-size:9px;">${escHtml(fromDate || 'البداية')} إلى ${escHtml(toDate || todayISO())} · ${filteredRows.length} حركة</div>
        </div>
        ${summaryHtml}
        <div style="margin-top:6px;">${rowsHtml}</div>
        ${thermalWarningHtml}
      </body></html>`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleWhatsApp = async () => {
    setBusyAction('whatsapp');
    setFeedback(null);
    try {
      const res = await dispatchStatementPdfToWhatsApp(
        buildPdfPayload(),
        settings,
        activeParty?.phone || ''
      );
      setFeedback({
        kind: 'ok',
        text: res.method === 'cancelled' ? 'تم إلغاء الإرسال.' : 'تم تجهيز كشف الحساب PDF لواتساب ✓',
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'تعذر الإرسال.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCsv = () => {
    exportToCsv(
      `كشف-حساب-${todayISO()}.csv`,
      [
        'التاريخ',
        'نوع الحركة',
        'رقم المرجع',
        'الحساب / الصندوق',
        'البيان',
        'تفاصيل الأصناف',
        'ملاحظات',
        'مدين / له',
        'دائن / عليه',
        'الرصيد التراكمي',
        'العملة',
      ],
      filteredRows.map((r) => [
        r.date,
        r.docTypeLabel,
        r.docNo,
        r.accountLabel,
        r.description,
        r.itemDetailsText,
        r.notes,
        r.debit || 0,
        r.credit || 0,
        r.runningBalance,
        r.currency,
      ])
    );
    setFeedback({ kind: 'ok', text: `تم تصدير ${filteredRows.length} حركة إلى Excel/CSV بنجاح ✓` });
  };

  const activeFilterCount =
    (fromDate || toDate ? 1 : 0) +
    (currencyFilter !== 'ALL' ? 1 : 0) +
    (paymentFilter !== 'ALL' ? 1 : 0) +
    selectedTypes.length +
    (selectedProductId ? 1 : 0) +
    (debouncedSearch.trim() ? 1 : 0);

  return (
    <div ref={rootContainerRef} className="space-y-4">
      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#B48318] shrink-0" />
            <span>كشف الحساب الشامل</span>
          </h1>
          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>{scopeTitle}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num tabular-nums">{filteredRows.length} حركة</span>
            {activeFilterCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-semibold">{activeFilterCount} فلاتر نشطة</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleDownloadStatementPdf()}
            className="px-3.5 py-2 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            {busyAction === 'pdf' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>PDF تفصيلي</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleDownloadFilteredTablePdf()}
            className="px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            {busyAction === 'table_pdf' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5 text-rose-700" />}
            <span>PDF مختصر</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handlePrintA4()}
            className="px-3 py-2 text-xs font-bold bg-[#111214] hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/40 rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة A4</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handlePrintThermal}
            className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <ReceiptText className="w-3.5 h-3.5 text-slate-600" />
            <span>حراري</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleWhatsApp()}
            className="px-3 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>واتساب</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Excel / CSV</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] opacity-70 hover:opacity-100"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* Collapsible All-In-One Filters Panel */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
            <SlidersHorizontal className="w-4 h-4 text-[#B48318]" />
            <span>لوحة الفلاتر الشاملة</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-2.5 py-1.5 text-[11px] font-bold text-slate-600 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>مسح الفلاتر</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="px-3 py-1.5 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{showFilters ? 'طي الفلاتر' : 'إظهار الفلاتر'}</span>
            </button>
          </div>
        </div>

        {/* Always-visible Scope Selector & Instant Search */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
          {SCOPE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = scopeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setScopeMode(opt.id);
                  setPickerSearch('');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1.5 text-[11px] font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'bg-slate-900 text-[#F4D87B]' : 'text-slate-600 hover:bg-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {showFilters && (
          <div className="space-y-3 pt-2 border-t border-slate-200">
            {/* Conditional searchable picker for single entity or expense sub-scope */}
            {needsSinglePicker && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="md:col-span-4 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="ابحث بالاسم (يدعم أ/إ/آ، ة/ه، ى/ي) أو الجوال..."
                    className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#D9B23B]"
                  />
                </div>
                <div className="md:col-span-8">
                  <select
                    value={
                      scopeMode === 'single_customer' || scopeMode === 'single_supplier'
                        ? selectedPartyId
                        : selectedAccountId
                    }
                    onChange={(e) => {
                      if (scopeMode === 'single_customer' || scopeMode === 'single_supplier') {
                        setSelectedPartyId(e.target.value);
                      } else {
                        setSelectedAccountId(e.target.value);
                      }
                      setCurrentPage(1);
                    }}
                    className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#D9B23B]"
                  >
                    {singlePickerOptions.length === 0 ? (
                      <option value="">لا توجد حسابات مطابقة للبحث</option>
                    ) : (
                      singlePickerOptions.map((item) => {
                        const bal = formatBalancePreview(item);
                        const code =
                          'accountCode' in item
                            ? item.accountCode
                            : 'code' in item
                            ? item.code
                            : '';
                        return (
                          <option key={item.id} value={item.id}>
                            {code ? `[${code}] ` : ''}
                            {item.name}
                            {bal && bal !== '0' ? `  —  (${bal})` : ''}
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>
              </div>
            )}

            {scopeMode === 'expenses_maintenance' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'الكل (مصروفات + صيانة + موظفين)' },
                    { id: 'maintenance_costs', label: 'تكاليف الصيانة' },
                    { id: 'expenses', label: 'المصروفات العامة' },
                    { id: 'employees', label: 'الموظفون والرواتب' },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    aria-pressed={expenseSubScope === sub.id}
                    onClick={() => {
                      setExpenseSubScope(sub.id);
                      setCurrentPage(1);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors whitespace-nowrap ${
                      expenseSubScope === sub.id
                        ? 'bg-[#D9B23B]/20 border-[#D9B23B] text-amber-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}

            {/* Transaction Type Multi-Filter Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 ml-1">نوع الحركة:</span>
              <button
                type="button"
                aria-pressed={selectedTypes.length === 0}
                onClick={() => {
                  setSelectedTypes([]);
                  setSelectedProductId('');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors whitespace-nowrap ${
                  selectedTypes.length === 0
                    ? 'bg-slate-900 border-slate-900 text-[#F4D87B]'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                الكل
              </button>
              {TX_TYPE_CHIPS.map((chip) => {
                const active = selectedTypes.includes(chip.id);
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleTxTypeChip(chip.id)}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#D9B23B]/20 border-[#D9B23B] text-amber-950'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {/* Optional Specific Product Picker + Summary/Detail Toggle when Item Movements chip is selected */}
            {selectedTypes.includes('items') && (
              <div className="space-y-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold text-slate-700">
                    طريقة عرض حركات الأصناف:
                  </div>
                  <div className="inline-flex bg-slate-200/80 rounded-lg p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setItemsViewMode('detailed')}
                      className={`px-3 py-1 rounded-md transition-colors ${
                        itemsViewMode === 'detailed'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      تفصيلي
                    </button>
                    <button
                      type="button"
                      onClick={() => setItemsViewMode('summary')}
                      className={`px-3 py-1 rounded-md transition-colors ${
                        itemsViewMode === 'summary'
                          ? 'bg-indigo-700 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      إجمالي لكل صنف (مبيوع / مرتجع / صافي)
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <div className="sm:col-span-4 relative">
                  <Package className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="بحث عن صنف محدد..."
                    className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-8">
                  <select
                    value={selectedProductId}
                    onChange={(e) => {
                      setSelectedProductId(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="">جميع الأصناف</option>
                    {filteredProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.sku ? ` (${p.sku})` : ''}
                      </option>
                    ))}
                  </select>
                  {products.length > 200 && !productSearch.trim() && (
                    <div className="text-[10px] text-slate-500 mt-1 px-1">
                      يُعرض أول 200 صنف من أصل {products.length.toLocaleString('en-US')} — اكتب اسم الصنف في مربع البحث للوصول السريع.
                    </div>
                  )}
                </div>
                </div>
              </div>
            )}

            {/* Quick Date Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 ml-1" />
              {(
                [
                  { id: 'today', label: 'اليوم' },
                  { id: 'week', label: 'هذا الأسبوع' },
                  { id: 'month', label: 'هذا الشهر' },
                  { id: 'last_month', label: 'الشهر الماضي' },
                  { id: 'all', label: 'الكل' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={datePreset === p.id}
                  onClick={() => applyDatePreset(p.id)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors whitespace-nowrap ${
                    datePreset === p.id
                      ? 'bg-[#D9B23B]/20 border-[#D9B23B] text-amber-900'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Date pickers + Currency + Payment + Sort + Instant Search */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-12 gap-2.5 items-end">
              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 mb-1">من تاريخ</label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setDatePreset('custom');
                    setCurrentPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono-num"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 mb-1">إلى تاريخ</label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setDatePreset('custom');
                    setCurrentPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono-num"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 mb-1">العملة</label>
                <select
                  value={currencyFilter}
                  onChange={(e) => {
                    setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode);
                    setCurrentPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
                >
                  <option value="ALL">الكل (منفصلة)</option>
                  {ALL_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {CURRENCY_NAMES[c]} ({c})
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[10px] font-bold text-slate-500 mb-1">الدفع</label>
                <select
                  value={paymentFilter}
                  onChange={(e) => {
                    setPaymentFilter(e.target.value as PaymentFilter);
                    setCurrentPage(1);
                  }}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
                >
                  <option value="ALL">الكل</option>
                  <option value="cash">نقداً</option>
                  <option value="credit">آجل</option>
                </select>
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[10px] font-bold text-slate-500 mb-1">الترتيب</label>
                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
                >
                  <option value="desc">الأحدث</option>
                  <option value="asc">الأقدم</option>
                </select>
              </div>

              <div className="col-span-2 sm:col-span-3 lg:col-span-4 relative">
                <label className="block text-[10px] font-bold text-slate-500 mb-1">
                  بحث فوري (مرجع / عميل / صنف / مبلغ / ملاحظات)
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="ابحث رقم فاتورة أو سند أو اسم أو ملاحظة..."
                    className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeItemDetails}
                  onChange={(e) => setIncludeItemDetails(e.target.checked)}
                  className="accent-slate-900"
                />
                <span>إظهار تفاصيل الأصناف داخل الحركات</span>
              </label>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span>عدد الصفوف بالصفحة:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono-num text-[11px] font-bold text-slate-700"
                >
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={200}>200</option>
                  <option value={0}>الكل</option>
                </select>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Live Decimal-Accurate Summary Cards per Currency */}
      <div className="space-y-3">
        {summaryCards.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'الرصيد السابق', val: '0' },
              { label: 'إجمالي المدين / له', val: '0' },
              { label: 'إجمالي الدائن / عليه', val: '0' },
              { label: 'الرصيد النهائي', val: '0' },
              { label: 'عدد الحركات', val: '0' },
            ].map((item) => (
              <div
                key={item.label}
                className="bg-white border border-slate-200/90 rounded-2xl p-3.5"
              >
                <div className="text-[11px] text-slate-500 font-semibold">{item.label}</div>
                <div className="font-mono-num tabular-nums text-lg font-black text-slate-900 mt-1">
                  {item.val}
                </div>
              </div>
            ))}
          </div>
        ) : (
          summaryCards.map((s) => {
            const netLabel =
              Math.abs(s.closingBalance) < 0.01
                ? 'متزن'
                : isDebitNormal
                ? s.closingBalance > 0
                  ? 'مدين (له / عليكم)'
                  : 'دائن (عليه / لكم)'
                : s.closingBalance > 0
                ? 'دائن (لكم)'
                : 'مدين (عليكم)';
            return (
              <div key={s.currency} className="space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-600 font-bold px-1">
                  <span>{CURRENCY_NAMES[s.currency]} ({s.currency})</span>
                  <span aria-hidden="true">·</span>
                  <span>{netLabel}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5">
                    <div className="text-[11px] text-slate-500 font-semibold">الرصيد السابق</div>
                    <div className="font-mono-num tabular-nums text-base font-extrabold text-slate-800 mt-1">
                      {formatMoney(s.openingBalance, s.currency)}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5">
                    <div className="text-[11px] text-sky-700 font-semibold flex items-center gap-1">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>إجمالي المدين / له</span>
                    </div>
                    <div className="font-mono-num tabular-nums text-base font-extrabold text-sky-800 mt-1">
                      {formatMoney(s.totalDebit, s.currency)}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5">
                    <div className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
                      <ArrowDownLeft className="w-3.5 h-3.5" />
                      <span>إجمالي الدائن / عليه</span>
                    </div>
                    <div className="font-mono-num tabular-nums text-base font-extrabold text-emerald-800 mt-1">
                      {formatMoney(s.totalCredit, s.currency)}
                    </div>
                  </div>
                  <div className="bg-white border border-amber-300/80 rounded-2xl p-3.5">
                    <div className="text-[11px] text-amber-800 font-bold">
                      {s.isFilteredNet
                        ? 'صافي الحركات المفلترة'
                        : s.isPeriodFiltered
                        ? 'رصيد الفترة المحددة'
                        : 'الرصيد النهائي'}
                    </div>
                    <div className="font-mono-num tabular-nums text-base font-black text-slate-900 mt-1">
                      {formatMoney(Math.abs(s.closingBalance), s.currency)}
                    </div>
                    {(s.isFilteredNet || s.isPeriodFiltered) &&
                      typeof s.actualAccountBalance === 'number' && (
                        <div className="text-[10px] text-slate-600 font-semibold mt-0.5">
                          الرصيد الإجمالي الفعلي للحساب:{' '}
                          <span className="font-mono-num font-bold text-slate-900">
                            {formatMoney(Math.abs(s.actualAccountBalance), s.currency)}
                          </span>
                        </div>
                      )}
                  </div>
                  <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 col-span-2 sm:col-span-1">
                    <div className="text-[11px] text-slate-500 font-semibold">عدد الحركات</div>
                    <div className="font-mono-num tabular-nums text-base font-black text-slate-900 mt-1">
                      {s.count.toLocaleString('en-US')}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Item Movements Summary Table (Sold / Returned / Net per Product, isolated by currency) */}
      {selectedTypes.includes('items') && itemsViewMode === 'summary' && (
        <div className="bg-white border-2 border-indigo-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-indigo-900 text-white flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-bold flex items-center gap-2">
              <Package className="w-4 h-4 text-indigo-300" />
              <span>
                تقرير إجمالي حركات الأصناف ({itemMovementsSummary.allPurchase ? 'المشترى / المرتجع / الصافي' : 'المبيوع / المرتجع / الصافي'})
              </span>
              <span className="px-2 py-0.5 rounded-full bg-indigo-700 text-indigo-100 text-[10px] font-mono-num">
                {itemMovementsSummary.rows.length} صنف
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void downloadTableReportPdf(
                  {
                    title: `تقرير إجمالي حركات الأصناف — ${activeParty?.name || activeAccount?.name || 'جميع الحسابات'}`,
                    subtitle: `${itemMovementsSummary.allPurchase ? 'المشترى / المرتجع / الصافي' : 'المبيوع / المرتجع / الصافي'} (معزول حسب العملة)`,
                    filename: `item_summary_${todayISO()}.pdf`,
                    columns: [
                      { label: 'الصنف', align: 'right' },
                      { label: 'العملة', align: 'center' },
                      { label: itemMovementsSummary.allPurchase ? 'المشترى (كمية)' : 'المبيوع (كمية)', align: 'center' },
                      { label: itemMovementsSummary.allPurchase ? 'المشترى (قيمة)' : 'المبيوع (قيمة)', align: 'left' },
                      { label: 'المرتجع (كمية)', align: 'center' },
                      { label: 'المرتجع (قيمة)', align: 'left' },
                      { label: 'الصافي (كمية)', align: 'center' },
                      { label: 'الصافي (قيمة)', align: 'left' },
                    ],
                    rows: itemMovementsSummary.rows.map((r) => [
                      r.productName,
                      r.currency,
                      String(r.soldQty),
                      formatMoney(r.soldValue, r.currency),
                      String(r.returnedQty),
                      formatMoney(r.returnedValue, r.currency),
                      String(r.netQty),
                      formatMoney(r.netValue, r.currency),
                    ]),
                  },
                  settings
                );
              }}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>طباعة / PDF</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            {itemMovementsSummary.rows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لا توجد حركات أصناف مطابقة للفلاتر الحالية.
              </div>
            ) : (
              <table className="w-full text-xs text-right border-collapse min-w-[780px]">
                <thead>
                  <tr className="bg-indigo-50 text-indigo-950 border-b border-indigo-200">
                    <th className="py-2.5 px-3 font-bold">#</th>
                    <th className="py-2.5 px-3 font-bold">اسم الصنف</th>
                    <th className="py-2.5 px-2 text-center font-bold">العملة</th>
                    <th className="py-2.5 px-2 text-center font-bold text-emerald-800">
                      {itemMovementsSummary.allPurchase ? 'المشترى (كمية)' : 'المبيوع (كمية)'}
                    </th>
                    <th className="py-2.5 px-3 text-left font-bold text-emerald-800">
                      {itemMovementsSummary.allPurchase ? 'قيمة المشترى' : 'قيمة المبيوع'}
                    </th>
                    <th className="py-2.5 px-2 text-center font-bold text-rose-800">المرتجع (كمية)</th>
                    <th className="py-2.5 px-3 text-left font-bold text-rose-800">قيمة المرتجع</th>
                    <th className="py-2.5 px-2 text-center font-bold text-indigo-900">الصافي (كمية)</th>
                    <th className="py-2.5 px-3 text-left font-bold text-indigo-900">قيمة الصافي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {itemMovementsSummary.rows.map((r, idx) => (
                    <tr key={r.key} className="hover:bg-indigo-50/40">
                      <td className="py-2 px-3 font-mono-num text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{r.productName}</td>
                      <td className="py-2 px-2 text-center font-bold text-slate-700">{r.currency}</td>
                      <td className="py-2 px-2 text-center font-mono-num font-bold text-emerald-700">{r.soldQty}</td>
                      <td className="py-2 px-3 text-left font-mono-num font-semibold text-emerald-800" dir="ltr">
                        {formatMoney(r.soldValue, r.currency)}
                      </td>
                      <td className="py-2 px-2 text-center font-mono-num font-bold text-rose-700">{r.returnedQty}</td>
                      <td className="py-2 px-3 text-left font-mono-num font-semibold text-rose-800" dir="ltr">
                        {formatMoney(r.returnedValue, r.currency)}
                      </td>
                      <td className="py-2 px-2 text-center font-mono-num font-extrabold text-indigo-900">{r.netQty}</td>
                      <td className="py-2 px-3 text-left font-mono-num font-extrabold text-indigo-900" dir="ltr">
                        {formatMoney(r.netValue, r.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-indigo-50/90 border-t-2 border-indigo-200 font-extrabold">
                  {itemMovementsSummary.totalsByCurrency.map(([cur, t]) => (
                    <tr key={`tot_${cur}`}>
                      <td colSpan={2} className="py-2.5 px-3 text-indigo-950">
                        إجمالي عملة ({CURRENCY_NAMES[cur]})
                      </td>
                      <td className="py-2.5 px-2 text-center text-indigo-900">{cur}</td>
                      <td className="py-2.5 px-2 text-center font-mono-num text-emerald-800">{t.soldQty}</td>
                      <td className="py-2.5 px-3 text-left font-mono-num text-emerald-900" dir="ltr">
                        {formatMoney(t.soldValue, cur)}
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono-num text-rose-800">{t.returnedQty}</td>
                      <td className="py-2.5 px-3 text-left font-mono-num text-rose-900" dir="ltr">
                        {formatMoney(t.returnedValue, cur)}
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono-num text-indigo-950">{t.netQty}</td>
                      <td className="py-2.5 px-3 text-left font-mono-num text-indigo-950" dir="ltr">
                        {formatMoney(t.netValue, cur)}
                      </td>
                    </tr>
                  ))}
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Detailed Chronological Statement Table */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <span>سجل الحركات</span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="font-mono-num tabular-nums text-slate-500">
              عرض {paginatedRows.length} من {filteredRows.length}
            </span>
          </div>
          <div className="text-[11px] text-slate-500">
            اضغط على رقم المرجع أو زر «فتح» لمعاينة وتعديل وطباعة المستند دون مغادرة الكشف
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right border-collapse min-w-[920px]">
            <thead>
              <tr className="bg-slate-900 text-slate-100">
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">التاريخ</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">نوع الحركة</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">المرجع / فتح</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap">الحساب / الصندوق</th>
                <th className="py-2.5 px-3 font-bold">البيان وتفاصيل الأصناف</th>
                <th className="py-2.5 px-3 font-bold">ملاحظات</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap text-left">مدين / له</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap text-left">دائن / عليه</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap text-left">الرصيد</th>
                <th className="py-2.5 px-3 font-bold whitespace-nowrap text-center">العملة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400 font-semibold">
                    لا توجد حركات مطابقة للفلاتر المختارة.
                    {activeFilterCount > 0 && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={resetAllFilters}
                          className="px-3 py-1.5 text-xs font-bold btn-gold rounded-lg"
                        >
                          مسح الفلاتر
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row) => {
                  const canOpen = Boolean(row.linkedInvoice || row.linkedVoucher || row.linkedRepair);
                  return (
                    <tr
                      key={row.key}
                      onClick={canOpen ? () => openRowInPlace(row) : undefined}
                      className={`transition-colors align-top ${
                        canOpen ? 'cursor-pointer hover:bg-amber-50/40' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono-num tabular-nums whitespace-nowrap text-slate-600">
                        {row.date}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-700 font-semibold">
                        {row.docTypeLabel}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-2">
                          {canOpen ? (
                            <button
                              type="button"
                              onClick={() => openRowInPlace(row)}
                              className="font-mono-num font-bold text-sky-700 hover:text-sky-900 hover:underline inline-flex items-center gap-1.5 whitespace-nowrap"
                              title="فتح ومعاينة/تعديل المستند"
                            >
                              <span>{row.docNo || 'فتح'}</span>
                              <Eye className="w-3.5 h-3.5 shrink-0" />
                            </button>
                          ) : (
                            <span className="font-mono-num text-slate-600">{row.docNo || '—'}</span>
                          )}
                          {!readOnly &&
                            ((row.linkedInvoice && onDeleteInvoice) ||
                              (row.linkedVoucher && onDeleteVoucher) ||
                              (row.linkedRepair && onDeleteRepair)) && (
                              <button
                                type="button"
                                onClick={() => setPendingDeleteRow(row)}
                                className="p-1 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition-colors"
                                title="حذف العملية من النظام ونقلها إلى سلة المحذوفات"
                                aria-label={`حذف العملية ${row.docNo || ''}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-800 max-w-[190px] truncate" title={row.accountLabel}>
                        {row.accountLabel}
                      </td>
                      <td className="py-2.5 px-3 max-w-[300px]">
                        <div className="font-semibold text-slate-900">{row.description}</div>
                        {includeItemDetails && row.itemDetailsText && (
                          <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                            {row.itemDetailsText}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 max-w-[180px] truncate" title={row.notes}>
                        {row.notes || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums text-left whitespace-nowrap font-bold text-sky-700">
                        {row.debit > 0 ? formatMoney(row.debit, row.currency) : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums text-left whitespace-nowrap font-bold text-emerald-700">
                        {row.credit > 0 ? formatMoney(row.credit, row.currency) : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums text-left whitespace-nowrap font-extrabold text-slate-900">
                        {formatMoney(row.runningBalance, row.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono-num font-bold text-slate-500 whitespace-nowrap">
                        {row.currency}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-slate-600 font-semibold font-mono-num tabular-nums">
              صفحة {safePage} من {totalPages}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>السابق</span>
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40"
              >
                <span>التالي</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inline Delete Confirmation Dialog for Statement Rows */}
      {pendingDeleteRow && (
        <div
          className="fixed inset-0 z-[130] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!deletingRow) setPendingDeleteRow(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md bg-white border border-rose-200 rounded-2xl shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-black text-slate-900">حذف العملية من النظام</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  سيتم حذف <strong>{pendingDeleteRow.docTypeLabel}</strong> رقم{' '}
                  <strong className="font-mono-num">{pendingDeleteRow.docNo || '—'}</strong> (
                  {pendingDeleteRow.accountLabel}) وعكس أثرها على الأرصدة والمخزون، ونقلها إلى{' '}
                  <strong>سلة المحذوفات</strong> وإرسال إشعار لمجموعة النظام. لن تعود للظهور إلا عند الاستعادة.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => setPendingDeleteRow(null)}
                className="px-4 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deletingRow}
                onClick={async () => {
                  const row = pendingDeleteRow;
                  if (!row || deletingRow) return;
                  setDeletingRow(true);
                  try {
                    if (row.linkedInvoice && onDeleteInvoice) {
                      await onDeleteInvoice(row.linkedInvoice);
                      setFeedback({
                        kind: 'ok',
                        text: `تم حذف الفاتورة ${row.linkedInvoice.invoiceNo} نهائياً ونقلها إلى سلة المحذوفات ✓`,
                      });
                    } else if (row.linkedVoucher && onDeleteVoucher) {
                      await onDeleteVoucher(row.linkedVoucher);
                      setFeedback({
                        kind: 'ok',
                        text: `تم حذف السند ${row.linkedVoucher.voucherNo} نهائياً ونقله إلى سلة المحذوفات ✓`,
                      });
                    } else if (row.linkedRepair && onDeleteRepair) {
                      await onDeleteRepair(row.linkedRepair);
                      setFeedback({
                        kind: 'ok',
                        text: `تم حذف بطاقة الصيانة ${row.linkedRepair.ticketNo} نهائياً ونقلها إلى سلة المحذوفات ✓`,
                      });
                    }
                    setPendingDeleteRow(null);
                  } catch (err) {
                    setFeedback({
                      kind: 'err',
                      text: err instanceof Error ? err.message : 'تعذر حذف العملية من النظام.',
                    });
                  } finally {
                    setDeletingRow(false);
                  }
                }}
                className="px-4 py-2 text-xs font-extrabold bg-rose-600 hover:bg-rose-700 text-white rounded-xl disabled:opacity-50"
              >
                {deletingRow ? 'جارٍ الحذف...' : 'نعم، احذف من النظام'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-place Invoice / Voucher / Repair View & Edit Modal (Preserves filters & scroll!) */}
      <StatementRecordModal
        target={openedRecord}
        accounts={accounts}
        parties={parties}
        settings={settings}
        onClose={closeOpenedModal}
        onUpdateInvoice={readOnly ? undefined : onUpdateInvoice}
        onUpdateVoucher={readOnly ? undefined : onUpdateVoucher}
        onUpdateRepair={readOnly ? undefined : onUpdateRepair}
        onDeleteInvoice={readOnly ? undefined : onDeleteInvoice}
        onDeleteVoucher={readOnly ? undefined : onDeleteVoucher}
        onDeleteRepair={readOnly ? undefined : onDeleteRepair}
        onPreviewInvoice={onPreviewInvoice}
        onOpenInvoiceInModule={readOnly ? undefined : onOpenInvoiceInModule}
        onOpenVoucherInModule={readOnly ? undefined : onOpenVoucherInModule}
        onOpenRepairInModule={readOnly ? undefined : onOpenRepairInModule}
        onSavedNotice={(msg) => setFeedback({ kind: 'ok', text: msg })}
      />
    </div>
  );
}
