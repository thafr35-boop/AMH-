import { Fragment, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Layers,
  Package,
  Pencil,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  TrendingUp,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { DebtAgingReportPanel } from '../reports/DebtAgingReportPanel';
import { ExecutiveItemSummaryPanel } from '../reports/ExecutiveItemSummaryPanel';
import { loadModuleSubState, saveModuleSubState } from '../../lib/appStability';
import { matchesProductWordTokens } from '../../lib/productSearch';
import { isCreditReturnInvoice } from '../../lib/multiCurrencyStatement';
import {
  computeAllAccountsBaseBalanceExactMap,
  exactSum,
  fromCents,
  isInvoiceActive,
  isRecordActive,
  isRepairActive,
  isVoucherActive,
  toCents,
} from '../../utils/balanceEngine';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import {
  ACCOUNT_TYPE_LABELS,
  Account,
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CATEGORY_LABELS,
  convertToBase,
  CURRENCY_NAMES,
  CurrencyCode,
  DEFAULT_CUSTOMER_CATEGORIES,
  DEFAULT_SUPPLIER_CATEGORIES,
  exportToCsv,
  formatMoney,
  getEffectiveRates,
  INVOICE_TYPE_LABELS,
  InstallmentContract,
  Invoice,
  Party,
  PAYMENT_METHOD_LABELS,
  Product,
  ProductCategory,
  REPAIR_CARD_TYPE_LABELS,
  REPAIR_STATUS_LABELS,
  RepairCard,
  todayISO,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WAREHOUSE_LABELS,
  WarehouseCode,
  WorkspaceSettings,
} from '../../types/amh';
import { DailyReportController } from '../../hooks/useDailyReportScheduler';
import { DailyComprehensiveReportPanel } from './DailyComprehensiveReportPanel';
import { SearchableSelect } from '../SearchableSelect';
import { VoucherPreviewModal } from '../VoucherPreviewModal';
import { CustomerItemMovementPrintModal } from '../CustomerItemMovementPrintModal';
import {
  CashboxReconciliationReport,
  ProfitAnalysisReport,
  StagnantStockReport,
} from '../CrystalReportsExtras';

interface Props {
  accounts: Account[];
  invoices: Invoice[];
  repairs: RepairCard[];
  vouchers: Voucher[];
  installments: InstallmentContract[];
  products: Product[];
  parties: Party[];
  settings: WorkspaceSettings;
  dailyReportController: DailyReportController;
  openDailyTabNonce?: number;
  onOpenSelfAudit?: () => void;
  onOpenTrashBin?: () => void;
  auditIssueCount?: number;
  trashCount?: number;
  onOpenInvoiceInModule?: (invoice: Invoice) => void;
  onOpenVoucherInModule?: (voucher: Voucher) => void;
  onOpenRepairInModule?: (repair: RepairCard) => void;
  onPreviewInvoice?: (invoice: Invoice) => void;
}

type ReportTab =
  | 'income'
  | 'profit_analysis'
  | 'item_movement'
  | 'items_summary'
  | 'debt_aging'
  | 'stagnant_stock'
  | 'cashbox_reconcile'
  | 'trial'
  | 'balance'
  | 'daily'
  | 'currencies';

type UnifiedMovementScope = 'all' | 'sales' | 'purchases' | 'returns' | 'repairs';

type UnifiedViewMode =
  | 'detailed_ledger'
  | 'summary_by_item'
  | 'customer_sold_items'
  | 'summary_by_party'
  | 'summary_by_item_party'
  | 'summary_by_category'
  | 'overall_totals';

type UnifiedTxKind = 'sale' | 'sale_return' | 'purchase' | 'purchase_return' | 'repair';

interface NativeCurrencyTotals {
  salesGross: number;
  saleReturns: number;
  salesNet: number;
  purchasesGross: number;
  purchaseReturns: number;
  purchasesNet: number;
  repairValue: number;
  netFilterBalance: number;
  netTotal: number;
  paidTotal: number;
  remainingTotal: number;
  txCount: number;
}

function createEmptyNativeCurrencyMap(): Record<CurrencyCode, NativeCurrencyTotals> {
  return {
    YER: {
      salesGross: 0,
      saleReturns: 0,
      salesNet: 0,
      purchasesGross: 0,
      purchaseReturns: 0,
      purchasesNet: 0,
      repairValue: 0,
      netFilterBalance: 0,
      netTotal: 0,
      paidTotal: 0,
      remainingTotal: 0,
      txCount: 0,
    },
    SAR: {
      salesGross: 0,
      saleReturns: 0,
      salesNet: 0,
      purchasesGross: 0,
      purchaseReturns: 0,
      purchasesNet: 0,
      repairValue: 0,
      netFilterBalance: 0,
      netTotal: 0,
      paidTotal: 0,
      remainingTotal: 0,
      txCount: 0,
    },
    USD: {
      salesGross: 0,
      saleReturns: 0,
      salesNet: 0,
      purchasesGross: 0,
      purchaseReturns: 0,
      purchasesNet: 0,
      repairValue: 0,
      netFilterBalance: 0,
      netTotal: 0,
      paidTotal: 0,
      remainingTotal: 0,
      txCount: 0,
    },
  };
}

const CURRENCY_BADGE_LABELS: Record<CurrencyCode, { label: string; badgeClass: string }> = {
  USD: {
    label: 'دولار USD',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  YER: {
    label: 'يمني YER',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  SAR: {
    label: 'سعودي SAR',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

function renderNativeCurrencyList(
  byCur: Record<CurrencyCode, NativeCurrencyTotals>,
  field: keyof Omit<NativeCurrencyTotals, 'txCount'>,
  options?: { colorClass?: string; showZeroDash?: boolean }
) {
  const entries = ALL_CURRENCIES.filter((c) => Math.abs(byCur[c]?.[field] || 0) > 0.001);
  if (entries.length === 0) {
    return options?.showZeroDash === false ? null : <span className="text-slate-400">—</span>;
  }
  return (
    <div className="flex flex-col items-end gap-0.5" dir="ltr">
      {entries.map((c) => (
        <span
          key={c}
          className={`inline-flex items-center gap-1 font-mono-num whitespace-nowrap ${
            options?.colorClass || ''
          }`}
        >
          <span>{formatMoney(byCur[c][field], c)}</span>
        </span>
      ))}
    </div>
  );
}

function formatNativeCurrencyInlineText(
  byCur: Record<CurrencyCode, NativeCurrencyTotals>,
  field: keyof Omit<NativeCurrencyTotals, 'txCount'>
): string {
  const entries = ALL_CURRENCIES.filter((c) => Math.abs(byCur[c]?.[field] || 0) > 0.001);
  if (entries.length === 0) return '0';
  return entries.map((c) => formatMoney(byCur[c][field], c)).join(' | ');
}

interface UnifiedMovementRow {
  id: string;
  date: string;
  sortKey: string;
  refNo: string;
  txKind: UnifiedTxKind;
  movementLabel: string;
  direction: 'in' | 'out';
  productId: string;
  productName: string;
  productCategory: ProductCategory | 'other';
  sku: string;
  imei?: string;
  warehouse: WarehouseCode;
  currency: CurrencyCode;
  partyId: string;
  partyKey: string;
  partyName: string;
  partyCategory: string;
  partyPhone: string;
  qty: number;
  qtyIn: number;
  qtyOut: number;
  unitPriceNative: number;
  totalNative: number;
  invoicePaidShareNative: number;
  invoiceRemShareNative: number;
  unitPriceBase: number;
  totalBase: number;
  costBase: number;
  profitBase: number;
  runningBalance: number;
  sourceInvoice?: Invoice;
  sourceRepair?: RepairCard;
  invoicePaidShareBase: number;
  invoiceRemShareBase: number;
}

interface UnifiedItemSummaryRow {
  productId: string;
  productName: string;
  sku: string;
  productCategory: ProductCategory | 'other';
  currentStock: number;
  qtyPurchased: number;
  qtyPurchaseReturn: number;
  qtySold: number;
  qtySaleReturn: number;
  qtyRepairOut: number;
  qtyInTotal: number;
  qtyOutTotal: number;
  qtyTotalCount: number;
  netQtyDelta: number;
  purchasesValue: number;
  purchaseReturnsValue: number;
  salesValue: number;
  saleReturnsValue: number;
  repairValue: number;
  netSalesValue: number;
  netPurchasesValue: number;
  totalCostBase: number;
  profitBase: number;
  avgSalePrice: number;
  avgPurchaseCost: number;
  txCount: number;
  byCurrency: Record<CurrencyCode, NativeCurrencyTotals>;
}

interface UnifiedPartySummaryRow {
  key: string;
  partyId: string;
  label: string;
  subLabel?: string;
  category: string;
  partyCount: number;
  invoiceCount: number;
  repairCount: number;
  qtyIn: number;
  qtyOut: number;
  qtyTotalCount: number;
  salesGross: number;
  salesReturns: number;
  salesNet: number;
  purchasesGross: number;
  purchasesReturns: number;
  purchasesNet: number;
  repairTotal: number;
  grossTotal: number;
  returnsTotal: number;
  netTotal: number;
  paidTotal: number;
  remainingTotal: number;
  profitTotal: number;
  invoices: Invoice[];
  byCurrency: Record<CurrencyCode, NativeCurrencyTotals>;
}

interface UnifiedItemPartyMatrixRow {
  key: string;
  productId: string;
  productName: string;
  sku: string;
  partyId: string;
  partyKey: string;
  partyName: string;
  partyCategory: string;
  qtyIn: number;
  qtyOut: number;
  qtyTotalCount: number;
  netQty: number;
  salesNet: number;
  purchasesNet: number;
  repairValue: number;
  totalCost: number;
  profit: number;
  avgPrice: number;
  txCount: number;
  byCurrency: Record<CurrencyCode, NativeCurrencyTotals>;
}

interface CustomerSoldItemRow {
  key: string;
  productId: string;
  productName: string;
  sku: string;
  partyId: string;
  partyKey: string;
  partyName: string;
  partyCategory: string;
  currency: CurrencyCode;
  saleQty: number;
  saleTotalNative: number;
  avgSalePriceNative: number;
  salePriceCount: number;
  returnQty: number;
  returnTotalNative: number;
  avgReturnPriceNative: number;
  returnPriceCount: number;
  netQty: number;
  netTotalNative: number;
  lastDate: string;
}

export function ReportsView({
  accounts,
  invoices,
  repairs,
  vouchers,
  installments,
  products,
  parties,
  settings,
  dailyReportController,
  openDailyTabNonce,
  onOpenSelfAudit,
  onOpenTrashBin,
  auditIssueCount = 0,
  trashCount = 0,
  onOpenInvoiceInModule,
  onOpenVoucherInModule,
  onOpenRepairInModule,
  onPreviewInvoice,
}: Props) {
  const [reportTab, setReportTab] = useState<ReportTab>(() => {
    const saved = loadModuleSubState<string>(settings.ownerId || 'default', 'reports_tab', 'daily');
    if (saved === 'sales_report' || saved === 'purchases_report') return 'item_movement';
    const valid: ReportTab[] = [
      'income',
      'profit_analysis',
      'item_movement',
      'items_summary',
      'debt_aging',
      'stagnant_stock',
      'cashbox_reconcile',
      'trial',
      'balance',
      'daily',
      'currencies',
    ];
    return valid.includes(saved as ReportTab) ? (saved as ReportTab) : 'daily';
  });
  useEffect(() => {
    saveModuleSubState(settings.ownerId || 'default', 'reports_tab', reportTab);
  }, [settings.ownerId, reportTab]);
  useEffect(() => {
    if (openDailyTabNonce && openDailyTabNonce > 0) {
      setReportTab('daily');
    }
  }, [openDailyTabNonce]);
  const [dailyDate, setDailyDate] = useState(todayISO());

  // Unified Comprehensive Item Movement + Sales + Purchases + Totals Filters
  const [unifiedScope, setUnifiedScope] = useState<UnifiedMovementScope>(() => {
    const saved = loadModuleSubState<string>(settings.ownerId || 'default', 'reports_tab', 'daily');
    if (saved === 'sales_report') return 'sales';
    if (saved === 'purchases_report') return 'purchases';
    return 'all';
  });
  const [unifiedViewMode, setUnifiedViewMode] = useState<UnifiedViewMode>('detailed_ledger');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [unifiedPartyId, setUnifiedPartyId] = useState<string>('');
  const [unifiedPartyCategory, setUnifiedPartyCategory] = useState<string>('all');
  const [unifiedProductCategory, setUnifiedProductCategory] = useState<'all' | ProductCategory>('all');
  const [movementWarehouse, setMovementWarehouse] = useState<'all' | WarehouseCode>('all');
  const [unifiedCurrencyFilter, setUnifiedCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [movementDateFrom, setMovementDateFrom] = useState('');
  const [movementDateTo, setMovementDateTo] = useState('');
  const [unifiedSearch, setUnifiedSearch] = useState('');
  const deferredUnifiedSearch = useDeferredValue(unifiedSearch);
  const [visibleReportRows, setVisibleReportRows] = useState(100);
  const [expandedUnifiedKey, setExpandedUnifiedKey] = useState<string | null>(null);

  useEffect(() => {
    setVisibleReportRows(100);
  }, [
    unifiedViewMode,
    reportTab,
    deferredUnifiedSearch,
    selectedProductId,
    unifiedPartyId,
    unifiedPartyCategory,
    unifiedProductCategory,
    movementWarehouse,
    unifiedCurrencyFilter,
    movementDateFrom,
    movementDateTo,
  ]);

  // Crystal Extra Report Filters
  const [profitDateFrom, setProfitDateFrom] = useState('');
  const [profitDateTo, setProfitDateTo] = useState('');
  const [stagnantDays, setStagnantDays] = useState<number>(30);

  // Original Document Viewer Modal (Invoice / Voucher / Repair)
  const [viewingDoc, setViewingDoc] = useState<
    | { kind: 'invoice'; invoice: Invoice }
    | { kind: 'voucher'; voucher: Voucher }
    | { kind: 'repair'; repair: RepairCard }
    | null
  >(null);
  const [previewVoucher, setPreviewVoucher] = useState<Voucher | null>(null);
  const [movementPrintModal, setMovementPrintModal] = useState<{
    mode: 'customer_sold_items' | 'current_ledger';
    partyId?: string;
    partyName?: string;
  } | null>(null);
  const [customerTotalsFilterOpen, setCustomerTotalsFilterOpen] = useState(false);
  const [cfDateFrom, setCfDateFrom] = useState('');
  const [cfDateTo, setCfDateTo] = useState('');
  const [cfProductCat, setCfProductCat] = useState<'all' | ProductCategory>('all');
  const [cfPartyId, setCfPartyId] = useState('');
  const [cfPartyCat, setCfPartyCat] = useState('all');
  const [cfGroupByCustomer, setCfGroupByCustomer] = useState(true);
  const [cfGroupByCategory, setCfGroupByCategory] = useState(false);

  const vouchersByRef = useMemo(() => {
    const map = new Map<string, Voucher[]>();
    const addRef = (rawRef: string | undefined, v: Voucher) => {
      const key = String(rawRef || '').trim().toUpperCase();
      if (!key) return;
      const list = map.get(key) || [];
      if (!list.some((existing) => existing.id === v.id)) {
        list.push(v);
        map.set(key, list);
      }
    };
    const refTokenRegex = /\b(?:INV|PUR|SR|PR|REP|SINV|PINV|SRET|PRET)-[A-Z0-9-]+\b/gi;
    for (const v of vouchers) {
      if (v.sourceRef) addRef(v.sourceRef, v);
      const desc = String(v.description || '');
      const matches = desc.match(refTokenRegex);
      if (matches) {
        for (const m of matches) addRef(m, v);
      }
    }
    return map;
  }, [vouchers]);

  const getLinkedVouchers = (refNo?: string): Voucher[] => {
    if (!refNo) return [];
    return vouchersByRef.get(String(refNo).trim().toUpperCase()) || [];
  };

  const currency = settings.baseCurrency;
  const effectiveRates = useMemo(() => getEffectiveRates(settings), [settings]);

  const leafAccounts = useMemo(() => accounts.filter((a) => !a.isGroup), [accounts]);

  const customerCategories = useMemo(() => {
    const raw =
      settings.customerCategories && settings.customerCategories.length > 0
        ? settings.customerCategories
        : DEFAULT_CUSTOMER_CATEGORIES;
    return raw.includes('عام') ? raw : ['عام', ...raw];
  }, [settings.customerCategories]);

  const supplierCategories = useMemo(() => {
    const raw =
      settings.supplierCategories && settings.supplierCategories.length > 0
        ? settings.supplierCategories
        : DEFAULT_SUPPLIER_CATEGORIES;
    return raw.includes('عام') ? raw : ['عام', ...raw];
  }, [settings.supplierCategories]);

  const allPartyCategories = useMemo(() => {
    const set = new Set<string>(['عام', ...customerCategories, ...supplierCategories]);
    for (const p of parties) {
      if (p.category && p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set);
  }, [customerCategories, supplierCategories, parties]);

  const partyById = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of parties) map.set(p.id, p);
    return map;
  }, [parties]);

  const partyByName = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of parties) {
      const key = String(p?.name || '').trim().toLowerCase();
      if (key) map.set(key, p);
    }
    return map;
  }, [parties]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: p.name,
        subLabel: [p.sku, p.barcode, CATEGORY_LABELS[p.category]].filter(Boolean).join(' · '),
        meta: `رصيد: ${p.stockQty}`,
        keywords: `${p.name} ${p.sku} ${p.barcode || ''} ${p.brand || ''}`,
      })),
    [products]
  );

  const partyFilterOptions = useMemo(() => {
    return parties
      .filter((p) => {
        if (unifiedScope === 'sales') return p.partyType !== 'supplier';
        if (unifiedScope === 'purchases') return p.partyType !== 'customer';
        return true;
      })
      .map((p) => ({
        value: p.id,
        label: p.name,
        subLabel: [
          p.partyType === 'supplier' ? 'مورد' : p.partyType === 'both' ? 'عميل ومورد' : 'عميل',
          p.category || 'عام',
          p.phone,
        ]
          .filter(Boolean)
          .join(' · '),
        keywords: `${p.name} ${p.phone || ''} ${p.category || ''}`,
      }));
  }, [parties, unifiedScope]);

  // ---------------------------------------------------------------------------
  // 1) Financial Statements (Income, Trial Balance, Balance Sheet)
  // ---------------------------------------------------------------------------
  const financials = useMemo(() => {
    const activeAccounts = accounts.filter(isRecordActive);
    const activeInvoices = invoices.filter(isInvoiceActive);
    const activeVouchers = vouchers.filter(isVoucherActive);
    const exactBaseMap = computeAllAccountsBaseBalanceExactMap(
      activeAccounts,
      activeVouchers,
      activeInvoices,
      settings
    );
    const exactLeafAccounts = leafAccounts
      .filter(isRecordActive)
      .map((a) => {
        const info = exactBaseMap.get(a.code);
        return {
          ...a,
          balance: info ? fromCents(toCents(info.expectedBaseBalance)) : fromCents(toCents(a.balance)),
        };
      });

    const byType = (t: Account['type']) => exactLeafAccounts.filter((a) => a.type === t);
    const revenues = byType('revenue');
    const expenses = byType('expense');
    const assets = byType('asset');
    const liabilities = byType('liability');
    const equity = byType('equity');

    const totalRevenue = exactSum(revenues.map((a) => a.balance));
    const totalExpense = exactSum(expenses.map((a) => a.balance));
    const netProfit = fromCents(toCents(totalRevenue) - toCents(totalExpense));

    const maintRev = exactLeafAccounts.find((a) => a.code === '4102')?.balance ?? 0;
    const maintPartsCost = exactLeafAccounts.find((a) => a.code === '5102')?.balance ?? 0;
    const maintNet = fromCents(toCents(maintRev) - toCents(maintPartsCost));

    const totalAssets = exactSum(assets.map((a) => a.balance));
    const totalLiabilities = exactSum(liabilities.map((a) => a.balance));
    const totalEquity = fromCents(
      toCents(exactSum(equity.map((a) => a.balance))) + toCents(netProfit)
    );

    const trialRows = exactLeafAccounts.map((a) => {
      const isDebitNormal = a.type === 'asset' || a.type === 'expense';
      return {
        ...a,
        debit: isDebitNormal ? Math.max(0, a.balance) : Math.max(0, -a.balance),
        credit: !isDebitNormal ? Math.max(0, a.balance) : Math.max(0, -a.balance),
      };
    });
    const trialDebit = exactSum(trialRows.map((r) => r.debit));
    const trialCredit = exactSum(trialRows.map((r) => r.credit));

    return {
      revenues,
      expenses,
      assets,
      liabilities,
      equity,
      totalRevenue,
      totalExpense,
      netProfit,
      maintRev,
      maintPartsCost,
      maintNet,
      totalAssets,
      totalLiabilities,
      totalEquity,
      trialRows,
      trialDebit,
      trialCredit,
    };
  }, [leafAccounts, accounts, invoices, vouchers, settings]);

  // ---------------------------------------------------------------------------
  // 2) Unified Item Movement + Sales + Purchases + Totals Report Engine
  // ---------------------------------------------------------------------------
  const unifiedReport = useMemo(() => {
    const q = deferredUnifiedSearch.trim().toLowerCase();
    const selectedPartyObj = unifiedPartyId ? partyById.get(unifiedPartyId) : undefined;
    const selectedPartyNameLower = selectedPartyObj?.name.trim().toLowerCase() || '';

    const rawAllChrono: Omit<UnifiedMovementRow, 'runningBalance'>[] = [];

    for (const inv of invoices) {
      if (!isInvoiceActive(inv)) continue;
      const invCurrency: CurrencyCode = inv.currency || currency;
      const recordedInvFx =
        Number(inv.exchangeRateAtTime) > 0
          ? Number(inv.exchangeRateAtTime)
          : inv.exchangeRate && inv.exchangeRate > 0
          ? inv.exchangeRate
          : 0;
      const fx =
        invCurrency === currency
          ? 1
          : recordedInvFx > 0
          ? recordedInvFx
          : effectiveRates[invCurrency] || 1;

      const isIn = inv.invoiceType === 'purchase' || inv.invoiceType === 'sale_return';
      const party =
        (inv.partyId ? partyById.get(inv.partyId) : undefined) ||
        partyByName.get(String(inv.partyName || '').trim().toLowerCase());
      const resolvedPartyId = party?.id || inv.partyId || '';
      const resolvedPartyName =
        party?.name ||
        inv.partyName ||
        (inv.invoiceType === 'purchase' || inv.invoiceType === 'purchase_return'
          ? 'مورد نقدي'
          : 'عميل نقدي');
      const resolvedPartyCategory = party?.category || 'عام';
      const resolvedPartyPhone = party?.phone || inv.partyPhone || '';
      const resolvedPartyKey =
        party?.id || `name:${resolvedPartyName.trim().toLowerCase() || 'walkin'}`;

      const itemsSubtotalInv = inv.items.reduce(
        (s, it) => s + Math.max(0, Number(it.qty) || 0) * Math.max(0, Number(it.unitPrice) || 0),
        0
      );
      const invSubtotal = Number(inv.subtotal) > 0 ? Number(inv.subtotal) : itemsSubtotalInv;
      const invDiscount = Math.min(invSubtotal, Math.max(0, Number(inv.discount) || 0));
      const netFactor = invSubtotal > 0 ? Math.max(0, (invSubtotal - invDiscount) / invSubtotal) : 1;

      const isCreditRet = isCreditReturnInvoice(inv);
      const invPaidNative = isCreditRet ? 0 : Math.max(0, Number(inv.paidAmount) || 0);
      const invTotalNative = Math.max(0, Number(inv.total) || 0);
      const invRemNative = isCreditRet
        ? invTotalNative
        : inv.remainingAmount !== undefined
        ? Math.max(0, Number(inv.remainingAmount) || 0)
        : Number(Math.max(0, invTotalNative - invPaidNative).toFixed(2));
      const invNetPreTaxNative = Math.max(0, invSubtotal - invDiscount);

      const invPaidBase = convertToBase(invPaidNative, fx);
      const invTotalBase = convertToBase(invTotalNative, fx);
      const invRemBase = convertToBase(invRemNative, fx);
      const invNetPreTaxBase = convertToBase(invNetPreTaxNative, fx);

      inv.items.forEach((it, idx) => {
        const prod = productById.get(it.productId);
        const qty = Math.max(0, Number(it.qty) || 0);
        if (qty <= 0) return;

        const rawUnitPrice = Math.max(0, Number(it.unitPrice) || 0);
        const unitPriceNative = Number((rawUnitPrice * netFactor).toFixed(2));
        const lineNetInv = Number((qty * rawUnitPrice * netFactor).toFixed(2));
        const lineTotalBase = convertToBase(lineNetInv, fx);
        const unitPriceBase = qty > 0 ? Number((lineTotalBase / qty).toFixed(2)) : 0;

        const isSaleSide = inv.invoiceType === 'sale' || inv.invoiceType === 'sale_return';
        const unitCostBase = Number(it.costPrice) > 0 ? Number(it.costPrice) : Number(prod?.costPrice || 0);
        const costBase = isSaleSide
          ? Number((qty * unitCostBase).toFixed(2))
          : lineTotalBase;
        const profitBase =
          inv.invoiceType === 'sale'
            ? Number((lineTotalBase - costBase).toFixed(2))
            : inv.invoiceType === 'sale_return'
            ? Number((-(lineTotalBase - costBase)).toFixed(2))
            : 0;

        const invShareRatio =
          invNetPreTaxNative > 0
            ? lineNetInv / invNetPreTaxNative
            : invNetPreTaxBase > 0
            ? lineTotalBase / invNetPreTaxBase
            : inv.items.length > 0
            ? 1 / inv.items.length
            : 0;

        rawAllChrono.push({
          id: `${inv.id}-${idx}`,
          date: inv.date,
          sortKey: `${inv.date}_${inv.invoiceNo}_${String(idx).padStart(3, '0')}`,
          refNo: inv.invoiceNo,
          txKind: inv.invoiceType,
          movementLabel: INVOICE_TYPE_LABELS[inv.invoiceType],
          direction: isIn ? 'in' : 'out',
          productId: it.productId || prod?.id || `name:${it.name}`,
          productName: it.name || prod?.name || 'صنف',
          productCategory: prod?.category || 'other',
          sku: it.sku || prod?.sku || '',
          imei: it.imei,
          warehouse: inv.warehouse,
          currency: invCurrency,
          partyId: resolvedPartyId,
          partyKey: resolvedPartyKey,
          partyName: resolvedPartyName,
          partyCategory: resolvedPartyCategory,
          partyPhone: resolvedPartyPhone,
          qty,
          qtyIn: isIn ? qty : 0,
          qtyOut: isIn ? 0 : qty,
          unitPriceNative,
          totalNative: lineNetInv,
          invoicePaidShareNative: Number((invPaidNative * invShareRatio).toFixed(2)),
          invoiceRemShareNative: Number((invRemNative * invShareRatio).toFixed(2)),
          unitPriceBase,
          totalBase: lineTotalBase,
          costBase,
          profitBase,
          sourceInvoice: inv,
          invoicePaidShareBase: Number((invPaidBase * invShareRatio).toFixed(2)),
          invoiceRemShareBase: Number((invRemBase * invShareRatio).toFixed(2)),
        });
      });
    }

    for (const rep of repairs) {
      if (!isRepairActive(rep)) continue;
      const repDate = (rep.deliveredAt || rep.expectedDeliveryDate || todayISO()).slice(0, 10);
      const repCurrency: CurrencyCode = rep.currency || currency;
      const repFx =
        repCurrency === currency
          ? 1
          : rep.exchangeRate && rep.exchangeRate > 0
          ? rep.exchangeRate
          : effectiveRates[repCurrency] || 1;
      const party =
        partyByName.get(String(rep.customerName || '').trim().toLowerCase()) ||
        (rep.customerPhone
          ? parties.find((p) => p.phone && p.phone === rep.customerPhone)
          : undefined);
      const resolvedPartyId = party?.id || '';
      const resolvedPartyName = party?.name || rep.customerName || 'عميل صيانة';
      const resolvedPartyCategory = party?.category || 'عام';
      const resolvedPartyPhone = party?.phone || rep.customerPhone || '';
      const resolvedPartyKey =
        party?.id || `name:${resolvedPartyName.trim().toLowerCase() || 'repair'}`;

      (rep.partsUsed || []).forEach((part, idx) => {
        const prod = productById.get(part.productId);
        const qty = Math.max(0, Number(part.qty) || 0);
        if (qty <= 0) return;
        const unitPriceNative = Math.max(0, Number(part.price) || 0);
        const totalNative = Number((qty * unitPriceNative).toFixed(2));
        const unitPriceBase = convertToBase(unitPriceNative, repFx);
        const totalBase = Number((qty * unitPriceBase).toFixed(2));
        const unitCostBase = Number(prod?.costPrice || 0);
        const costBase = Number((qty * unitCostBase).toFixed(2));
        const profitBase = Number((totalBase - costBase).toFixed(2));

        rawAllChrono.push({
          id: `rep-${rep.id}-${idx}`,
          date: repDate,
          sortKey: `${repDate}_${rep.ticketNo}_${String(idx).padStart(3, '0')}`,
          refNo: rep.ticketNo,
          txKind: 'repair',
          movementLabel: 'صرف قطع غيار (صيانة)',
          direction: 'out',
          productId: part.productId || prod?.id || `part:${part.name}`,
          productName: part.name || prod?.name || 'قطعة غيار',
          productCategory: prod?.category || 'spare_part',
          sku: prod?.sku || '',
          warehouse: 'main',
          currency: repCurrency,
          partyId: resolvedPartyId,
          partyKey: resolvedPartyKey,
          partyName: resolvedPartyName,
          partyCategory: resolvedPartyCategory,
          partyPhone: resolvedPartyPhone,
          qty,
          qtyIn: 0,
          qtyOut: qty,
          unitPriceNative,
          totalNative,
          invoicePaidShareNative: totalNative,
          invoiceRemShareNative: 0,
          unitPriceBase,
          totalBase,
          costBase,
          profitBase,
          sourceRepair: rep,
          invoicePaidShareBase: totalBase,
          invoiceRemShareBase: 0,
        });
      });
    }

    // Chronological ascending sort for true running balances
    rawAllChrono.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    // Anchor opening stock balance when showing full physical stock movement of a specific product
    const selectedProduct = selectedProductId ? productById.get(selectedProductId) || null : null;
    const isTrueStockLedger =
      Boolean(selectedProduct) &&
      unifiedScope === 'all' &&
      !unifiedPartyId &&
      unifiedPartyCategory === 'all' &&
      unifiedCurrencyFilter === 'ALL' &&
      !q &&
      (movementWarehouse === 'all' || movementWarehouse === selectedProduct?.warehouse);

    let openingBalanceAtStart = 0;
    if (selectedProduct && isTrueStockLedger) {
      const prodEntries = rawAllChrono.filter(
        (r) =>
          r.productId === selectedProduct.id &&
          (movementWarehouse === 'all' || r.warehouse === movementWarehouse)
      );
      const allTimeDelta = prodEntries.reduce((s, r) => s + (r.qtyIn - r.qtyOut), 0);
      const inferredInitial = Math.max(
        0,
        Number((Number(selectedProduct.stockQty || 0) - allTimeDelta).toFixed(2))
      );
      const preFromDelta = movementDateFrom
        ? prodEntries
            .filter((r) => r.date < movementDateFrom)
            .reduce((s, r) => s + (r.qtyIn - r.qtyOut), 0)
        : 0;
      openingBalanceAtStart = Number((inferredInitial + preFromDelta).toFixed(2));
    }

    // Apply multi-filters
    const filteredRaw = rawAllChrono.filter((r) => {
      if (unifiedScope === 'sales' && r.txKind !== 'sale' && r.txKind !== 'sale_return') {
        return false;
      }
      if (unifiedScope === 'purchases' && r.txKind !== 'purchase' && r.txKind !== 'purchase_return') {
        return false;
      }
      if (unifiedScope === 'returns' && r.txKind !== 'sale_return' && r.txKind !== 'purchase_return') {
        return false;
      }
      if (unifiedScope === 'repairs' && r.txKind !== 'repair') {
        return false;
      }

      if (selectedProductId && r.productId !== selectedProductId) return false;
      if (unifiedProductCategory !== 'all' && r.productCategory !== unifiedProductCategory) {
        return false;
      }
      if (movementWarehouse !== 'all' && r.warehouse !== movementWarehouse) return false;
      if (unifiedCurrencyFilter !== 'ALL' && r.currency !== unifiedCurrencyFilter) return false;
      if (movementDateFrom && r.date < movementDateFrom) return false;
      if (movementDateTo && r.date > movementDateTo) return false;
      if (unifiedPartyCategory !== 'all' && r.partyCategory !== unifiedPartyCategory) {
        return false;
      }
      if (unifiedPartyId) {
        const matchesId = r.partyId === unifiedPartyId;
        const matchesName =
          Boolean(selectedPartyNameLower) &&
          r.partyName.trim().toLowerCase() === selectedPartyNameLower;
        if (!matchesId && !matchesName) return false;
      }
      if (q) {
        if (
          !matchesProductWordTokens(
            deferredUnifiedSearch,
            r.productName,
            r.sku,
            r.imei,
            r.refNo,
            r.partyName,
            r.partyCategory,
            r.movementLabel
          )
        ) {
          return false;
        }
      }
      return true;
    });

    let running = isTrueStockLedger ? openingBalanceAtStart : 0;
    const rows: UnifiedMovementRow[] = filteredRaw.map((r) => {
      running = Number((running + r.qtyIn - r.qtyOut).toFixed(2));
      return { ...r, runningBalance: running };
    });

    // Global Totals across filtered rows (both baseCurrency and unmixed native byCurrency)
    let totalQtyIn = 0;
    let totalQtyOut = 0;
    let totalQtyPurchased = 0;
    let totalQtyPurchaseReturn = 0;
    let totalQtySold = 0;
    let totalQtySaleReturn = 0;
    let totalQtyRepairOut = 0;
    let totalSalesGross = 0;
    let totalSaleReturns = 0;
    let totalPurchasesGross = 0;
    let totalPurchaseReturns = 0;
    let totalRepairOutValue = 0;
    let totalSalesCost = 0;
    let totalProfit = 0;
    const globalByCurrency = createEmptyNativeCurrencyMap();
    const distinctInvoiceMap = new Map<string, Invoice>();

    const accumulateRowIntoByCurrency = (
      map: Record<CurrencyCode, NativeCurrencyTotals>,
      r: UnifiedMovementRow,
      includeProportionalPaidRem: boolean
    ) => {
      const c: CurrencyCode = ALL_CURRENCIES.includes(r.currency) ? r.currency : currency;
      const bucket = map[c];
      bucket.txCount += 1;
      if (r.txKind === 'sale') {
        bucket.salesGross = Number((bucket.salesGross + r.totalNative).toFixed(2));
      } else if (r.txKind === 'sale_return') {
        bucket.saleReturns = Number((bucket.saleReturns + r.totalNative).toFixed(2));
      } else if (r.txKind === 'purchase') {
        bucket.purchasesGross = Number((bucket.purchasesGross + r.totalNative).toFixed(2));
      } else if (r.txKind === 'purchase_return') {
        bucket.purchaseReturns = Number((bucket.purchaseReturns + r.totalNative).toFixed(2));
      } else if (r.txKind === 'repair') {
        bucket.repairValue = Number((bucket.repairValue + r.totalNative).toFixed(2));
      }
      bucket.salesNet = Number((bucket.salesGross - bucket.saleReturns).toFixed(2));
      bucket.purchasesNet = Number((bucket.purchasesGross - bucket.purchaseReturns).toFixed(2));
      bucket.netFilterBalance = Number(
        (bucket.salesNet + bucket.repairValue - bucket.purchasesNet).toFixed(2)
      );
      bucket.netTotal = Number(
        (bucket.salesNet + bucket.purchasesNet + bucket.repairValue).toFixed(2)
      );
      if (includeProportionalPaidRem) {
        const sign = r.txKind === 'sale_return' || r.txKind === 'purchase_return' ? -1 : 1;
        bucket.paidTotal = Number((bucket.paidTotal + sign * r.invoicePaidShareNative).toFixed(2));
        bucket.remainingTotal = Number(
          (bucket.remainingTotal + sign * r.invoiceRemShareNative).toFixed(2)
        );
      }
    };

    const isItemSliceActive =
      Boolean(selectedProductId) || unifiedProductCategory !== 'all' || Boolean(q);

    for (const r of rows) {
      totalQtyIn += r.qtyIn;
      totalQtyOut += r.qtyOut;
      if (r.sourceInvoice) {
        distinctInvoiceMap.set(r.sourceInvoice.id, r.sourceInvoice);
      }
      accumulateRowIntoByCurrency(globalByCurrency, r, isItemSliceActive);
      if (r.txKind === 'sale') {
        totalQtySold += r.qty;
        totalSalesGross += r.totalBase;
        totalSalesCost += r.costBase;
        totalProfit += r.profitBase;
      } else if (r.txKind === 'sale_return') {
        totalQtySaleReturn += r.qty;
        totalSaleReturns += r.totalBase;
        totalSalesCost -= r.costBase;
        totalProfit += r.profitBase;
      } else if (r.txKind === 'purchase') {
        totalQtyPurchased += r.qty;
        totalPurchasesGross += r.totalBase;
      } else if (r.txKind === 'purchase_return') {
        totalQtyPurchaseReturn += r.qty;
        totalPurchaseReturns += r.totalBase;
      } else if (r.txKind === 'repair') {
        totalQtyRepairOut += r.qty;
        totalRepairOutValue += r.totalBase;
        totalSalesCost += r.costBase;
        totalProfit += r.profitBase;
      }
    }

    const totalSalesNet = Number((totalSalesGross - totalSaleReturns).toFixed(2));
    const totalPurchasesNet = Number((totalPurchasesGross - totalPurchaseReturns).toFixed(2));
    const netQtyDelta = Number((totalQtyIn - totalQtyOut).toFixed(2));
    const totalQtyAll = Number((totalQtyIn + totalQtyOut).toFixed(2));
    const totalFilterNetFlowBase = Number(
      (totalSalesNet + totalRepairOutValue - totalPurchasesNet).toFixed(2)
    );
    const revenueBaseForMargin = totalSalesNet + totalRepairOutValue;
    const profitMarginPct =
      revenueBaseForMargin > 0.01
        ? Number(((totalProfit / revenueBaseForMargin) * 100).toFixed(1))
        : 0;

    // Aggregation 1: Summary By Item (حسب الصنف)
    const itemMap = new Map<string, UnifiedItemSummaryRow>();
    for (const r of rows) {
      const prod = productById.get(r.productId);
      const cur = itemMap.get(r.productId) || {
        productId: r.productId,
        productName: r.productName,
        sku: r.sku,
        productCategory: r.productCategory,
        currentStock: Number(prod?.stockQty ?? 0),
        qtyPurchased: 0,
        qtyPurchaseReturn: 0,
        qtySold: 0,
        qtySaleReturn: 0,
        qtyRepairOut: 0,
        qtyInTotal: 0,
        qtyOutTotal: 0,
        qtyTotalCount: 0,
        netQtyDelta: 0,
        purchasesValue: 0,
        purchaseReturnsValue: 0,
        salesValue: 0,
        saleReturnsValue: 0,
        repairValue: 0,
        netSalesValue: 0,
        netPurchasesValue: 0,
        totalCostBase: 0,
        profitBase: 0,
        avgSalePrice: 0,
        avgPurchaseCost: 0,
        txCount: 0,
        byCurrency: createEmptyNativeCurrencyMap(),
      };

      cur.txCount += 1;
      cur.qtyInTotal = Number((cur.qtyInTotal + r.qtyIn).toFixed(2));
      cur.qtyOutTotal = Number((cur.qtyOutTotal + r.qtyOut).toFixed(2));
      cur.qtyTotalCount = Number((cur.qtyInTotal + cur.qtyOutTotal).toFixed(2));
      cur.netQtyDelta = Number((cur.qtyInTotal - cur.qtyOutTotal).toFixed(2));
      accumulateRowIntoByCurrency(cur.byCurrency, r, true);

      if (r.txKind === 'purchase') {
        cur.qtyPurchased += r.qty;
        cur.purchasesValue = Number((cur.purchasesValue + r.totalBase).toFixed(2));
      } else if (r.txKind === 'purchase_return') {
        cur.qtyPurchaseReturn += r.qty;
        cur.purchaseReturnsValue = Number((cur.purchaseReturnsValue + r.totalBase).toFixed(2));
      } else if (r.txKind === 'sale') {
        cur.qtySold += r.qty;
        cur.salesValue = Number((cur.salesValue + r.totalBase).toFixed(2));
        cur.totalCostBase = Number((cur.totalCostBase + r.costBase).toFixed(2));
        cur.profitBase = Number((cur.profitBase + r.profitBase).toFixed(2));
      } else if (r.txKind === 'sale_return') {
        cur.qtySaleReturn += r.qty;
        cur.saleReturnsValue = Number((cur.saleReturnsValue + r.totalBase).toFixed(2));
        cur.totalCostBase = Number((cur.totalCostBase - r.costBase).toFixed(2));
        cur.profitBase = Number((cur.profitBase + r.profitBase).toFixed(2));
      } else if (r.txKind === 'repair') {
        cur.qtyRepairOut += r.qty;
        cur.repairValue = Number((cur.repairValue + r.totalBase).toFixed(2));
        cur.totalCostBase = Number((cur.totalCostBase + r.costBase).toFixed(2));
        cur.profitBase = Number((cur.profitBase + r.profitBase).toFixed(2));
      }

      cur.netSalesValue = Number((cur.salesValue - cur.saleReturnsValue).toFixed(2));
      cur.netPurchasesValue = Number((cur.purchasesValue - cur.purchaseReturnsValue).toFixed(2));
      const netSoldQty = cur.qtySold - cur.qtySaleReturn;
      const netPurchasedQty = cur.qtyPurchased - cur.qtyPurchaseReturn;
      cur.avgSalePrice = netSoldQty > 0 ? Number((cur.netSalesValue / netSoldQty).toFixed(2)) : 0;
      cur.avgPurchaseCost =
        netPurchasedQty > 0 ? Number((cur.netPurchasesValue / netPurchasedQty).toFixed(2)) : 0;

      itemMap.set(r.productId, cur);
    }
    const itemSummaries = Array.from(itemMap.values()).sort(
      (a, b) =>
        Math.max(b.netSalesValue, b.netPurchasesValue, b.repairValue) -
        Math.max(a.netSalesValue, a.netPurchasesValue, a.repairValue)
    );

    const buildPartyGroupedSummaries = (mode: 'party' | 'category'): UnifiedPartySummaryRow[] => {
      const grpMap = new Map<
        string,
        UnifiedPartySummaryRow & {
          partyKeys: Set<string>;
          invMap: Map<string, Invoice>;
          repRefs: Set<string>;
        }
      >();

      for (const r of rows) {
        const gKey = mode === 'category' ? `cat:${r.partyCategory}` : r.partyKey;
        const gLabel = mode === 'category' ? r.partyCategory : r.partyName;
        const cur = grpMap.get(gKey) || {
          key: gKey,
          partyId: mode === 'category' ? '' : r.partyId,
          label: gLabel,
          subLabel: mode === 'category' ? undefined : r.partyPhone || undefined,
          category: r.partyCategory,
          partyCount: 0,
          invoiceCount: 0,
          repairCount: 0,
          qtyIn: 0,
          qtyOut: 0,
          qtyTotalCount: 0,
          salesGross: 0,
          salesReturns: 0,
          salesNet: 0,
          purchasesGross: 0,
          purchasesReturns: 0,
          purchasesNet: 0,
          repairTotal: 0,
          grossTotal: 0,
          returnsTotal: 0,
          netTotal: 0,
          paidTotal: 0,
          remainingTotal: 0,
          profitTotal: 0,
          invoices: [],
          byCurrency: createEmptyNativeCurrencyMap(),
          partyKeys: new Set<string>(),
          invMap: new Map<string, Invoice>(),
          repRefs: new Set<string>(),
        };

        cur.partyKeys.add(r.partyKey);
        cur.partyCount = cur.partyKeys.size;
        cur.qtyIn = Number((cur.qtyIn + r.qtyIn).toFixed(2));
        cur.qtyOut = Number((cur.qtyOut + r.qtyOut).toFixed(2));
        cur.qtyTotalCount = Number((cur.qtyIn + cur.qtyOut).toFixed(2));
        cur.profitTotal = Number((cur.profitTotal + r.profitBase).toFixed(2));
        accumulateRowIntoByCurrency(cur.byCurrency, r, isItemSliceActive);

        if (r.txKind === 'sale') {
          cur.salesGross = Number((cur.salesGross + r.totalBase).toFixed(2));
        } else if (r.txKind === 'sale_return') {
          cur.salesReturns = Number((cur.salesReturns + r.totalBase).toFixed(2));
        } else if (r.txKind === 'purchase') {
          cur.purchasesGross = Number((cur.purchasesGross + r.totalBase).toFixed(2));
        } else if (r.txKind === 'purchase_return') {
          cur.purchasesReturns = Number((cur.purchasesReturns + r.totalBase).toFixed(2));
        } else if (r.txKind === 'repair') {
          cur.repairTotal = Number((cur.repairTotal + r.totalBase).toFixed(2));
          cur.repRefs.add(r.refNo);
          cur.repairCount = cur.repRefs.size;
        }

        if (r.sourceInvoice) {
          cur.invMap.set(r.sourceInvoice.id, r.sourceInvoice);
        }
        if (isItemSliceActive) {
          // Proportional paid/remaining when filtered down to a specific product
          const sign =
            r.txKind === 'sale_return' || r.txKind === 'purchase_return' ? -1 : 1;
          cur.paidTotal = Number((cur.paidTotal + sign * r.invoicePaidShareBase).toFixed(2));
          cur.remainingTotal = Number(
            (cur.remainingTotal + sign * r.invoiceRemShareBase).toFixed(2)
          );
        }

        cur.salesNet = Number((cur.salesGross - cur.salesReturns).toFixed(2));
        cur.purchasesNet = Number((cur.purchasesGross - cur.purchasesReturns).toFixed(2));
        cur.grossTotal = Number(
          (cur.salesGross + cur.purchasesGross + cur.repairTotal).toFixed(2)
        );
        cur.returnsTotal = Number((cur.salesReturns + cur.purchasesReturns).toFixed(2));
        cur.netTotal = Number((cur.grossTotal - cur.returnsTotal).toFixed(2));

        grpMap.set(gKey, cur);
      }

      return Array.from(grpMap.values())
        .map(({ partyKeys: _pk, invMap, repRefs: _rr, ...rest }) => {
          const invList = Array.from(invMap.values()).sort((a, b) =>
            b.date.localeCompare(a.date)
          );
          if (!isItemSliceActive) {
            let exactPaid = 0;
            let exactRem = 0;
            for (const c of ALL_CURRENCIES) {
              rest.byCurrency[c].paidTotal = 0;
              rest.byCurrency[c].remainingTotal = 0;
            }
            for (const inv of invList) {
              const invCur: CurrencyCode =
                inv.currency && ALL_CURRENCIES.includes(inv.currency) ? inv.currency : currency;
              const invFx =
                invCur === currency
                  ? 1
                  : inv.exchangeRate && inv.exchangeRate > 0
                  ? inv.exchangeRate
                  : effectiveRates[invCur] || 1;
              const isCreditRet = isCreditReturnInvoice(inv);
              const pNative = isCreditRet ? 0 : Math.max(0, Number(inv.paidAmount) || 0);
              const tNative = Math.max(0, Number(inv.total) || 0);
              const rNative = isCreditRet
                ? tNative
                : inv.remainingAmount !== undefined
                ? Math.max(0, Number(inv.remainingAmount) || 0)
                : Number(Math.max(0, tNative - pNative).toFixed(2));
              const pBase = convertToBase(pNative, invFx);
              const rBase = convertToBase(rNative, invFx);
              const sign =
                inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return'
                  ? -1
                  : 1;
              exactPaid += sign * pBase;
              exactRem += sign * rBase;
              rest.byCurrency[invCur].paidTotal = Number(
                (rest.byCurrency[invCur].paidTotal + sign * pNative).toFixed(2)
              );
              rest.byCurrency[invCur].remainingTotal = Number(
                (rest.byCurrency[invCur].remainingTotal + sign * rNative).toFixed(2)
              );
            }
            rest.paidTotal = Number(exactPaid.toFixed(2));
            rest.remainingTotal = Number(exactRem.toFixed(2));
          }
          return {
            ...rest,
            invoiceCount: invList.length,
            invoices: invList,
          };
        })
        .sort((a, b) => b.netTotal - a.netTotal);
    };

    const partySummaries = buildPartyGroupedSummaries('party');
    const categorySummaries = buildPartyGroupedSummaries('category');

    // Aggregation 3: Item x Party Matrix (حسب الصنف والعميل/المورد)
    const matrixMap = new Map<string, UnifiedItemPartyMatrixRow & { refs: Set<string> }>();
    for (const r of rows) {
      const mKey = `${r.productId}__${r.partyKey}`;
      const cur = matrixMap.get(mKey) || {
        key: mKey,
        productId: r.productId,
        productName: r.productName,
        sku: r.sku,
        partyId: r.partyId,
        partyKey: r.partyKey,
        partyName: r.partyName,
        partyCategory: r.partyCategory,
        qtyIn: 0,
        qtyOut: 0,
        qtyTotalCount: 0,
        netQty: 0,
        salesNet: 0,
        purchasesNet: 0,
        repairValue: 0,
        totalCost: 0,
        profit: 0,
        avgPrice: 0,
        txCount: 0,
        byCurrency: createEmptyNativeCurrencyMap(),
        refs: new Set<string>(),
      };
      cur.refs.add(r.refNo);
      cur.txCount = cur.refs.size;
      cur.qtyIn = Number((cur.qtyIn + r.qtyIn).toFixed(2));
      cur.qtyOut = Number((cur.qtyOut + r.qtyOut).toFixed(2));
      cur.qtyTotalCount = Number((cur.qtyIn + cur.qtyOut).toFixed(2));
      cur.netQty = Number((cur.qtyIn - cur.qtyOut).toFixed(2));
      accumulateRowIntoByCurrency(cur.byCurrency, r, true);

      if (r.txKind === 'sale') {
        cur.salesNet = Number((cur.salesNet + r.totalBase).toFixed(2));
        cur.totalCost = Number((cur.totalCost + r.costBase).toFixed(2));
        cur.profit = Number((cur.profit + r.profitBase).toFixed(2));
      } else if (r.txKind === 'sale_return') {
        cur.salesNet = Number((cur.salesNet - r.totalBase).toFixed(2));
        cur.totalCost = Number((cur.totalCost - r.costBase).toFixed(2));
        cur.profit = Number((cur.profit + r.profitBase).toFixed(2));
      } else if (r.txKind === 'purchase') {
        cur.purchasesNet = Number((cur.purchasesNet + r.totalBase).toFixed(2));
      } else if (r.txKind === 'purchase_return') {
        cur.purchasesNet = Number((cur.purchasesNet - r.totalBase).toFixed(2));
      } else if (r.txKind === 'repair') {
        cur.repairValue = Number((cur.repairValue + r.totalBase).toFixed(2));
        cur.totalCost = Number((cur.totalCost + r.costBase).toFixed(2));
        cur.profit = Number((cur.profit + r.profitBase).toFixed(2));
      }

      const activeQty = cur.qtyOut > 0 ? cur.qtyOut : cur.qtyIn;
      const activeVal = cur.salesNet > 0 ? cur.salesNet : cur.purchasesNet > 0 ? cur.purchasesNet : cur.repairValue;
      cur.avgPrice = activeQty > 0 ? Number((Math.abs(activeVal) / activeQty).toFixed(2)) : 0;

      matrixMap.set(mKey, cur);
    }

    const itemPartyMatrix = Array.from(matrixMap.values())
      .map(({ refs: _r, ...rest }) => rest)
      .sort(
        (a, b) =>
          Math.max(Math.abs(b.salesNet), Math.abs(b.purchasesNet), b.repairValue) -
          Math.max(Math.abs(a.salesNet), Math.abs(a.purchasesNet), a.repairValue)
      );

    // Distinct Invoice Paid/Remaining Totals
    let totalPaid = 0;
    let totalRemaining = 0;
    if (isItemSliceActive) {
      for (const r of rows) {
        const sign = r.txKind === 'sale_return' || r.txKind === 'purchase_return' ? -1 : 1;
        totalPaid += sign * r.invoicePaidShareBase;
        totalRemaining += sign * r.invoiceRemShareBase;
      }
    } else {
      for (const c of ALL_CURRENCIES) {
        globalByCurrency[c].paidTotal = 0;
        globalByCurrency[c].remainingTotal = 0;
      }
      for (const inv of distinctInvoiceMap.values()) {
        const invCur: CurrencyCode =
          inv.currency && ALL_CURRENCIES.includes(inv.currency) ? inv.currency : currency;
        const invFx =
          invCur === currency
            ? 1
            : inv.exchangeRate && inv.exchangeRate > 0
            ? inv.exchangeRate
            : effectiveRates[invCur] || 1;
        const isCreditRet = isCreditReturnInvoice(inv);
        const pNative = isCreditRet ? 0 : Math.max(0, Number(inv.paidAmount) || 0);
        const tNative = Math.max(0, Number(inv.total) || 0);
        const rNative = isCreditRet
          ? tNative
          : inv.remainingAmount !== undefined
          ? Math.max(0, Number(inv.remainingAmount) || 0)
          : Number(Math.max(0, tNative - pNative).toFixed(2));
        const pBase = convertToBase(pNative, invFx);
        const rBase = convertToBase(rNative, invFx);
        const sign =
          inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return' ? -1 : 1;
        totalPaid += sign * pBase;
        totalRemaining += sign * rBase;
        globalByCurrency[invCur].paidTotal = Number(
          (globalByCurrency[invCur].paidTotal + sign * pNative).toFixed(2)
        );
        globalByCurrency[invCur].remainingTotal = Number(
          (globalByCurrency[invCur].remainingTotal + sign * rNative).toFixed(2)
        );
      }
    }

    const totalFilteredCurrentStock = Number(
      itemSummaries.reduce((sum, item) => sum + (Number(item.currentStock) || 0), 0).toFixed(2)
    );

    const activeFilterParts: string[] = [];
    if (unifiedScope !== 'all') {
      const scopeLabels: Record<UnifiedMovementScope, string> = {
        all: 'الكل',
        sales: 'المبيعات فقط',
        purchases: 'المشتريات فقط',
        returns: 'المرتجعات فقط',
        repairs: 'صرف الصيانة',
      };
      activeFilterParts.push(scopeLabels[unifiedScope]);
    }
    if (movementDateFrom || movementDateTo) {
      activeFilterParts.push(`${movementDateFrom || 'البداية'} ← ${movementDateTo || todayISO()}`);
    }
    if (selectedProduct) {
      activeFilterParts.push(`الصنف: ${selectedProduct.name}`);
    }
    if (unifiedProductCategory !== 'all') {
      activeFilterParts.push(`فئة الصنف: ${CATEGORY_LABELS[unifiedProductCategory]}`);
    }
    if (unifiedPartyId) {
      const p = partyById.get(unifiedPartyId);
      if (p) activeFilterParts.push(`الطرف: ${p.name}`);
    }
    if (unifiedPartyCategory !== 'all') {
      activeFilterParts.push(`فئة الطرف: ${unifiedPartyCategory}`);
    }
    if (unifiedCurrencyFilter !== 'ALL') {
      activeFilterParts.push(`العملة: ${CURRENCY_NAMES[unifiedCurrencyFilter]}`);
    }
    if (movementWarehouse !== 'all') {
      activeFilterParts.push(WAREHOUSE_LABELS[movementWarehouse]);
    }
    if (q) {
      activeFilterParts.push(`بحث: «${q}»`);
    }

    // Aggregation 4: Customer Sold & Returned Items (حركة كل صنف مباع ومرتجع للعميل)
    const buildCustomerSoldItems = (sourceRows: UnifiedMovementRow[]): CustomerSoldItemRow[] => {
      const soldMap = new Map<
        string,
        CustomerSoldItemRow & { salePrices: Set<number>; returnPrices: Set<number> }
      >();
      for (const r of sourceRows) {
        if (r.txKind !== 'sale' && r.txKind !== 'sale_return') continue;
        const cKey = `${r.partyKey}__${r.productId}__${r.currency}`;
        const cur = soldMap.get(cKey) || {
          key: cKey,
          productId: r.productId,
          productName: r.productName,
          sku: r.sku,
          partyId: r.partyId,
          partyKey: r.partyKey,
          partyName: r.partyName,
          partyCategory: r.partyCategory,
          currency: r.currency,
          saleQty: 0,
          saleTotalNative: 0,
          avgSalePriceNative: 0,
          salePriceCount: 0,
          returnQty: 0,
          returnTotalNative: 0,
          avgReturnPriceNative: 0,
          returnPriceCount: 0,
          netQty: 0,
          netTotalNative: 0,
          lastDate: r.date,
          salePrices: new Set<number>(),
          returnPrices: new Set<number>(),
        };
        if (r.date > cur.lastDate) cur.lastDate = r.date;
        if (r.txKind === 'sale') {
          cur.saleQty = Number((cur.saleQty + r.qty).toFixed(2));
          cur.saleTotalNative = Number((cur.saleTotalNative + r.totalNative).toFixed(2));
          cur.salePrices.add(Number(r.unitPriceNative.toFixed(2)));
        } else {
          cur.returnQty = Number((cur.returnQty + r.qty).toFixed(2));
          cur.returnTotalNative = Number((cur.returnTotalNative + r.totalNative).toFixed(2));
          cur.returnPrices.add(Number(r.unitPriceNative.toFixed(2)));
        }
        cur.salePriceCount = cur.salePrices.size;
        cur.returnPriceCount = cur.returnPrices.size;
        cur.avgSalePriceNative =
          cur.saleQty > 0 ? Number((cur.saleTotalNative / cur.saleQty).toFixed(2)) : 0;
        cur.avgReturnPriceNative =
          cur.returnQty > 0 ? Number((cur.returnTotalNative / cur.returnQty).toFixed(2)) : 0;
        cur.netQty = Number((cur.saleQty - cur.returnQty).toFixed(2));
        cur.netTotalNative = Number((cur.saleTotalNative - cur.returnTotalNative).toFixed(2));
        soldMap.set(cKey, cur);
      }
      return Array.from(soldMap.values())
        .map(({ salePrices: _sp, returnPrices: _rp, ...rest }) => rest)
        .sort((a, b) => b.saleTotalNative - a.saleTotalNative || b.netQty - a.netQty);
    };

    const customerSoldItems = buildCustomerSoldItems(rows);

    return {
      rows,
      itemSummaries,
      partySummaries,
      categorySummaries,
      itemPartyMatrix,
      customerSoldItems,
      selectedProduct,
      isTrueStockLedger,
      openingBalanceAtStart,
      closingBalanceAtEnd: running,
      activeFilterLabel:
        activeFilterParts.length > 0 ? activeFilterParts.join(' · ') : 'كامل الحركات بدون تصفية',
      hasActiveFilter: activeFilterParts.length > 0,
      totals: {
        movementCount: rows.length,
        invoiceCount: distinctInvoiceMap.size,
        itemCount: itemSummaries.length,
        totalFilteredCurrentStock,
        totalQtyIn: Number(totalQtyIn.toFixed(2)),
        totalQtyOut: Number(totalQtyOut.toFixed(2)),
        totalQtyPurchased: Number(totalQtyPurchased.toFixed(2)),
        totalQtyPurchaseReturn: Number(totalQtyPurchaseReturn.toFixed(2)),
        totalQtySold: Number(totalQtySold.toFixed(2)),
        totalQtySaleReturn: Number(totalQtySaleReturn.toFixed(2)),
        totalQtyRepairOut: Number(totalQtyRepairOut.toFixed(2)),
        totalQtyAll,
        netQtyDelta,
        totalSalesGross: Number(totalSalesGross.toFixed(2)),
        totalSaleReturns: Number(totalSaleReturns.toFixed(2)),
        totalSalesNet,
        totalPurchasesGross: Number(totalPurchasesGross.toFixed(2)),
        totalPurchaseReturns: Number(totalPurchaseReturns.toFixed(2)),
        totalPurchasesNet,
        totalRepairOutValue: Number(totalRepairOutValue.toFixed(2)),
        totalFilterNetFlowBase,
        totalSalesCost: Number(totalSalesCost.toFixed(2)),
        totalProfit: Number(totalProfit.toFixed(2)),
        profitMarginPct,
        totalPaid: Number(totalPaid.toFixed(2)),
        totalRemaining: Number(totalRemaining.toFixed(2)),
        byCurrency: globalByCurrency,
      },
    };
  }, [
    invoices,
    repairs,
    parties,
    currency,
    effectiveRates,
    unifiedScope,
    selectedProductId,
    unifiedPartyId,
    unifiedPartyCategory,
    unifiedProductCategory,
    movementWarehouse,
    unifiedCurrencyFilter,
    movementDateFrom,
    movementDateTo,
    deferredUnifiedSearch,
    partyById,
    partyByName,
    productById,
  ]);

  // ---------------------------------------------------------------------------
  // 5) Daily Summary & Currency Analytics
  // ---------------------------------------------------------------------------
  const dailySummary = useMemo(() => {
    const dayVouchers = vouchers.filter((v) => isVoucherActive(v) && v.date === dailyDate);
    const dayInvoices = invoices.filter((i) => isInvoiceActive(i) && i.date === dailyDate);
    const dayRepairsDelivered = repairs.filter(
      (r) => isRepairActive(r) && (r.deliveredAt || '').startsWith(dailyDate)
    );
    const cashboxCents = { main: 0, maintenance: 0, bank: 0 };
    for (const v of dayVouchers) {
      for (const l of v.lines) {
        const deltaCents = toCents(l.debit) - toCents(l.credit);
        if (l.accountCode === '1101') cashboxCents.main += deltaCents;
        else if (l.accountCode === '1102') cashboxCents.maintenance += deltaCents;
        else if (
          l.accountCode === '1103' ||
          ['1104', '1105', '1106', '1107', '1108', '1109', '1110'].includes(l.accountCode)
        ) {
          cashboxCents.bank += deltaCents;
        }
      }
    }
    return {
      dayVouchers,
      dayInvoices,
      dayRepairsDelivered,
      cashboxTotals: {
        main: fromCents(cashboxCents.main),
        maintenance: fromCents(cashboxCents.maintenance),
        bank: fromCents(cashboxCents.bank),
      },
    };
  }, [vouchers, invoices, repairs, dailyDate]);

  const currencyAnalytics = useMemo(() => {
    const groups = new Map<
      CurrencyCode,
      {
        code: CurrencyCode;
        count: number;
        totalOriginalCents: number;
        totalBaseCents: number;
        rateSum: number;
      }
    >();

    for (const inv of invoices) {
      if (!isInvoiceActive(inv)) continue;
      const fx =
        Number(inv.exchangeRateAtTime) > 0
          ? Number(inv.exchangeRateAtTime)
          : inv.exchangeRate && inv.exchangeRate > 0
          ? inv.exchangeRate
          : 1;
      const invTotal = Number(inv.total) || 0;
      const invCur: CurrencyCode = ALL_CURRENCIES.includes(inv.currency) ? inv.currency : currency;
      const baseEq = convertToBase(invTotal, fx);
      const cur = groups.get(invCur) || {
        code: invCur,
        count: 0,
        totalOriginalCents: 0,
        totalBaseCents: 0,
        rateSum: 0,
      };
      cur.count += 1;
      cur.totalOriginalCents += toCents(invTotal);
      cur.totalBaseCents += toCents(baseEq);
      cur.rateSum += fx;
      groups.set(invCur, cur);
    }

    return Array.from(groups.values()).map((g) => ({
      code: g.code,
      count: g.count,
      totalOriginal: fromCents(g.totalOriginalCents),
      totalBase: fromCents(g.totalBaseCents),
      rateSum: g.rateSum,
      avgRate: g.count > 0 ? Number((g.rateSum / g.count).toFixed(4)) : 1,
    }));
  }, [invoices, currency]);

  // ---------------------------------------------------------------------------
  // CSV Export Dispatch per Active Tab
  // ---------------------------------------------------------------------------
  const handleExportCurrent = () => {
    if (reportTab === 'item_movement') {
      if (unifiedViewMode === 'summary_by_item') {
        exportToCsv(
          `AMH-UnifiedMovement-ByItem-${todayISO()}.csv`,
          [
            'الصنف',
            'SKU',
            'الرصيد الحالي',
            'كمية مشتراة',
            'مرتجع شراء',
            'كمية مباعة',
            'مرتجع بيع',
            'صرف صيانة',
            'صافي الفلتر (كمية)',
            `صافي المشتريات (${currency})`,
            `صافي المبيعات (${currency})`,
            `صافي الفلتر المالي (${currency})`,
          ],
          unifiedReport.itemSummaries.map((r) => [
            r.productName,
            r.sku,
            r.currentStock,
            r.qtyPurchased,
            r.qtyPurchaseReturn,
            r.qtySold,
            r.qtySaleReturn,
            r.qtyRepairOut,
            r.netQtyDelta,
            r.netPurchasesValue,
            r.netSalesValue,
            Number((r.netSalesValue + r.repairValue - r.netPurchasesValue).toFixed(2)),
          ])
        );
        return;
      }

      if (unifiedViewMode === 'customer_sold_items') {
        exportToCsv(
          `AMH-Customer-SoldItems-${todayISO()}.csv`,
          [
            'اسم الصنف',
            'SKU',
            'العميل',
            'التصنيف',
            'العملة',
            'سعر البيع',
            'العدد (بيع)',
            'سعر المرتجع',
            'العدد (مرتجع)',
            'صافي العدد',
            'صافي القيمة',
            'آخر تاريخ',
          ],
          unifiedReport.customerSoldItems.map((r) => [
            r.productName,
            r.sku,
            r.partyName,
            r.partyCategory,
            r.currency,
            r.saleQty > 0 ? r.avgSalePriceNative : 0,
            r.saleQty,
            r.returnQty > 0 ? r.avgReturnPriceNative : 0,
            r.returnQty,
            r.netQty,
            r.netTotalNative,
            r.lastDate,
          ])
        );
        return;
      }

      if (unifiedViewMode === 'summary_by_party' || unifiedViewMode === 'summary_by_category') {
        const list =
          unifiedViewMode === 'summary_by_category'
            ? unifiedReport.categorySummaries
            : unifiedReport.partySummaries;
        exportToCsv(
          `AMH-UnifiedMovement-${unifiedViewMode}-${todayISO()}.csv`,
          [
            unifiedViewMode === 'summary_by_category' ? 'التصنيف' : 'العميل / المورد',
            'التصنيف',
            'عدد الفواتير',
            'وارد (كمية)',
            'صادر (كمية)',
            `صافي المبيعات (${currency})`,
            `صافي المشتريات (${currency})`,
            `المدفوع/المحصل (${currency})`,
            `المتبقي (${currency})`,
          ],
          list.map((r) => [
            r.label,
            r.category,
            r.invoiceCount,
            r.qtyIn,
            r.qtyOut,
            r.salesNet,
            r.purchasesNet,
            r.paidTotal,
            r.remainingTotal,
          ])
        );
        return;
      }

      if (unifiedViewMode === 'summary_by_item_party') {
        exportToCsv(
          `AMH-UnifiedMovement-ByItemAndParty-${todayISO()}.csv`,
          [
            'الصنف',
            'SKU',
            'العميل / المورد',
            'التصنيف',
            'وارد',
            'صادر',
            'صافي الكمية',
            `متوسط السعر (${currency})`,
            `صافي المبيعات (${currency})`,
            `صافي المشتريات (${currency})`,
          ],
          unifiedReport.itemPartyMatrix.map((r) => [
            r.productName,
            r.sku,
            r.partyName,
            r.partyCategory,
            r.qtyIn,
            r.qtyOut,
            r.netQty,
            r.avgPrice,
            r.salesNet,
            r.purchasesNet,
          ])
        );
        return;
      }

      if (unifiedViewMode === 'overall_totals') {
        exportToCsv(
          `AMH-UnifiedMovement-OverallTotals-${todayISO()}.csv`,
          ['البند', `القيمة (${currency})`],
          [
            ['إجمالي المبيعات (قبل المرتجع)', unifiedReport.totals.totalSalesGross],
            ['مرتجعات المبيعات', unifiedReport.totals.totalSaleReturns],
            ['صافي المبيعات', unifiedReport.totals.totalSalesNet],
            ['إجمالي المشتريات (قبل المرتجع)', unifiedReport.totals.totalPurchasesGross],
            ['مرتجعات المشتريات', unifiedReport.totals.totalPurchaseReturns],
            ['صافي المشتريات', unifiedReport.totals.totalPurchasesNet],
            ['صرف قطع الغيار (الصيانة)', unifiedReport.totals.totalRepairOutValue],
            ['صافي الفلتر المالي (مبيعات + صيانة - مشتريات)', unifiedReport.totals.totalFilterNetFlowBase],
            ['إجمالي المحصل / المدفوع', unifiedReport.totals.totalPaid],
            ['إجمالي المتبقي', unifiedReport.totals.totalRemaining],
            ['كمية الوارد', unifiedReport.totals.totalQtyIn],
            ['كمية الصادر', unifiedReport.totals.totalQtyOut],
            ['صافي الفلتر (كمية)', unifiedReport.totals.netQtyDelta],
          ]
        );
        return;
      }

      exportToCsv(
        `AMH-ItemMovement-${todayISO()}.csv`,
        [
          'التاريخ',
          'المرجع',
          'نوع الحركة',
          'الصنف',
          'SKU',
          'المستودع',
          'العميل/المورد',
          'العملة الأصلية',
          'جمل العدد',
          'وارد',
          'صادر',
          'الرصيد التراكمي',
          'سعر الوحدة (بعملة الفاتورة)',
          'الإجمالي (بعملة الفاتورة)',
          `سعر الوحدة (${currency})`,
          `الإجمالي (${currency})`,
        ],
        unifiedReport.rows.map((r) => [
          r.date,
          r.refNo,
          r.movementLabel,
          r.productName,
          r.sku,
          WAREHOUSE_LABELS[r.warehouse],
          r.partyName,
          r.currency,
          r.qty,
          r.qtyIn,
          r.qtyOut,
          r.runningBalance,
          r.unitPriceNative,
          r.totalNative,
          r.unitPriceBase,
          r.totalBase,
        ])
      );
      return;
    }

    if (reportTab === 'currencies') {
      exportToCsv(
        `AMH-MultiCurrency-Report-${todayISO()}.csv`,
        [
          'رقم الفاتورة',
          'التاريخ',
          'النوع',
          'الطرف',
          'العملة',
          'سعر الصرف المطبق',
          'الإجمالي بعملة الفاتورة',
          `المعادل بالعملة الأساسية (${currency})`,
        ],
        invoices
          .filter(
            (inv) =>
              inv &&
              (inv as { isDeleted?: boolean }).isDeleted !== true &&
              inv.status !== 'cancelled'
          )
          .map((inv) => {
            const fx = inv.exchangeRate && inv.exchangeRate > 0 ? inv.exchangeRate : 1;
            return [
              inv.invoiceNo,
              inv.date,
              INVOICE_TYPE_LABELS[inv.invoiceType],
              inv.partyName,
              inv.currency,
              fx,
              inv.total,
              convertToBase(inv.total, fx),
            ];
          })
      );
      return;
    }

    exportToCsv(
      `AMH-TrialBalance-${todayISO()}.csv`,
      ['رقم الحساب', 'اسم الحساب', 'التصنيف', 'مدين', 'دائن'],
      financials.trialRows.map((r) => [
        r.code,
        r.name,
        ACCOUNT_TYPE_LABELS[r.type],
        r.debit,
        r.credit,
      ])
    );
  };

  const [pdfExporting, setPdfExporting] = useState(false);

  const handleDownloadPdfCurrent = async () => {
    setPdfExporting(true);
    try {
      const today = todayISO();
      if (reportTab === 'item_movement') {
        if (unifiedViewMode === 'summary_by_item') {
          await downloadTableReportPdf(
            {
              title: 'حركة الأصناف الشاملة — ملخص حسب الصنف',
              subtitle: `إجمالي الأصناف: ${unifiedReport.itemSummaries.length}`,
              filename: `حركة-الاصناف-ملخص-${today}.pdf`,
              orientation: 'landscape',
              summaryCards: [
                { label: 'كمية الوارد', value: String(unifiedReport.totals.totalQtyIn), tone: 'info' },
                { label: 'كمية الصادر', value: String(unifiedReport.totals.totalQtyOut), tone: 'neutral' },
                { label: 'صافي الفلتر (كمية)', value: String(unifiedReport.totals.netQtyDelta), tone: 'gold' },
                { label: 'صافي الفلتر المالي', value: formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency), tone: 'positive' },
              ],
              columns: [
                { label: 'الصنف', width: 2.4, align: 'right', tone: 'bold' },
                { label: 'SKU', width: 1.0, align: 'center', mono: true },
                { label: 'الرصيد', width: 0.7, align: 'center', mono: true },
                { label: 'مشتريات', width: 0.7, align: 'center', mono: true },
                { label: 'مرتجع شراء', width: 0.7, align: 'center', mono: true },
                { label: 'مبيعات', width: 0.7, align: 'center', mono: true },
                { label: 'مرتجع بيع', width: 0.7, align: 'center', mono: true },
                { label: 'صيانة', width: 0.6, align: 'center', mono: true },
                { label: 'صافي الكمية', width: 0.8, align: 'center', mono: true, tone: 'bold' },
                { label: `صافي المبيعات (${currency})`, width: 1.2, align: 'left', mono: true, tone: 'credit' },
                { label: `صافي الفلتر (${currency})`, width: 1.2, align: 'left', mono: true, tone: 'bold' },
              ],
              rows: unifiedReport.itemSummaries.map((r) => [
                r.productName,
                r.sku,
                r.currentStock,
                r.qtyPurchased,
                r.qtyPurchaseReturn,
                r.qtySold,
                r.qtySaleReturn,
                r.qtyRepairOut,
                r.netQtyDelta,
                formatMoney(r.netSalesValue, currency),
                formatMoney(Number((r.netSalesValue + r.repairValue - r.netPurchasesValue).toFixed(2)), currency),
              ]),
            },
            settings
          );
          return;
        }
        if (unifiedViewMode === 'customer_sold_items') {
          await downloadTableReportPdf(
            {
              title: 'الأصناف المباعة للعملاء مع المرتجعات',
              subtitle: `عدد السطور: ${unifiedReport.customerSoldItems.length}`,
              filename: `اصناف-العملاء-والمرتجعات-${today}.pdf`,
              orientation: 'landscape',
              columns: [
                { label: 'اسم الصنف', width: 2.3, align: 'right', tone: 'bold' },
                { label: 'العميل', width: 1.7, align: 'right' },
                { label: 'العملة', width: 0.7, align: 'center', mono: true },
                { label: 'سعر البيع', width: 1.0, align: 'left', mono: true },
                { label: 'عدد البيع', width: 0.7, align: 'center', mono: true },
                { label: 'سعر المرتجع', width: 1.0, align: 'left', mono: true },
                { label: 'عدد المرتجع', width: 0.7, align: 'center', mono: true },
                { label: 'صافي العدد', width: 0.8, align: 'center', mono: true, tone: 'bold' },
                { label: 'صافي القيمة', width: 1.1, align: 'left', mono: true, tone: 'credit' },
              ],
              rows: unifiedReport.customerSoldItems.map((r) => [
                r.productName,
                r.partyName,
                r.currency,
                r.saleQty > 0 ? formatMoney(r.avgSalePriceNative, r.currency) : '—',
                r.saleQty,
                r.returnQty > 0 ? formatMoney(r.avgReturnPriceNative, r.currency) : '—',
                r.returnQty,
                r.netQty,
                formatMoney(r.netTotalNative, r.currency),
              ]),
            },
            settings
          );
          return;
        }
        if (unifiedViewMode === 'summary_by_party' || unifiedViewMode === 'summary_by_category') {
          const list =
            unifiedViewMode === 'summary_by_category'
              ? unifiedReport.categorySummaries
              : unifiedReport.partySummaries;
          await downloadTableReportPdf(
            {
              title: unifiedViewMode === 'summary_by_category' ? 'ملخص الحركة حسب التصنيف' : 'ملخص الحركة حسب العميل والمورد',
              filename: `حركة-ملخص-${unifiedViewMode}-${today}.pdf`,
              orientation: 'landscape',
              columns: [
                { label: unifiedViewMode === 'summary_by_category' ? 'التصنيف' : 'العميل / المورد', width: 2.2, align: 'right', tone: 'bold' },
                { label: 'الفواتير', width: 0.8, align: 'center', mono: true },
                { label: 'وارد', width: 0.8, align: 'center', mono: true },
                { label: 'صادر', width: 0.8, align: 'center', mono: true },
                { label: `صافي المبيعات (${currency})`, width: 1.2, align: 'left', mono: true, tone: 'credit' },
                { label: `صافي المشتريات (${currency})`, width: 1.2, align: 'left', mono: true, tone: 'debit' },
                { label: `المدفوع (${currency})`, width: 1.1, align: 'left', mono: true },
                { label: `المتبقي (${currency})`, width: 1.1, align: 'left', mono: true, tone: 'bold' },
              ],
              rows: list.map((r) => [
                r.label,
                r.invoiceCount,
                r.qtyIn,
                r.qtyOut,
                formatMoney(r.salesNet, currency),
                formatMoney(r.purchasesNet, currency),
                formatMoney(r.paidTotal, currency),
                formatMoney(r.remainingTotal, currency),
              ]),
            },
            settings
          );
          return;
        }
        if (unifiedViewMode === 'summary_by_item_party') {
          await downloadTableReportPdf(
            {
              title: 'مصفوفة حركة الأصناف × العملاء والموردين',
              filename: `مصفوفة-اصناف-عملاء-${today}.pdf`,
              orientation: 'landscape',
              columns: [
                { label: 'الصنف', width: 2.2, align: 'right', tone: 'bold' },
                { label: 'العميل / المورد', width: 1.8, align: 'right' },
                { label: 'وارد', width: 0.7, align: 'center', mono: true },
                { label: 'صادر', width: 0.7, align: 'center', mono: true },
                { label: 'الصافي', width: 0.7, align: 'center', mono: true, tone: 'bold' },
                { label: `متوسط السعر`, width: 1.1, align: 'left', mono: true },
                { label: `صافي المبيعات`, width: 1.2, align: 'left', mono: true, tone: 'credit' },
                { label: `صافي المشتريات`, width: 1.2, align: 'left', mono: true, tone: 'debit' },
              ],
              rows: unifiedReport.itemPartyMatrix.map((r) => [
                r.productName,
                r.partyName,
                r.qtyIn,
                r.qtyOut,
                r.netQty,
                formatMoney(r.avgPrice, currency),
                formatMoney(r.salesNet, currency),
                formatMoney(r.purchasesNet, currency),
              ]),
            },
            settings
          );
          return;
        }
        if (unifiedViewMode === 'overall_totals') {
          await downloadTableReportPdf(
            {
              title: 'الإجماليات الكلية لحركة الأصناف (صافي الفلتر)',
              filename: `اجماليات-حركة-الاصناف-${today}.pdf`,
              columns: [
                { label: 'البند', width: 2.6, align: 'right', tone: 'bold' },
                { label: `القيمة (${currency})`, width: 1.6, align: 'left', mono: true, tone: 'bold' },
              ],
              rows: [
                ['إجمالي المبيعات (قبل المرتجع)', formatMoney(unifiedReport.totals.totalSalesGross, currency)],
                ['مرتجعات المبيعات', formatMoney(unifiedReport.totals.totalSaleReturns, currency)],
                ['صافي المبيعات', formatMoney(unifiedReport.totals.totalSalesNet, currency)],
                ['إجمالي المشتريات (قبل المرتجع)', formatMoney(unifiedReport.totals.totalPurchasesGross, currency)],
                ['مرتجعات المشتريات', formatMoney(unifiedReport.totals.totalPurchaseReturns, currency)],
                ['صافي المشتريات', formatMoney(unifiedReport.totals.totalPurchasesNet, currency)],
                ['صرف قطع الغيار (الصيانة)', formatMoney(unifiedReport.totals.totalRepairOutValue, currency)],
                ['صافي الفلتر المالي (مبيعات + صيانة - مشتريات)', formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency)],
                ['إجمالي المحصل / المدفوع', formatMoney(unifiedReport.totals.totalPaid, currency)],
                ['إجمالي المتبقي', formatMoney(unifiedReport.totals.totalRemaining, currency)],
                ['كمية الوارد', String(unifiedReport.totals.totalQtyIn)],
                ['كمية الصادر', String(unifiedReport.totals.totalQtyOut)],
                ['صافي الفلتر (كمية)', String(unifiedReport.totals.netQtyDelta)],
              ],
            },
            settings
          );
          return;
        }
        await downloadTableReportPdf(
          {
            title: 'تقرير حركة الأصناف التفصيلي',
            subtitle: `عدد الحركات: ${unifiedReport.rows.length}`,
            filename: `حركة-الاصناف-تفصيلي-${today}.pdf`,
            orientation: 'landscape',
            summaryCards: [
              { label: 'إجمالي الوارد', value: String(unifiedReport.totals.totalQtyIn), tone: 'info' },
              { label: 'إجمالي الصادر', value: String(unifiedReport.totals.totalQtyOut), tone: 'neutral' },
              { label: 'صافي الفلتر (كمية)', value: String(unifiedReport.totals.netQtyDelta), tone: 'gold' },
              { label: 'صافي الفلتر المالي', value: formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency), tone: 'positive' },
            ],
            columns: [
              { label: 'التاريخ', width: 1.0, align: 'center', mono: true },
              { label: 'المرجع', width: 1.1, align: 'center', mono: true },
              { label: 'الحركة', width: 1.1, align: 'center' },
              { label: 'الصنف', width: 2.2, align: 'right', tone: 'bold' },
              { label: 'العميل/المورد', width: 1.5, align: 'right' },
              { label: 'وارد', width: 0.6, align: 'center', mono: true },
              { label: 'صادر', width: 0.6, align: 'center', mono: true },
              { label: 'الرصيد', width: 0.7, align: 'center', mono: true },
              { label: 'سعر الوحدة', width: 1.0, align: 'left', mono: true },
              { label: 'الإجمالي', width: 1.1, align: 'left', mono: true, tone: 'bold' },
            ],
            rows: unifiedReport.rows.map((r) => [
              r.date,
              r.refNo,
              r.movementLabel,
              r.productName,
              r.partyName,
              r.qtyIn || '',
              r.qtyOut || '',
              r.runningBalance,
              formatMoney(r.unitPriceNative, r.currency),
              formatMoney(r.totalNative, r.currency),
            ]),
          },
          settings
        );
        return;
      }

      if (reportTab === 'currencies') {
        await downloadTableReportPdf(
          {
            title: 'تقرير حركة العملات وأسعار الصرف',
            filename: `تقرير-العملات-${today}.pdf`,
            orientation: 'landscape',
            columns: [
              { label: 'رقم الفاتورة', width: 1.2, align: 'center', mono: true },
              { label: 'التاريخ', width: 1.0, align: 'center', mono: true },
              { label: 'النوع', width: 1.1, align: 'center' },
              { label: 'الطرف', width: 2.0, align: 'right' },
              { label: 'العملة', width: 0.7, align: 'center', mono: true },
              { label: 'سعر الصرف', width: 0.9, align: 'center', mono: true },
              { label: 'المبلغ الأصلي', width: 1.2, align: 'left', mono: true },
              { label: `المعادل (${currency})`, width: 1.2, align: 'left', mono: true, tone: 'bold' },
            ],
            rows: invoices
              .filter(
                (inv) =>
                  inv &&
                  (inv as { isDeleted?: boolean }).isDeleted !== true &&
                  inv.status !== 'cancelled'
              )
              .map((inv) => {
                const fx = inv.exchangeRate && inv.exchangeRate > 0 ? inv.exchangeRate : 1;
                return [
                  inv.invoiceNo,
                  inv.date,
                  INVOICE_TYPE_LABELS[inv.invoiceType],
                  inv.partyName,
                  inv.currency,
                  fx,
                  formatMoney(inv.total, inv.currency),
                  formatMoney(convertToBase(inv.total, fx), currency),
                ];
              }),
          },
          settings
        );
        return;
      }

      if (reportTab === 'income') {
        await downloadTableReportPdf(
          {
            title: 'قائمة الدخل والأرباح',
            filename: `قائمة-الدخل-${today}.pdf`,
            columns: [
              { label: 'البند المالي', width: 2.6, align: 'right', tone: 'bold' },
              { label: `القيمة (${currency})`, width: 1.6, align: 'left', mono: true, tone: 'bold' },
            ],
            rows: [
              ['إجمالي الإيرادات (مبيعات + أخرى)', formatMoney(financials.totalRevenue, currency)],
              ['إيرادات الصيانة', formatMoney(financials.maintRev, currency)],
              ['تكلفة قطع الصيانة', formatMoney(financials.maintPartsCost, currency)],
              ['إجمالي المصروفات التشغيلية', formatMoney(financials.totalExpense, currency)],
              ['صافي الربح التقديري', formatMoney(financials.netProfit, currency)],
            ],
          },
          settings
        );
        return;
      }

      // Default: Trial Balance / Balance Sheet / other tabs
      const sumDebit = financials.trialRows.reduce((s, r) => s + (r.debit || 0), 0);
      const sumCredit = financials.trialRows.reduce((s, r) => s + (r.credit || 0), 0);
      await downloadTableReportPdf(
        {
          title: activeReportTitle[reportTab] || 'ميزان المراجعة',
          subtitle: `العملة الأساسية: ${currency}`,
          filename: `تقرير-${reportTab}-${today}.pdf`,
          summaryCards: [
            { label: 'إجمالي المدين', value: formatMoney(sumDebit, currency), tone: 'info' },
            { label: 'إجمالي الدائن', value: formatMoney(sumCredit, currency), tone: 'positive' },
            { label: 'الفرق', value: formatMoney(Math.abs(sumDebit - sumCredit), currency), tone: Math.abs(sumDebit - sumCredit) < 0.05 ? 'positive' : 'negative' },
          ],
          columns: [
            { label: 'رقم الحساب', width: 1.1, align: 'center', mono: true },
            { label: 'اسم الحساب', width: 2.8, align: 'right', tone: 'bold' },
            { label: 'التصنيف', width: 1.1, align: 'center' },
            { label: 'مدين', width: 1.3, align: 'left', mono: true, tone: 'debit' },
            { label: 'دائن', width: 1.3, align: 'left', mono: true, tone: 'credit' },
          ],
          rows: financials.trialRows.map((r) => [
            r.code,
            r.name,
            ACCOUNT_TYPE_LABELS[r.type],
            r.debit > 0 ? formatMoney(r.debit, currency) : '—',
            r.credit > 0 ? formatMoney(r.credit, currency) : '—',
          ]),
          totalsRow: ['الإجمالي', '', '', formatMoney(sumDebit, currency), formatMoney(sumCredit, currency)],
        },
        settings
      );
    } finally {
      setPdfExporting(false);
    }
  };

  const activeReportTitle: Record<ReportTab, string> = {
    income: 'قائمة الدخل والأرباح',
    profit_analysis: 'تقرير أرباح الفواتير والأصناف (كريستال)',
    item_movement: 'تقرير حركة الصنف والمبيعات والمشتريات الشامل',
    items_summary: 'تقرير إجمالي حركات الأصناف (المبيوع / المرتجع / الصافي)',
    debt_aging: 'تقرير أعمار الديون (0–7 / 8–30 / 31–60 / +60 يوم)',
    stagnant_stock: 'تقرير الأصناف الراكدة (المواد غير النشطة)',
    cashbox_reconcile: 'محضر مطابقة الصندوق اليومي وإقفال الدرج',
    trial: 'ميزان المراجعة',
    balance: 'الميزانية العمومية',
    daily: 'تقرير إغلاق اليومية',
    currencies: 'تقرير حركة العملات وأسعار الصرف',
  };

  return (
    <div className="space-y-6 print-only-container amh-report-scope amh-executive-reports">
      {/* Executive Teal/Indigo A4 Print Header (Clearly distinct from Account Statement) */}
      <div className="hidden print:block border-2 border-teal-800 rounded-lg overflow-hidden mb-5">
        <div className="h-2.5 w-full bg-gradient-to-l from-teal-700 via-indigo-900 to-slate-900" />
        <div className="p-4 bg-teal-50/40">
          <div className="flex items-center justify-between gap-4 border-b-2 border-indigo-900 pb-3.5">
            <div>
              <div className="font-display text-2xl font-extrabold text-indigo-950">
                {settings.companyName}
              </div>
              {settings.companyAddress && (
                <div className="text-sm text-slate-700 mt-0.5">{settings.companyAddress}</div>
              )}
              {settings.companyPhone && (
                <div className="text-sm font-mono-num text-slate-700" dir="ltr">
                  {settings.companyPhone}
                </div>
              )}
            </div>
            <div className="text-center">
              <div className="font-display text-lg font-extrabold text-white px-5 py-1.5 bg-teal-800 border-2 border-indigo-950 rounded-md">
                {activeReportTitle[reportTab]}
              </div>
              <div className="text-xs text-indigo-950 mt-1.5 font-mono-num font-bold">
                تقرير تنفيذي مفصل · تاريخ الطباعة: {todayISO()} · العملة: {currency}
              </div>
            </div>
            {settings.companyLogo ? (
              <img
                src={settings.companyLogo}
                alt={settings.companyName}
                className="h-16 w-auto object-contain"
              />
            ) : (
              <div className="text-left text-xs font-bold text-teal-900 font-mono-num">
                AMH Executive Reports
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="no-print rounded-2xl bg-gradient-to-l from-slate-900 via-indigo-950 to-teal-900 text-white p-5 shadow-md border border-teal-500/30 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-500/20 border border-teal-400/30 text-[11px] font-bold text-teal-200 tracking-wide mb-2">
            منظومة التقارير التنفيذية المفصلة · {settings.companyName}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            التقارير المالية والمبيعات والمشتريات والأرباح
          </h1>
          <p className="text-sm text-indigo-100/85 mt-1">
            عرض منظم ومفصل للفواتير والأصناف والأسناد بلون وتنسيق مستقل ومميز عن كشف الحساب
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenSelfAudit && (
            <button
              type="button"
              onClick={onOpenSelfAudit}
              className="px-3.5 py-2 text-xs font-semibold bg-emerald-50/80 border border-emerald-200 text-emerald-800 rounded-xl hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>مدقق المطابقة الذاتي</span>
              {auditIssueCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono-num bg-amber-600 text-white rounded-md">
                  {auditIssueCount}
                </span>
              )}
            </button>
          )}
          {onOpenTrashBin && (
            <button
              type="button"
              onClick={onOpenTrashBin}
              className="px-3.5 py-2 text-xs font-semibold bg-slate-100/90 border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-200 flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>سلة المحذوفات</span>
              {trashCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono-num bg-slate-700 text-white rounded-md">
                  {trashCount}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            disabled={pdfExporting}
            onClick={() => void handleDownloadPdfCurrent()}
            className="px-3.5 py-2 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-xl flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
            title="تحميل التقرير الحالي كملف PDF"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{pdfExporting ? 'جارٍ التجهيز...' : 'تحميل PDF'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCurrent}
            className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>تصدير CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 text-xs font-bold bg-[#111214] hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/40 rounded-xl flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير A4</span>
          </button>
        </div>
      </div>

      {/* Slim Exchange Rates Reference Strip */}
      <div className="no-print bg-white border border-slate-200/90 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-slate-700 whitespace-nowrap flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D9B23B] inline-block" />
          <span>
            العملة الأساسية للتقارير:{' '}
            <strong className="font-mono-num text-slate-900">{currency}</strong>
          </span>
        </span>
        <div
          className="flex flex-wrap items-center gap-x-5 gap-y-1 text-slate-600 font-mono-num"
          dir="ltr"
        >
          {ALL_CURRENCIES.filter((c) => c !== currency).map((c) => (
            <span key={c}>
              1 {currency} = <strong className="text-slate-900">{effectiveRates[c]}</strong> {c}
            </span>
          ))}
        </div>
      </div>

      {/* Report Tabs */}
      <div className="no-print amh-seg-track amh-seg-scroll">
        {(
          [
            ['daily', 'التقرير اليومي الشامل (PDF + واتساب)'],
            ['items_summary', 'إجمالي الأصناف (مبيوع/مرتجع/صافي + Excel)'],
            ['debt_aging', 'أعمار الديون (0–7 / 8–30 / 31–60 / +60)'],
            ['item_movement', 'حركة الصنف الشامل (مبيعات / مشتريات / إجمالي / عملاء)'],
            ['profit_analysis', 'تقرير الأرباح الشامل (بكل العملات)'],
            ['stagnant_stock', 'الأصناف الراكدة'],
            ['cashbox_reconcile', 'مطابقة الصندوق اليومي'],
            ['income', 'قائمة الدخل'],
            ['trial', 'ميزان المراجعة'],
            ['balance', 'الميزانية العمومية'],
            ['currencies', 'تقرير العملات'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setReportTab(k)}
            className={`amh-seg-btn-base transition-colors ${
              reportTab === k ? 'amh-seg-btn-active' : 'amh-seg-btn'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {reportTab === 'items_summary' && (
        <ExecutiveItemSummaryPanel
          invoices={invoices}
          products={products}
          baseCurrency={currency}
        />
      )}

      {reportTab === 'debt_aging' && (
        <DebtAgingReportPanel
          parties={parties}
          invoices={invoices}
          settings={settings}
        />
      )}

      {/* Crystal Specialty Tabs */}
      {reportTab === 'profit_analysis' && (
        <ProfitAnalysisReport
          invoices={invoices}
          products={products}
          repairs={repairs}
          vouchers={vouchers}
          accounts={accounts}
          parties={parties}
          settings={settings}
          dateFrom={profitDateFrom}
          dateTo={profitDateTo}
          onDateFromChange={setProfitDateFrom}
          onDateToChange={setProfitDateTo}
          onOpenInvoice={(inv) => setViewingDoc({ kind: 'invoice', invoice: inv })}
          onOpenRepair={(rep) => setViewingDoc({ kind: 'repair', repair: rep })}
        />
      )}

      {reportTab === 'stagnant_stock' && (
        <StagnantStockReport
          products={products}
          invoices={invoices}
          settings={settings}
          daysThreshold={stagnantDays}
          onDaysThresholdChange={setStagnantDays}
        />
      )}

      {reportTab === 'cashbox_reconcile' && (
        <CashboxReconciliationReport
          accounts={accounts}
          vouchers={vouchers}
          invoices={invoices}
          repairs={repairs}
          settings={settings}
          selectedDate={dailyDate}
          onDateChange={setDailyDate}
          onOpenVoucher={(v) => setViewingDoc({ kind: 'voucher', voucher: v })}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB: Unified Item Movement + Sales + Purchases + Totals Report        */}
      {/* ===================================================================== */}
      {reportTab === 'item_movement' && (
        <div className="space-y-5">
          {/* Unified Multi-Filter Control Console */}
          <div className="no-print bg-white border border-slate-200/90 rounded-2xl overflow-hidden text-xs">
            {/* Row 1: Transaction Scope + Quick Actions */}
            <div className="px-4 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                  <Filter className="w-3.5 h-3.5 text-[#B3861B]" />
                  <span>نطاق الحركة:</span>
                </span>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 rounded-xl">
                  {(
                    [
                      ['all', 'حركة شاملة (الكل)'],
                      ['sales', 'المبيعات فقط'],
                      ['purchases', 'المشتريات فقط'],
                      ['returns', 'المرتجعات'],
                      ['repairs', 'صرف الصيانة'],
                    ] as const
                  ).map(([scopeKey, scopeLabel]) => (
                    <button
                      key={scopeKey}
                      type="button"
                      onClick={() => {
                        setUnifiedScope(scopeKey);
                        setExpandedUnifiedKey(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        unifiedScope === scopeKey
                          ? 'bg-[#111214] text-[#F4D87B]'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {scopeLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setMovementPrintModal({
                      mode:
                        unifiedViewMode === 'detailed_ledger'
                          ? 'current_ledger'
                          : 'customer_sold_items',
                      partyId: unifiedPartyId || undefined,
                    })
                  }
                  className="px-3 py-1.5 text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-950 border border-[#D9B23B]/55 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-[#B3861B]" />
                  <span>خيار طباعة الحركة</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUnifiedScope('all');
                    setUnifiedViewMode('detailed_ledger');
                    setSelectedProductId('');
                    setUnifiedPartyId('');
                    setUnifiedPartyCategory('all');
                    setUnifiedProductCategory('all');
                    setMovementWarehouse('all');
                    setUnifiedCurrencyFilter('ALL');
                    setMovementDateFrom('');
                    setMovementDateTo('');
                    setUnifiedSearch('');
                    setExpandedUnifiedKey(null);
                  }}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>إعادة ضبط</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCfDateFrom(movementDateFrom);
                    setCfDateTo(movementDateTo);
                    setCfProductCat(unifiedProductCategory);
                    setCfPartyId(unifiedPartyId);
                    setCfPartyCat(unifiedPartyCategory);
                    setCfGroupByCustomer(
                      unifiedViewMode === 'summary_by_party' || unifiedViewMode !== 'summary_by_category'
                    );
                    setCfGroupByCategory(unifiedViewMode === 'summary_by_category');
                    setCustomerTotalsFilterOpen(true);
                  }}
                  className="px-3 py-1.5 text-[11px] font-bold bg-[#111214] hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/35 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Filter className="w-3 h-3" />
                  <span>تجميع حسب العميل</span>
                </button>
              </div>
            </div>

            {/* Row 2: Grouping / View Modes */}
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center gap-2 bg-slate-50/50">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                <Layers className="w-3.5 h-3.5 text-[#B3861B]" />
                <span>عرض التقرير:</span>
              </span>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 rounded-xl">
                {(
                  [
                    ['detailed_ledger', 'حركة الصنف التفصيلية'],
                    ['overall_totals', 'حسب الإجمالي العام'],
                    ['summary_by_item', 'حسب الصنف (الأصناف)'],
                    ['customer_sold_items', 'أصناف العميل (بيع ومرتجع)'],
                    ['summary_by_party', 'حسب العميل / المورد'],
                    ['summary_by_item_party', 'الصنف × العميل/المورد'],
                    ['summary_by_category', 'حسب التصنيف'],
                  ] as const
                ).map(([vKey, vLabel]) => (
                  <button
                    key={vKey}
                    type="button"
                    onClick={() => {
                      setUnifiedViewMode(vKey);
                      setExpandedUnifiedKey(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      unifiedViewMode === vKey
                        ? 'bg-white text-slate-900 border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {vLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* Row 3: Clean Date Range Filter Strip */}
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs pb-2">
                  <Calendar className="w-4 h-4 text-[#B3861B]" />
                  <span>الفترة:</span>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    من تاريخ
                  </label>
                  <input
                    type="date"
                    value={movementDateFrom}
                    onChange={(e) => setMovementDateFrom(e.target.value)}
                    className="h-9 px-3 font-mono-num bg-white border border-slate-200 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    إلى تاريخ
                  </label>
                  <input
                    type="date"
                    value={movementDateTo}
                    onChange={(e) => setMovementDateTo(e.target.value)}
                    className="h-9 px-3 font-mono-num bg-white border border-slate-200 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const t = todayISO();
                    setMovementDateFrom(t);
                    setMovementDateTo(t);
                  }}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-slate-50 border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  اليوم
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    const past7 = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
                    setMovementDateFrom(past7);
                    setMovementDateTo(todayISO());
                  }}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-slate-50 border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  آخر 7 أيام
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const t = todayISO();
                    setMovementDateFrom(`${t.slice(0, 8)}01`);
                    setMovementDateTo(t);
                  }}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-slate-50 border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  هذا الشهر
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMovementDateFrom('');
                    setMovementDateTo('');
                  }}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  كل التواريخ
                </button>
              </div>
            </div>

            {/* Row 4 & 5: Multi-Criteria Search & Select Filters */}
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                <div className="lg:col-span-4">
                  <label className="block font-medium text-slate-600 mb-1">الصنف</label>
                  <SearchableSelect
                    options={productOptions}
                    value={selectedProductId}
                    onChange={setSelectedProductId}
                    emptyOptionLabel="جميع الأصناف"
                    placeholder="جميع الأصناف..."
                    searchPlaceholder="ابحث باسم الصنف، SKU، أو الباركود..."
                  />
                </div>

                <div className="lg:col-span-4">
                  <label className="block font-medium text-slate-600 mb-1">
                    {unifiedScope === 'sales'
                      ? 'العميل'
                      : unifiedScope === 'purchases'
                      ? 'المورد'
                      : 'العميل / المورد'}
                  </label>
                  <SearchableSelect
                    options={partyFilterOptions}
                    value={unifiedPartyId}
                    onChange={setUnifiedPartyId}
                    emptyOptionLabel="جميع العملاء والموردين"
                    placeholder="الكل..."
                    searchPlaceholder="ابحث باسم العميل أو المورد أو الهاتف..."
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">فئة العميل / المورد</label>
                  <select
                    value={unifiedPartyCategory}
                    onChange={(e) => setUnifiedPartyCategory(e.target.value)}
                    className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="all">كل الفئات</option>
                    {allPartyCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">فلتر العملة</label>
                  <select
                    value={unifiedCurrencyFilter}
                    onChange={(e) =>
                      setUnifiedCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)
                    }
                    className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg font-semibold"
                  >
                    <option value="ALL">كل العملات (USD / YER / SAR)</option>
                    <option value="USD">دولار أمريكي (USD $)</option>
                    <option value="YER">ريال يمني (YER ر.ي)</option>
                    <option value="SAR">ريال سعودي (SAR ر.س)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
                <div className="lg:col-span-6 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={unifiedSearch}
                    onChange={(e) => setUnifiedSearch(e.target.value)}
                    placeholder="بحث شامل: رقم فاتورة، IMEI، صنف، عميل، مورد..."
                    className="w-full h-9 pr-9 pl-3 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white"
                  />
                </div>

                <div className="lg:col-span-3">
                  <select
                    value={unifiedProductCategory}
                    onChange={(e) =>
                      setUnifiedProductCategory(e.target.value as 'all' | ProductCategory)
                    }
                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="all">جميع تصنيفات الأصناف</option>
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        تصنيف: {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-3">
                  <select
                    value={movementWarehouse}
                    onChange={(e) => setMovementWarehouse(e.target.value as 'all' | WarehouseCode)}
                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="all">جميع المستودعات</option>
                    {Object.entries(WAREHOUSE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Active Filter Scope Readout Line */}
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <div>
                  <span className="font-bold text-slate-700">نطاق الفلتر النشط: </span>
                  <span>{unifiedReport.activeFilterLabel}</span>
                </div>
                <div className="font-mono-num font-bold text-slate-700">
                  {unifiedReport.totals.itemCount} صنف · {unifiedReport.totals.invoiceCount} فاتورة ·{' '}
                  {unifiedReport.totals.movementCount} حركة
                </div>
              </div>
            </div>
          </div>

          {/* OBSIDIAN & GOLD EXECUTIVE SUMMARY BAR — Filtered Net (صافي الفلتر) & Unmixed Currencies */}
          <div className="bg-[#111214] text-white border border-[#D9B23B]/35 rounded-2xl overflow-hidden">
            <div className="px-5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="font-bold text-[#F4D87B] flex items-center gap-2">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>ملخص صافي الفلتر والكميات والعملات المستقلة</span>
              </div>
              <div className="font-mono-num text-slate-300">
                الفواتير:{' '}
                <strong className="text-white">{unifiedReport.totals.invoiceCount}</strong> · الحركات:{' '}
                <strong className="text-white">{unifiedReport.totals.movementCount}</strong> ·{' '}
                {unifiedReport.activeFilterLabel}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-white/10">
              {/* Column 1: Quantities & Net Filter Qty */}
              <div className="p-4 flex flex-col justify-between">
                <div className="text-[11px] text-slate-300 font-semibold">
                  جمل العدد وصافي الكمية (الفلتر)
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <div className="font-mono-num text-2xl font-extrabold text-white" dir="ltr">
                    {unifiedReport.totals.totalQtyAll}
                    <span className="text-xs font-normal text-slate-400 mr-1">قطعة</span>
                  </div>
                  <div
                    className={`font-mono-num text-sm font-extrabold ${
                      unifiedReport.totals.netQtyDelta >= 0 ? 'text-emerald-300' : 'text-[#F4D87B]'
                    }`}
                    dir="ltr"
                  >
                    صافي الفلتر:{' '}
                    {unifiedReport.totals.netQtyDelta > 0
                      ? `+${unifiedReport.totals.netQtyDelta}`
                      : unifiedReport.totals.netQtyDelta}
                  </div>
                </div>
                <div className="text-[11px] font-mono-num text-slate-300 mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span className="text-emerald-300">وارد: +{unifiedReport.totals.totalQtyIn}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-amber-300">صادر: -{unifiedReport.totals.totalQtyOut}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-300">{unifiedReport.totals.itemCount} صنف</span>
                </div>
              </div>

              {/* Columns 2-4: USD / YER / SAR Unmixed + Net Filter Financial Flow */}
              {(['USD', 'YER', 'SAR'] as CurrencyCode[]).map((curCode) => {
                const slice = unifiedReport.totals.byCurrency[curCode];
                return (
                  <div key={curCode} className="p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-200">
                        {CURRENCY_NAMES[curCode]} ({curCode})
                      </span>
                      <span className="text-[10px] font-mono-num text-slate-400">
                        {slice.txCount} حركة
                      </span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs font-mono-num" dir="ltr">
                      <div className="flex justify-between">
                        <span className="text-slate-400 text-[11px]">صافي المبيعات:</span>
                        <span className="font-bold text-sky-300">
                          {formatMoney(slice.salesNet, curCode)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400 text-[11px]">صافي المشتريات:</span>
                        <span className="font-bold text-amber-300">
                          {formatMoney(slice.purchasesNet, curCode)}
                        </span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-white/10">
                        <span className="text-[#F4D87B] text-[11px] font-bold">صافي الفلتر:</span>
                        <span
                          className={`font-extrabold ${
                            slice.netFilterBalance >= 0 ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {slice.netFilterBalance > 0 ? '+' : ''}
                          {formatMoney(slice.netFilterBalance, curCode)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Clean Executive KPI Strip (Single-Elevation Cards + Dedicated صافي الفلتر Card) */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
              <div className="text-[11px] font-medium text-slate-500">صافي المبيعات (بعملتها)</div>
              <div className="mt-1.5 text-xs font-bold text-sky-800">
                {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesNet')}
              </div>
              <div className="text-[10px] text-slate-400 mt-1.5 font-mono-num">
                المعادل: {formatMoney(unifiedReport.totals.totalSalesNet, currency)}
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
              <div className="text-[11px] font-medium text-slate-500">صافي المشتريات (بعملتها)</div>
              <div className="mt-1.5 text-xs font-bold text-amber-800">
                {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'purchasesNet')}
              </div>
              <div className="text-[10px] text-slate-400 mt-1.5 font-mono-num">
                المعادل: {formatMoney(unifiedReport.totals.totalPurchasesNet, currency)}
              </div>
            </div>

            <div className="bg-amber-50/45 border border-[#D9B23B]/45 rounded-2xl p-4">
              <div className="text-[11px] font-bold text-slate-800">
                صافي الفلتر المالي (مبيعات − مشتريات)
              </div>
              <div className="mt-1.5 text-xs font-extrabold text-slate-900">
                {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'netFilterBalance')}
              </div>
              <div className="text-[10px] text-slate-600 mt-1.5 font-mono-num" dir="ltr">
                المعادل: {formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency)}
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
              <div className="text-[11px] font-medium text-slate-500">إجمالي المرتجعات</div>
              <div className="font-mono-num text-base font-bold text-slate-800 mt-1.5" dir="ltr">
                {formatMoney(
                  unifiedReport.totals.totalSaleReturns + unifiedReport.totals.totalPurchaseReturns,
                  currency
                )}
              </div>
              <div className="text-[10px] text-slate-500 mt-1 font-mono-num">
                بيع: {formatMoney(unifiedReport.totals.totalSaleReturns, currency)}
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
              <div className="text-[11px] font-medium text-slate-500">
                {unifiedReport.selectedProduct
                  ? 'الرصيد الحالي بالمخزون'
                  : 'مخزون وحركة الأصناف'}
              </div>
              <div className="font-mono-num text-base font-extrabold mt-1.5 text-slate-900" dir="ltr">
                {unifiedReport.selectedProduct
                  ? unifiedReport.selectedProduct.stockQty
                  : unifiedReport.totals.totalFilteredCurrentStock}
              </div>
              <div className="text-[10px] text-slate-500 truncate mt-1 font-mono-num">
                صافي الفلتر:{' '}
                {unifiedReport.totals.netQtyDelta > 0
                  ? `+${unifiedReport.totals.netQtyDelta}`
                  : unifiedReport.totals.netQtyDelta}{' '}
                · {unifiedReport.totals.itemCount} صنف
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
              <div className="text-[11px] font-medium text-slate-500">المحصل/المدفوع والمتبقي</div>
              <div className="text-xs font-bold text-emerald-700 mt-1.5">
                {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'paidTotal')}
              </div>
              <div className="text-[10px] text-red-700 mt-1 font-mono-num" dir="ltr">
                متبقي: {formatNativeCurrencyInlineText(unifiedReport.totals.byCurrency, 'remainingTotal')}
              </div>
            </div>
          </div>

          {/* VIEW 1: Overall Executive Totals Dashboard (حسب الإجمالي العام) */}
          {unifiedViewMode === 'overall_totals' && (
            <div className="space-y-5">
              {/* Dedicated صافي الفلتر Banner for Overall Totals */}
              <div className="bg-white border border-[#D9B23B]/45 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 bg-[#111214] text-white flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#F4D87B]" />
                    <h2 className="font-display text-sm font-bold text-white">
                      صافي الفلتر في الإجمالي العام
                    </h2>
                  </div>
                  <span className="text-[11px] text-slate-300 font-mono-num">
                    {unifiedReport.activeFilterLabel}
                  </span>
                </div>

                <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">
                      صافي كمية الفلتر (وارد − صادر)
                    </div>
                    <div
                      className={`font-mono-num text-xl font-extrabold ${
                        unifiedReport.totals.netQtyDelta >= 0 ? 'text-emerald-700' : 'text-amber-800'
                      }`}
                      dir="ltr"
                    >
                      {unifiedReport.totals.netQtyDelta > 0
                        ? `+${unifiedReport.totals.netQtyDelta}`
                        : unifiedReport.totals.netQtyDelta}{' '}
                      <span className="text-xs font-medium text-slate-500">قطعة</span>
                    </div>
                    <div className="text-[11px] font-mono-num text-slate-600">
                      وارد +{unifiedReport.totals.totalQtyIn} · صادر -{unifiedReport.totals.totalQtyOut} ·{' '}
                      {unifiedReport.totals.itemCount} صنف
                    </div>
                  </div>

                  {(['USD', 'YER', 'SAR'] as CurrencyCode[]).map((cur) => {
                    const s = unifiedReport.totals.byCurrency[cur];
                    return (
                      <div
                        key={cur}
                        className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-slate-600">
                            صافي الفلتر ({cur})
                          </span>
                          <span className="text-[10px] font-mono-num text-slate-400">
                            {s.txCount} حركة
                          </span>
                        </div>
                        <div
                          className={`font-mono-num text-lg font-extrabold ${
                            s.netFilterBalance >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                          dir="ltr"
                        >
                          {s.netFilterBalance > 0 ? '+' : ''}
                          {formatMoney(s.netFilterBalance, cur)}
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-500 flex items-center justify-between gap-2" dir="ltr">
                          <span>بيع: {formatMoney(s.salesNet, cur)}</span>
                          <span>شراء: {formatMoney(s.purchasesNet, cur)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[#B3861B]" />
                      <h2 className="font-display text-sm font-bold text-slate-900">
                        الملخص الإجمالي العام للحركة المالية والكمية (بكل عملة)
                      </h2>
                    </div>
                    <span className="text-[11px] font-mono-num text-slate-500">
                      {movementDateFrom || 'البداية'} ← {movementDateTo || todayISO()}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    <div className="px-5 py-3 flex justify-between bg-slate-50/70 font-bold">
                      <span className="text-slate-900">جمل العدد الكلي وصافي الكمية</span>
                      <span className="font-mono-num text-slate-900" dir="ltr">
                        {unifiedReport.totals.totalQtyAll} (+{unifiedReport.totals.totalQtyIn} / -
                        {unifiedReport.totals.totalQtyOut}) · صافي:{' '}
                        {unifiedReport.totals.netQtyDelta > 0
                          ? `+${unifiedReport.totals.netQtyDelta}`
                          : unifiedReport.totals.netQtyDelta}
                      </span>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">إجمالي المبيعات (بكل عملة)</span>
                      <div className="font-mono-num font-semibold text-slate-900">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesGross')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">مرتجعات المبيعات (بكل عملة)</span>
                      <div className="font-mono-num font-semibold text-amber-700">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'saleReturns')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between bg-sky-50/40 font-bold">
                      <span className="text-sky-900">صافي المبيعات (دولار / يمني / سعودي)</span>
                      <div className="font-mono-num text-sky-800">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesNet')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">إجمالي المشتريات (بكل عملة)</span>
                      <div className="font-mono-num font-semibold text-slate-900">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'purchasesGross')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">مرتجعات المشتريات (بكل عملة)</span>
                      <div className="font-mono-num font-semibold text-amber-700">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'purchaseReturns')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between bg-amber-50/40 font-bold">
                      <span className="text-amber-950">صافي المشتريات (دولار / يمني / سعودي)</span>
                      <div className="font-mono-num text-amber-800">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'purchasesNet')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">صرف قطع الغيار (ورشة الصيانة)</span>
                      <span className="font-mono-num font-semibold text-slate-800" dir="ltr">
                        {formatMoney(unifiedReport.totals.totalRepairOutValue, currency)}
                      </span>
                    </div>
                    <div className="px-5 py-3 flex justify-between bg-amber-50/60 font-bold">
                      <span className="text-slate-900">
                        صافي الفلتر المالي (صافي المبيعات + الصيانة − صافي المشتريات)
                      </span>
                      <div className="text-left">
                        <div className="font-mono-num font-extrabold text-slate-900">
                          {renderNativeCurrencyList(
                            unifiedReport.totals.byCurrency,
                            'netFilterBalance'
                          )}
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-500 mt-0.5" dir="ltr">
                          المعادل: {formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency)}
                        </div>
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">إجمالي المحصل / المدفوع (بكل عملة)</span>
                      <div className="font-mono-num font-semibold text-emerald-700">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'paidTotal')}
                      </div>
                    </div>
                    <div className="px-5 py-3 flex justify-between">
                      <span className="text-slate-600">إجمالي المتبقي (بكل عملة)</span>
                      <div className="font-mono-num font-semibold text-red-700">
                        {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'remainingTotal')}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Top Active Items & Parties Snapshot */}
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between">
                      <span className="font-display text-xs font-bold text-slate-900">
                        أعلى الأصناف حركةً في النطاق المحدد
                      </span>
                      <button
                        type="button"
                        onClick={() => setUnifiedViewMode('summary_by_item')}
                        className="text-[11px] font-semibold text-sky-700 hover:underline"
                      >
                        عرض كل الأصناف ({unifiedReport.itemSummaries.length})
                      </button>
                    </div>
                    {unifiedReport.itemSummaries.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        لا توجد بيانات أصناف ضمن الفلاتر الحالية.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {unifiedReport.itemSummaries.slice(0, 6).map((item) => (
                          <button
                            key={item.productId}
                            type="button"
                            onClick={() => {
                              setSelectedProductId(item.productId);
                              setUnifiedViewMode('detailed_ledger');
                            }}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-right hover:bg-slate-50 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 truncate">
                                {item.productName}
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono-num">
                                جمل العدد: {item.qtyTotalCount} (وارد +{item.qtyInTotal} · صادر -
                                {item.qtyOutTotal}) · صافي:{' '}
                                {item.netQtyDelta > 0 ? `+${item.netQtyDelta}` : item.netQtyDelta} ·
                                مخزون {item.currentStock}
                              </div>
                            </div>
                            <div className="text-left font-mono-num shrink-0" dir="ltr">
                              <div className="font-bold text-sky-800">
                                {renderNativeCurrencyList(item.byCurrency, 'netTotal')}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                صافي الكمية: {item.netQtyDelta > 0 ? `+${item.netQtyDelta}` : item.netQtyDelta} · رصيد {item.currentStock}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between">
                      <span className="font-display text-xs font-bold text-slate-900">
                        أبرز العملاء والموردين حسب حجم الحركة (بعملة تعاملهم)
                      </span>
                      <button
                        type="button"
                        onClick={() => setUnifiedViewMode('summary_by_party')}
                        className="text-[11px] font-semibold text-sky-700 hover:underline"
                      >
                        عرض كل الأطراف ({unifiedReport.partySummaries.length})
                      </button>
                    </div>
                    {unifiedReport.partySummaries.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        لا توجد بيانات أطراف ضمن الفلاتر الحالية.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {unifiedReport.partySummaries.slice(0, 6).map((partyRow) => (
                          <button
                            key={partyRow.key}
                            type="button"
                            onClick={() => {
                              if (partyRow.partyId) {
                                setUnifiedPartyId(partyRow.partyId);
                              } else {
                                setUnifiedSearch(partyRow.label);
                              }
                              setUnifiedViewMode('detailed_ledger');
                            }}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-right hover:bg-slate-50 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 truncate">
                                {partyRow.label}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {partyRow.category} · {partyRow.invoiceCount} فاتورة · جمل العدد:{' '}
                                {partyRow.qtyTotalCount}
                              </div>
                            </div>
                            <div className="text-left font-mono-num shrink-0" dir="ltr">
                              <div className="font-bold text-slate-900">
                                {renderNativeCurrencyList(partyRow.byCurrency, 'netTotal')}
                              </div>
                              {partyRow.remainingTotal > 0 && (
                                <div className="text-[10px] text-red-700">
                                  متبقي:{' '}
                                  {formatNativeCurrencyInlineText(
                                    partyRow.byCurrency,
                                    'remainingTotal'
                                  )}
                                </div>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: Summary By Item (حسب الصنف — مع صافي الفلتر في الإجمالي للأصناف) */}
          {unifiedViewMode === 'summary_by_item' && (
            <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#B3861B]" />
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900">
                      ملخص حركة الأصناف الشامل (حسب الصنف — صافي الفلتر والإجمالي في الأصناف)
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {unifiedReport.activeFilterLabel}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono-num text-slate-700">
                  <span>{unifiedReport.itemSummaries.length} صنف</span>
                  <span>·</span>
                  <span>جمل العدد: {unifiedReport.totals.totalQtyAll}</span>
                  <span>·</span>
                  <span
                    className={`font-extrabold ${
                      unifiedReport.totals.netQtyDelta >= 0 ? 'text-emerald-700' : 'text-amber-800'
                    }`}
                  >
                    صافي الفلتر (كمية):{' '}
                    {unifiedReport.totals.netQtyDelta > 0
                      ? `+${unifiedReport.totals.netQtyDelta}`
                      : unifiedReport.totals.netQtyDelta}
                  </span>
                </div>
              </div>

              {/* Dedicated صافي الفلتر في الأصناف Summary Strip */}
              {unifiedReport.itemSummaries.length > 0 && (
                <div className="px-5 py-3.5 bg-[#111214] text-white border-b border-[#D9B23B]/35 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div>
                    <div className="text-[10px] text-[#F4D87B] font-bold">
                      صافي الفلتر — الكمية (الأصناف)
                    </div>
                    <div className="mt-1 font-mono-num text-base font-extrabold" dir="ltr">
                      {unifiedReport.totals.netQtyDelta > 0
                        ? `+${unifiedReport.totals.netQtyDelta}`
                        : unifiedReport.totals.netQtyDelta}{' '}
                      <span className="text-[11px] font-normal text-slate-400">قطعة</span>
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-300 mt-0.5">
                      شراء +{unifiedReport.totals.totalQtyPurchased} · بيع -
                      {unifiedReport.totals.totalQtySold} · رصيد حالي{' '}
                      {unifiedReport.totals.totalFilteredCurrentStock}
                    </div>
                  </div>

                  {(['USD', 'YER', 'SAR'] as CurrencyCode[]).map((cur) => {
                    const s = unifiedReport.totals.byCurrency[cur];
                    return (
                      <div key={cur} className="border-r border-white/10 pr-3">
                        <div className="text-[10px] text-slate-300 font-bold">
                          صافي الفلتر للأصناف ({cur})
                        </div>
                        <div
                          className={`mt-1 font-mono-num text-sm font-extrabold ${
                            s.netFilterBalance >= 0 ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                          dir="ltr"
                        >
                          {s.netFilterBalance > 0 ? '+' : ''}
                          {formatMoney(s.netFilterBalance, cur)}
                        </div>
                        <div
                          className="text-[10px] font-mono-num text-slate-400 mt-0.5"
                          dir="ltr"
                        >
                          بيع {formatMoney(s.salesNet, cur)} · شراء {formatMoney(s.purchasesNet, cur)}
                        </div>
                      </div>
                    );
                  })}

                  <div className="border-r border-white/10 pr-3">
                    <div className="text-[10px] text-[#F4D87B] font-bold">
                      صافي الفلتر المالي — المعادل ({currency})
                    </div>
                    <div
                      className={`mt-1 font-mono-num text-base font-extrabold ${
                        unifiedReport.totals.totalFilterNetFlowBase >= 0
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                      }`}
                      dir="ltr"
                    >
                      {unifiedReport.totals.totalFilterNetFlowBase > 0 ? '+' : ''}
                      {formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency)}
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400 mt-0.5" dir="ltr">
                      بيع {formatMoney(unifiedReport.totals.totalSalesNet, currency)} · شراء{' '}
                      {formatMoney(unifiedReport.totals.totalPurchasesNet, currency)}
                    </div>
                  </div>
                </div>
              )}

              {unifiedReport.itemSummaries.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  لا توجد حركات أصناف مطابقة للفلاتر المحددة.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-3 px-4 text-right font-semibold">الصنف · الكود</th>
                        <th className="py-3 px-2.5 text-center font-semibold">الرصيد الحالي</th>
                        <th className="py-3 px-2.5 text-center font-semibold">جمل العدد</th>
                        <th className="py-3 px-2.5 text-center font-semibold">مشتريات</th>
                        <th className="py-3 px-2.5 text-center font-semibold">مبيعات</th>
                        <th className="py-3 px-2.5 text-center font-semibold">مرتجعات</th>
                        <th className="py-3 px-2.5 text-center font-semibold">صيانة</th>
                        <th className="py-3 px-2.5 text-center font-semibold">صافي الفلتر (كمية)</th>
                        <th className="py-3 px-3 text-left font-semibold">
                          صافي المشتريات (بعملتها)
                        </th>
                        <th className="py-3 px-3 text-left font-semibold">
                          صافي المبيعات (بعملتها)
                        </th>
                        <th className="no-print py-3 px-3 text-center font-semibold">كشف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unifiedReport.itemSummaries.slice(0, visibleReportRows).map((item) => (
                        <tr key={item.productId} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-slate-900">{item.productName}</div>
                            {item.sku && (
                              <div className="text-[10px] font-mono-num text-slate-400">
                                {item.sku}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-slate-900">
                            {item.currentStock}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-sky-900 bg-sky-50/50">
                            {item.qtyTotalCount}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-emerald-700">
                            {item.qtyPurchased > 0 ? `+${item.qtyPurchased}` : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-sky-700">
                            {item.qtySold > 0 ? `-${item.qtySold}` : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-amber-700">
                            {item.qtySaleReturn + item.qtyPurchaseReturn > 0
                              ? `${item.qtySaleReturn > 0 ? `ب+${item.qtySaleReturn}` : ''}${
                                  item.qtySaleReturn > 0 && item.qtyPurchaseReturn > 0 ? ' · ' : ''
                                }${item.qtyPurchaseReturn > 0 ? `ش-${item.qtyPurchaseReturn}` : ''}`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-slate-600">
                            {item.qtyRepairOut > 0 ? `-${item.qtyRepairOut}` : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-2.5 text-center font-mono-num font-bold ${
                              item.netQtyDelta >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                            dir="ltr"
                          >
                            {item.netQtyDelta > 0 ? `+${item.netQtyDelta}` : item.netQtyDelta}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num text-amber-800" dir="ltr">
                            {renderNativeCurrencyList(item.byCurrency, 'purchasesNet')}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-bold text-sky-800" dir="ltr">
                            {renderNativeCurrencyList(item.byCurrency, 'salesNet')}
                          </td>
                          <td className="no-print py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedProductId(item.productId);
                                setUnifiedViewMode('detailed_ledger');
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 whitespace-nowrap"
                            >
                              الحركة
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                        <td className="py-3 px-4">
                          الإجمالي في الأصناف ({unifiedReport.itemSummaries.length} صنف)
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-slate-900">
                          {unifiedReport.totals.totalFilteredCurrentStock}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-sky-900">
                          {unifiedReport.totals.totalQtyAll}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-emerald-700">
                          {unifiedReport.totals.totalQtyPurchased > 0
                            ? `+${unifiedReport.totals.totalQtyPurchased}`
                            : '0'}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-sky-800">
                          {unifiedReport.totals.totalQtySold > 0
                            ? `-${unifiedReport.totals.totalQtySold}`
                            : '0'}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-amber-700">
                          {unifiedReport.totals.totalQtySaleReturn +
                            unifiedReport.totals.totalQtyPurchaseReturn >
                          0
                            ? `${
                                unifiedReport.totals.totalQtySaleReturn > 0
                                  ? `ب+${unifiedReport.totals.totalQtySaleReturn}`
                                  : ''
                              }${
                                unifiedReport.totals.totalQtySaleReturn > 0 &&
                                unifiedReport.totals.totalQtyPurchaseReturn > 0
                                  ? ' · '
                                  : ''
                              }${
                                unifiedReport.totals.totalQtyPurchaseReturn > 0
                                  ? `ش-${unifiedReport.totals.totalQtyPurchaseReturn}`
                                  : ''
                              }`
                            : '0'}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-slate-700">
                          {unifiedReport.totals.totalQtyRepairOut > 0
                            ? `-${unifiedReport.totals.totalQtyRepairOut}`
                            : '0'}
                        </td>
                        <td
                          className={`py-3 px-2.5 text-center font-mono-num font-extrabold ${
                            unifiedReport.totals.netQtyDelta >= 0
                              ? 'text-emerald-800'
                              : 'text-red-700'
                          }`}
                          dir="ltr"
                        >
                          {unifiedReport.totals.netQtyDelta > 0
                            ? `+${unifiedReport.totals.netQtyDelta}`
                            : unifiedReport.totals.netQtyDelta}
                        </td>
                        <td className="py-3 px-3 text-left font-mono-num text-amber-800" dir="ltr">
                          {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'purchasesNet')}
                        </td>
                        <td className="py-3 px-3 text-left font-mono-num text-sky-900" dir="ltr">
                          {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesNet')}
                        </td>
                        <td className="no-print" />
                      </tr>
                      <tr className="bg-amber-50/75 font-extrabold text-slate-900 border-t border-amber-200">
                        <td colSpan={7} className="py-2.5 px-4 text-xs">
                          صافي الفلتر في الأصناف (صافي المبيعات + الصيانة − صافي المشتريات)
                        </td>
                        <td className="py-2.5 px-2.5 text-center font-mono-num text-xs" dir="ltr">
                          {unifiedReport.totals.netQtyDelta > 0
                            ? `+${unifiedReport.totals.netQtyDelta}`
                            : unifiedReport.totals.netQtyDelta}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                          {renderNativeCurrencyList(
                            unifiedReport.totals.byCurrency,
                            'netFilterBalance'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono-num text-[11px] text-slate-700" dir="ltr">
                          المعادل: {formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency)}
                        </td>
                        <td className="no-print" />
                      </tr>
                    </tfoot>
                  </table>
                  {unifiedReport.itemSummaries.length > visibleReportRows && (
                    <div className="no-print px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 font-mono-num">
                        معروض {Math.min(visibleReportRows, unifiedReport.itemSummaries.length)} من أصل {unifiedReport.itemSummaries.length} صنف
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setVisibleReportRows((prev) => prev + 100)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                        >
                          عرض +100 صنف
                        </button>
                        <button
                          type="button"
                          onClick={() => setVisibleReportRows(unifiedReport.itemSummaries.length)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                        >
                          عرض الكل ({unifiedReport.itemSummaries.length})
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* VIEW 2B: Customer Sold & Returned Items (حركة كل صنف مباع ومرتجع للعميل — بدون تكلفة أو أرباح) */}
          {unifiedViewMode === 'customer_sold_items' && (() => {
            let sumSaleQty = 0;
            let sumReturnQty = 0;
            let sumNetQty = 0;
            const netByCur: Record<CurrencyCode, number> = { USD: 0, YER: 0, SAR: 0 };
            for (const row of unifiedReport.customerSoldItems) {
              sumSaleQty += row.saleQty;
              sumReturnQty += row.returnQty;
              sumNetQty += row.netQty;
              netByCur[row.currency] = Number((netByCur[row.currency] + row.netTotalNative).toFixed(2));
            }
            return (
              <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80">
                  <div className="flex items-center gap-2.5">
                    <Receipt className="w-4 h-4 text-[#B3861B]" />
                    <div>
                      <h2 className="font-display text-sm font-bold text-slate-900">
                        حركة الأصناف المباعة والمرتجعة للعميل (سعر البيع والعدد · سعر المرتجع والعدد · صافي العدد)
                      </h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {unifiedReport.activeFilterLabel}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono-num text-slate-600">
                      {unifiedReport.customerSoldItems.length} سطر · صافي العدد:{' '}
                      <strong className="text-slate-900" dir="ltr">
                        {sumNetQty.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMovementPrintModal({
                          mode: 'customer_sold_items',
                          partyId: unifiedPartyId || undefined,
                        })
                      }
                      className="no-print px-3.5 py-1.5 text-xs font-bold bg-[#111214] hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/40 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>خيار طباعة الحركة</span>
                    </button>
                  </div>
                </div>

                {unifiedReport.customerSoldItems.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    لا توجد مبيعات أو مرتجعات مبيعات مطابقة للفلاتر المحددة.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-3 px-4 text-right font-semibold">اسم الصنف</th>
                          <th className="py-3 px-3 text-right font-semibold">العميل</th>
                          <th className="py-3 px-2.5 text-center font-semibold">العملة</th>
                          <th className="py-3 px-3 text-left font-semibold">سعر البيع</th>
                          <th className="py-3 px-2.5 text-center font-semibold">العدد (بيع)</th>
                          <th className="py-3 px-3 text-left font-semibold">سعر المرتجع</th>
                          <th className="py-3 px-2.5 text-center font-semibold">العدد (مرتجع)</th>
                          <th className="py-3 px-2.5 text-center font-semibold">صافي العدد</th>
                          <th className="py-3 px-3 text-left font-semibold">صافي القيمة</th>
                          <th className="no-print py-3 px-3 text-center font-semibold">طباعة للعميل</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unifiedReport.customerSoldItems.slice(0, visibleReportRows).map((r) => {
                          const curBadge = CURRENCY_BADGE_LABELS[r.currency] || CURRENCY_BADGE_LABELS.YER;
                          return (
                            <tr key={r.key} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-slate-900">{r.productName}</div>
                                {r.sku && (
                                  <div className="text-[10px] font-mono-num text-slate-400">
                                    {r.sku}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-semibold text-slate-800">{r.partyName}</div>
                                <div className="text-[10px] text-slate-500">{r.partyCategory}</div>
                              </td>
                              <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${curBadge.badgeClass}`}
                                >
                                  {curBadge.label}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-left font-mono-num text-slate-800 font-semibold" dir="ltr">
                                {r.saleQty > 0 ? (
                                  <div>
                                    <span>{formatMoney(r.avgSalePriceNative, r.currency)}</span>
                                    {r.salePriceCount > 1 && (
                                      <span className="text-[10px] text-slate-400 mr-1">(متوسط)</span>
                                    )}
                                  </div>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-sky-800 bg-sky-50/40">
                                {r.saleQty > 0 ? r.saleQty : '0'}
                              </td>
                              <td className="py-2.5 px-3 text-left font-mono-num text-amber-800 font-semibold" dir="ltr">
                                {r.returnQty > 0 ? (
                                  <div>
                                    <span>{formatMoney(r.avgReturnPriceNative, r.currency)}</span>
                                    {r.returnPriceCount > 1 && (
                                      <span className="text-[10px] text-slate-400 mr-1">(متوسط)</span>
                                    )}
                                  </div>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-amber-700">
                                {r.returnQty > 0 ? r.returnQty : '0'}
                              </td>
                              <td
                                className={`py-2.5 px-2.5 text-center font-mono-num font-extrabold ${
                                  r.netQty > 0
                                    ? 'text-emerald-700 bg-emerald-50/45'
                                    : r.netQty < 0
                                    ? 'text-rose-700 bg-rose-50/45'
                                    : 'text-slate-500'
                                }`}
                                dir="ltr"
                              >
                                {r.netQty}
                              </td>
                              <td className="py-2.5 px-3 text-left font-mono-num font-bold text-slate-900" dir="ltr">
                                {formatMoney(r.netTotalNative, r.currency)}
                              </td>
                              <td className="no-print py-2.5 px-3 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMovementPrintModal({
                                      mode: 'customer_sold_items',
                                      partyId: r.partyId || undefined,
                                      partyName: r.partyName,
                                    })
                                  }
                                  className="px-2.5 py-1 text-[10px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-950 border border-[#D9B23B]/50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Printer className="w-3 h-3 text-[#B3861B]" />
                                  <span>طباعة</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                          <td colSpan={4} className="py-3 px-4">
                            الإجمالي العام للأصناف المباعة للعملاء ({unifiedReport.customerSoldItems.length} سطر)
                          </td>
                          <td className="py-3 px-2.5 text-center font-mono-num text-sky-900">
                            {Number(sumSaleQty.toFixed(2))}
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num text-slate-400">—</td>
                          <td className="py-3 px-2.5 text-center font-mono-num text-amber-800">
                            {Number(sumReturnQty.toFixed(2))}
                          </td>
                          <td className="py-3 px-2.5 text-center font-mono-num font-extrabold text-emerald-800" dir="ltr">
                            {Number(sumNetQty.toFixed(2))}
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num text-slate-900" dir="ltr">
                            <div className="space-y-0.5">
                              {ALL_CURRENCIES.filter((c) => Math.abs(netByCur[c]) > 0.001).map((c) => (
                                <div key={c}>{formatMoney(netByCur[c], c)}</div>
                              ))}
                              {ALL_CURRENCIES.every((c) => Math.abs(netByCur[c]) <= 0.001) && (
                                <span className="text-slate-400">—</span>
                              )}
                            </div>
                          </td>
                          <td className="no-print" />
                        </tr>
                      </tfoot>
                    </table>
                    {unifiedReport.customerSoldItems.length > visibleReportRows && (
                      <div className="no-print px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-600 font-mono-num">
                          معروض {Math.min(visibleReportRows, unifiedReport.customerSoldItems.length)} من أصل {unifiedReport.customerSoldItems.length} سطر
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setVisibleReportRows((prev) => prev + 100)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                          >
                            عرض +100 سطر
                          </button>
                          <button
                            type="button"
                            onClick={() => setVisibleReportRows(unifiedReport.customerSoldItems.length)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                          >
                            عرض الكل ({unifiedReport.customerSoldItems.length})
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* VIEW 3: Summary By Party OR Category (حسب العميل / المورد / التصنيف) */}
          {(unifiedViewMode === 'summary_by_party' ||
            unifiedViewMode === 'summary_by_category') && (() => {
            const list =
              unifiedViewMode === 'summary_by_category'
                ? unifiedReport.categorySummaries
                : unifiedReport.partySummaries;
            return (
              <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#B3861B]" />
                    <h2 className="font-display text-sm font-bold text-slate-900">
                      {unifiedViewMode === 'summary_by_category'
                        ? 'ملخص حركة الصنف والمبيعات والمشتريات حسب التصنيف (دولار / يمني / سعودي)'
                        : 'ملخص حركة الصنف والمبيعات والمشتريات حسب العميل / المورد (بعملة تعامل كل عميل)'}
                    </h2>
                  </div>
                  <span className="text-xs font-mono-num text-slate-600">
                    {list.length} سجل · {unifiedReport.totals.invoiceCount} فاتورة · صافي الكمية:{' '}
                    <strong dir="ltr">
                      {unifiedReport.totals.netQtyDelta > 0
                        ? `+${unifiedReport.totals.netQtyDelta}`
                        : unifiedReport.totals.netQtyDelta}
                    </strong>
                  </span>
                </div>

                {/* Unmixed Per-Currency Summary Banner (Never mixes USD + YER + SAR) */}
                {list.length > 0 && (
                  <div className="px-4 py-3.5 bg-[#111214] text-white border-b border-[#D9B23B]/35 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {(['USD', 'YER', 'SAR'] as CurrencyCode[]).map((cur) => {
                      const slice = unifiedReport.totals.byCurrency[cur];
                      const hasAny =
                        slice.salesNet !== 0 ||
                        slice.purchasesNet !== 0 ||
                        slice.paidTotal !== 0 ||
                        slice.remainingTotal !== 0;
                      return (
                        <div
                          key={cur}
                          className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                            hasAny
                              ? 'bg-white/5 border-[#D9B23B]/40'
                              : 'bg-white/[0.02] border-white/10 opacity-60'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="text-[11px] font-bold text-[#F4D87B]">
                              {CURRENCY_NAMES[cur]} ({cur})
                            </div>
                            <div className="text-[10px] font-mono-num text-slate-300">
                              {slice.txCount} حركة
                            </div>
                            <div className="text-[10px] font-mono-num text-slate-400" dir="ltr">
                              صافي الفلتر:{' '}
                              <span
                                className={
                                  slice.netFilterBalance >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'
                                }
                              >
                                {slice.netFilterBalance > 0 ? '+' : ''}
                                {formatMoney(slice.netFilterBalance, cur)}
                              </span>
                            </div>
                          </div>
                          <div className="text-left font-mono-num space-y-0.5" dir="ltr">
                            <div className="font-extrabold text-sky-300">
                              {formatMoney(slice.salesNet, cur)}
                            </div>
                            {slice.purchasesNet > 0 && (
                              <div className="text-[10px] text-amber-300">
                                شراء: {formatMoney(slice.purchasesNet, cur)}
                              </div>
                            )}
                            {slice.remainingTotal > 0 && (
                              <div className="text-[10px] text-rose-300 font-bold">
                                متبقي: {formatMoney(slice.remainingTotal, cur)}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {list.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    لا توجد معاملات مطابقة للفلاتر المحددة.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-3 px-4 text-right font-semibold">
                            {unifiedViewMode === 'summary_by_category'
                              ? 'التصنيف'
                              : 'العميل / المورد'}
                          </th>
                          <th className="py-3 px-3 text-right font-semibold">
                            {unifiedViewMode === 'summary_by_category' ? 'عدد الأطراف' : 'التصنيف'}
                          </th>
                          <th className="py-3 px-2.5 text-center font-semibold">الفواتير</th>
                          <th className="py-3 px-2.5 text-center font-semibold">جمل العدد</th>
                          <th className="py-3 px-2.5 text-center font-semibold">الكميات (وارد/صادر)</th>
                          <th className="py-3 px-3 text-left font-semibold">
                            صافي المبيعات (بعملة العميل)
                          </th>
                          <th className="py-3 px-3 text-left font-semibold">
                            صافي المشتريات (بعملة المورد)
                          </th>
                          <th className="py-3 px-3 text-left font-semibold">
                            المدفوع/المحصل (بعملته)
                          </th>
                          <th className="py-3 px-3 text-left font-semibold">المتبقي (بعملته)</th>
                          <th className="no-print py-3 px-3 text-center font-semibold">إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {list.slice(0, visibleReportRows).map((row) => {
                          const isExpanded = expandedUnifiedKey === row.key;
                          return (
                            <Fragment key={row.key}>
                              <tr className="hover:bg-slate-50/70">
                                <td className="py-3 px-4">
                                  <div className="font-semibold text-slate-900">{row.label}</div>
                                  {row.subLabel && (
                                    <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                                      {row.subLabel}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-slate-600">
                                  {unifiedViewMode === 'summary_by_category' ? (
                                    <span className="font-mono-num font-semibold">
                                      {row.partyCount} طرف
                                    </span>
                                  ) : (
                                    <span>{row.category}</span>
                                  )}
                                </td>
                                <td className="py-3 px-2.5 text-center font-mono-num font-medium">
                                  {row.invoiceCount}
                                </td>
                                <td className="py-3 px-2.5 text-center font-mono-num font-bold text-sky-900 bg-sky-50/50">
                                  {row.qtyTotalCount}
                                </td>
                                <td className="py-3 px-2.5 text-center font-mono-num" dir="ltr">
                                  <span className="text-emerald-700">+{row.qtyIn}</span>
                                  <span className="text-slate-400 mx-1">/</span>
                                  <span className="text-amber-700">-{row.qtyOut}</span>
                                </td>
                                <td className="py-3 px-3 text-left font-mono-num font-bold text-sky-800" dir="ltr">
                                  {renderNativeCurrencyList(row.byCurrency, 'salesNet')}
                                </td>
                                <td className="py-3 px-3 text-left font-mono-num font-bold text-amber-800" dir="ltr">
                                  {renderNativeCurrencyList(row.byCurrency, 'purchasesNet')}
                                </td>
                                <td className="py-3 px-3 text-left font-mono-num text-emerald-700" dir="ltr">
                                  {renderNativeCurrencyList(row.byCurrency, 'paidTotal')}
                                </td>
                                <td className="py-3 px-3 text-left font-mono-num text-red-700" dir="ltr">
                                  {renderNativeCurrencyList(row.byCurrency, 'remainingTotal')}
                                </td>
                                <td className="no-print py-3 px-3 text-center">
                                  <div className="inline-flex items-center gap-1">
                                    {unifiedViewMode === 'summary_by_category' ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setUnifiedPartyCategory(row.label);
                                          setUnifiedViewMode('detailed_ledger');
                                        }}
                                        className="px-2 py-1 text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 whitespace-nowrap"
                                      >
                                        الحركات
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (row.partyId) {
                                              setUnifiedPartyId(row.partyId);
                                            } else {
                                              setUnifiedSearch(row.label);
                                            }
                                            setUnifiedViewMode('customer_sold_items');
                                          }}
                                          className="px-2 py-1 text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 whitespace-nowrap"
                                        >
                                          الأصناف
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setMovementPrintModal({
                                              mode: 'customer_sold_items',
                                              partyId: row.partyId || undefined,
                                              partyName: row.label,
                                            })
                                          }
                                          className="px-2 py-1 text-[10px] font-bold text-amber-950 bg-amber-50 border border-[#D9B23B]/50 rounded-md hover:bg-amber-100 inline-flex items-center gap-1 whitespace-nowrap"
                                          title="طباعة حركة الأصناف لهذا العميل"
                                        >
                                          <Printer className="w-3 h-3 text-[#B3861B]" />
                                          <span>طباعة</span>
                                        </button>
                                      </>
                                    )}
                                    {row.invoices.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedUnifiedKey(isExpanded ? null : row.key)
                                        }
                                        className="p-1 text-slate-500 hover:text-sky-700 rounded hover:bg-sky-50"
                                        title="عرض الفواتير التفصيلية"
                                      >
                                        {isExpanded ? (
                                          <ChevronUp className="w-4 h-4" />
                                        ) : (
                                          <ChevronDown className="w-4 h-4" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr key={`${row.key}-details`} className="bg-slate-50/90">
                                  <td colSpan={10} className="p-3">
                                    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
                                      <table className="w-full text-[11px]">
                                        <thead>
                                          <tr className="bg-slate-100 text-slate-600 border-b border-slate-200">
                                            <th className="py-2 px-3 text-right">رقم الفاتورة</th>
                                            <th className="py-2 px-3 text-right">التاريخ</th>
                                            <th className="py-2 px-3 text-right">الطرف</th>
                                            <th className="py-2 px-3 text-right">النوع</th>
                                            <th className="py-2 px-3 text-center">العملة</th>
                                            <th className="py-2 px-3 text-left">الإجمالي</th>
                                            <th className="py-2 px-3 text-left">المدفوع</th>
                                            <th className="py-2 px-3 text-left">المتبقي</th>
                                            <th className="py-2 px-3 text-center no-print">فتح المستند</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                          {row.invoices.map((inv) => {
                                            const invVouchers = getLinkedVouchers(inv.invoiceNo);
                                            return (
                                              <Fragment key={inv.id}>
                                              <tr key={inv.id}>
                                                <td className="py-1.5 px-3 font-mono-num text-sky-700 font-semibold">
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      setViewingDoc({ kind: 'invoice', invoice: inv })
                                                    }
                                                    className="hover:underline inline-flex items-center gap-1"
                                                  >
                                                    <span>{inv.invoiceNo}</span>
                                                    <ExternalLink className="w-3 h-3 no-print" />
                                                  </button>
                                                </td>
                                                <td className="py-1.5 px-3 font-mono-num text-slate-600">
                                                  {inv.date}
                                                </td>
                                                <td className="py-1.5 px-3 text-slate-800">
                                                  {inv.partyName}
                                                </td>
                                                <td className="py-1.5 px-3">
                                                  <span
                                                    className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                                      inv.invoiceType === 'sale'
                                                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                                                        : inv.invoiceType === 'purchase'
                                                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                                        : 'bg-amber-50 text-amber-900 border-amber-300'
                                                    }`}
                                                  >
                                                    {INVOICE_TYPE_LABELS[inv.invoiceType]}
                                                  </span>
                                                </td>
                                                <td className="py-1.5 px-3 text-center">
                                                  <span
                                                    className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${
                                                      CURRENCY_BADGE_LABELS[inv.currency || currency]
                                                        .badgeClass
                                                    }`}
                                                  >
                                                    {
                                                      CURRENCY_BADGE_LABELS[inv.currency || currency]
                                                        .label
                                                    }
                                                  </span>
                                                </td>
                                                <td className="py-1.5 px-3 text-left font-mono-num" dir="ltr">
                                                  {formatMoney(inv.total, inv.currency)}
                                                </td>
                                                <td
                                                  className="py-1.5 px-3 text-left font-mono-num text-emerald-700"
                                                  dir="ltr"
                                                >
                                                  {formatMoney(inv.paidAmount, inv.currency)}
                                                </td>
                                                <td
                                                  className="py-1.5 px-3 text-left font-mono-num text-red-700"
                                                  dir="ltr"
                                                >
                                                  {formatMoney(inv.remainingAmount, inv.currency)}
                                                </td>
                                                <td className="py-1.5 px-3 text-center no-print">
                                                  <div className="inline-flex items-center gap-1">
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        setViewingDoc({ kind: 'invoice', invoice: inv })
                                                      }
                                                      className="px-2 py-0.5 text-[10px] font-semibold bg-teal-800 hover:bg-teal-900 text-white rounded inline-flex items-center gap-1 whitespace-nowrap"
                                                    >
                                                      <FileText className="w-3 h-3" />
                                                      <span>فتح الفاتورة</span>
                                                    </button>
                                                    {invVouchers.length > 0 && (
                                                      <button
                                                        type="button"
                                                        onClick={() =>
                                                          setViewingDoc({
                                                            kind: 'voucher',
                                                            voucher: invVouchers[0],
                                                          })
                                                        }
                                                        className="px-2 py-0.5 text-[10px] font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded inline-flex items-center gap-1 whitespace-nowrap"
                                                        title={`فتح السند المرتبط (${invVouchers[0].voucherNo})`}
                                                      >
                                                        <Receipt className="w-3 h-3" />
                                                        <span>فتح السند</span>
                                                      </button>
                                                    )}
                                                  </div>
                                                </td>
                                              </tr>
                                              {((inv.items && inv.items.length > 0) || invVouchers.length > 0) && (
                                                <tr key={`${inv.id}-subdetail`} className="bg-teal-50/40">
                                                  <td colSpan={9} className="px-4 py-2 border-b border-teal-100 space-y-1.5">
                                                    {inv.items && inv.items.length > 0 && (
                                                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                                                        <span className="font-bold text-teal-900">تفاصيل الأصناف:</span>
                                                        {inv.items.map((it, i) => (
                                                          <span
                                                            key={`${inv.id}_it_${i}`}
                                                            className="px-2 py-0.5 rounded bg-white border border-teal-200 text-slate-800 font-semibold"
                                                          >
                                                            {it.name}{' '}
                                                            <span className="font-mono-num text-teal-700">
                                                              × {it.qty}
                                                            </span>{' '}
                                                            <span className="font-mono-num text-slate-500" dir="ltr">
                                                              ({formatMoney(it.total || it.qty * it.unitPrice, inv.currency)})
                                                            </span>
                                                          </span>
                                                        ))}
                                                      </div>
                                                    )}
                                                    {invVouchers.length > 0 && (
                                                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                                                        <span className="font-bold text-indigo-900">الأسناد المرتبطة:</span>
                                                        {invVouchers.map((v) => (
                                                          <span
                                                            key={v.id}
                                                            className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-950 font-semibold"
                                                          >
                                                            #{v.voucherNo} — {v.description || v.voucherType}{' '}
                                                            <span className="font-mono-num text-indigo-700" dir="ltr">
                                                              ({formatMoney(v.totalAmount, v.currency || currency)})
                                                            </span>
                                                          </span>
                                                        ))}
                                                      </div>
                                                    )}
                                                  </td>
                                                </tr>
                                              )}
                                            </Fragment>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                          <td colSpan={2} className="py-3 px-4">
                            الإجمالي الكلي
                          </td>
                          <td className="py-3 px-2.5 text-center font-mono-num">
                            {unifiedReport.totals.invoiceCount}
                          </td>
                          <td className="py-3 px-2.5 text-center font-mono-num text-sky-900">
                            {unifiedReport.totals.totalQtyAll}
                          </td>
                          <td className="py-3 px-2.5 text-center font-mono-num" dir="ltr">
                            +{unifiedReport.totals.totalQtyIn} / -{unifiedReport.totals.totalQtyOut}
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num text-sky-900" dir="ltr">
                            {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesNet')}
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num text-amber-800" dir="ltr">
                            {renderNativeCurrencyList(
                              unifiedReport.totals.byCurrency,
                              'purchasesNet'
                            )}
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num text-emerald-800" dir="ltr">
                            {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'paidTotal')}
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num text-red-800" dir="ltr">
                            {renderNativeCurrencyList(
                              unifiedReport.totals.byCurrency,
                              'remainingTotal'
                            )}
                          </td>
                          <td className="no-print" />
                        </tr>
                        <tr className="bg-amber-50/75 font-extrabold text-slate-900 border-t border-amber-200">
                          <td colSpan={4} className="py-2.5 px-4 text-xs">
                            صافي الفلتر (صافي المبيعات + الصيانة − صافي المشتريات)
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-xs" dir="ltr">
                            {unifiedReport.totals.netQtyDelta > 0
                              ? `+${unifiedReport.totals.netQtyDelta}`
                              : unifiedReport.totals.netQtyDelta}
                          </td>
                          <td colSpan={2} className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                            {renderNativeCurrencyList(
                              unifiedReport.totals.byCurrency,
                              'netFilterBalance'
                            )}
                          </td>
                          <td colSpan={2} className="py-2.5 px-3 text-left font-mono-num text-[11px] text-slate-700" dir="ltr">
                            المعادل: {formatMoney(unifiedReport.totals.totalFilterNetFlowBase, currency)}
                          </td>
                          <td className="no-print" />
                        </tr>
                      </tfoot>
                    </table>
                    {list.length > visibleReportRows && (
                      <div className="no-print px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-600 font-mono-num">
                          معروض {Math.min(visibleReportRows, list.length)} من أصل {list.length} سطر
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setVisibleReportRows((prev) => prev + 100)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                          >
                            عرض +100 سطر
                          </button>
                          <button
                            type="button"
                            onClick={() => setVisibleReportRows(list.length)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                          >
                            عرض الكل ({list.length})
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* VIEW 4: Item x Party Matrix (حسب الصنف والعميل/المورد) */}
          {unifiedViewMode === 'summary_by_item_party' && (
            <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
                <div className="flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-[#B3861B]" />
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    التقرير التفصيلي حسب الصنف والعميل / المورد (بعملة تعامل كل طرف + صافي الفلتر)
                  </h2>
                </div>
                <span className="text-xs font-mono-num text-slate-600">
                  {unifiedReport.itemPartyMatrix.length} سطر · جمل العدد:{' '}
                  {unifiedReport.totals.totalQtyAll}
                </span>
              </div>

              {unifiedReport.itemPartyMatrix.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  لا توجد معاملات مطابقة للفلاتر المحددة.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-3 px-4 text-right font-semibold">الصنف · الكود</th>
                        <th className="py-3 px-3 text-right font-semibold">العميل / المورد · الفئة</th>
                        <th className="py-3 px-2.5 text-center font-semibold">جمل العدد</th>
                        <th className="py-3 px-2.5 text-center font-semibold">وارد</th>
                        <th className="py-3 px-2.5 text-center font-semibold">صادر</th>
                        <th className="py-3 px-3 text-left font-semibold">
                          صافي المبيعات (بعملتها)
                        </th>
                        <th className="py-3 px-4 text-left font-semibold">
                          صافي المشتريات (بعملتها)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unifiedReport.itemPartyMatrix.slice(0, visibleReportRows).map((r) => (
                        <tr key={r.key} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedProductId(r.productId);
                                if (r.partyId) {
                                  setUnifiedPartyId(r.partyId);
                                } else {
                                  setUnifiedSearch(r.partyName);
                                }
                                setUnifiedViewMode('detailed_ledger');
                              }}
                              className="text-right hover:text-sky-700"
                            >
                              <div className="font-semibold text-slate-900">{r.productName}</div>
                              {r.sku && (
                                <div className="text-[10px] font-mono-num text-slate-400">
                                  {r.sku}
                                </div>
                              )}
                            </button>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-800">{r.partyName}</div>
                            <div className="text-[10px] text-slate-500">{r.partyCategory}</div>
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-sky-900 bg-sky-50/50">
                            {r.qtyTotalCount}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-emerald-700">
                            {r.qtyIn > 0 ? `+${r.qtyIn}` : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono-num text-amber-700">
                            {r.qtyOut > 0 ? `-${r.qtyOut}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-bold text-sky-800" dir="ltr">
                            {renderNativeCurrencyList(r.byCurrency, 'salesNet')}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono-num font-bold text-amber-800" dir="ltr">
                            {renderNativeCurrencyList(r.byCurrency, 'purchasesNet')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                        <td colSpan={2} className="py-3 px-4">
                          الإجمالي الكلي
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-sky-900">
                          {unifiedReport.totals.totalQtyAll}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-emerald-800">
                          +{unifiedReport.totals.totalQtyIn}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-amber-800">
                          -{unifiedReport.totals.totalQtyOut}
                        </td>
                        <td className="py-3 px-3 text-left font-mono-num text-sky-900" dir="ltr">
                          {renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesNet')}
                        </td>
                        <td className="py-3 px-4 text-left font-mono-num text-amber-800" dir="ltr">
                          {renderNativeCurrencyList(
                            unifiedReport.totals.byCurrency,
                            'purchasesNet'
                          )}
                        </td>
                      </tr>
                      <tr className="bg-amber-50/75 font-extrabold text-slate-900 border-t border-amber-200">
                        <td colSpan={3} className="py-2.5 px-4 text-xs">
                          صافي الفلتر (الصنف × العميل/المورد)
                        </td>
                        <td colSpan={2} className="py-2.5 px-2.5 text-center font-mono-num text-xs" dir="ltr">
                          صافي الكمية:{' '}
                          {unifiedReport.totals.netQtyDelta > 0
                            ? `+${unifiedReport.totals.netQtyDelta}`
                            : unifiedReport.totals.netQtyDelta}
                        </td>
                        <td colSpan={2} className="py-2.5 px-4 text-left font-mono-num" dir="ltr">
                          {renderNativeCurrencyList(
                            unifiedReport.totals.byCurrency,
                            'netFilterBalance'
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                  {unifiedReport.itemPartyMatrix.length > visibleReportRows && (
                    <div className="no-print px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 font-mono-num">
                        معروض {Math.min(visibleReportRows, unifiedReport.itemPartyMatrix.length)} من أصل {unifiedReport.itemPartyMatrix.length} سطر
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setVisibleReportRows((prev) => prev + 100)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                        >
                          عرض +100 سطر
                        </button>
                        <button
                          type="button"
                          onClick={() => setVisibleReportRows(unifiedReport.itemPartyMatrix.length)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                        >
                          عرض الكل ({unifiedReport.itemPartyMatrix.length})
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* VIEW 5: Detailed Chronological Movement Ledger (حركة الصنف التفصيلية الشاملة) */}
          {unifiedViewMode === 'detailed_ledger' && (
            <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#B3861B]" />
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    كشف حركة الصنف الشامل (بعملة الفاتورة الأصلية: دولار / يمني / سعودي){' '}
                    {unifiedReport.selectedProduct
                      ? `— ${unifiedReport.selectedProduct.name}`
                      : '— جميع الأصناف'}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 font-mono-num">
                  <span className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-900 border border-sky-200 font-bold">
                    جمل العدد: {unifiedReport.totals.totalQtyAll} قطعة
                  </span>
                  {unifiedReport.isTrueStockLedger && (
                    <span>
                      رصيد ما قبل الفترة:{' '}
                      <strong className="text-slate-900">{unifiedReport.openingBalanceAtStart}</strong>
                    </span>
                  )}
                  <span>
                    {movementDateFrom || 'البداية'} ← {movementDateTo || todayISO()}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setMovementPrintModal({
                        mode: 'current_ledger',
                        partyId: unifiedPartyId || undefined,
                      })
                    }
                    className="no-print px-3 py-1.5 text-[11px] font-bold bg-[#111214] hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/40 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة الحركة</span>
                  </button>
                </div>
              </div>

              {unifiedReport.rows.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  لا توجد حركات مسجلة ضمن معايير البحث والفلترة المحددة.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3 text-right font-semibold">التاريخ</th>
                        <th className="py-2.5 px-3 text-right font-semibold">المرجع</th>
                        <th className="py-2.5 px-3 text-right font-semibold">نوع الحركة</th>
                        {!selectedProductId && (
                          <th className="py-2.5 px-3 text-right font-semibold">الصنف</th>
                        )}
                        <th className="py-2.5 px-3 text-right font-semibold">العميل / المورد</th>
                        <th className="py-2.5 px-2.5 text-center font-semibold">العملة</th>
                        <th className="py-2.5 px-2.5 text-center font-semibold">جمل العدد</th>
                        <th className="py-2.5 px-2.5 text-center font-semibold">وارد</th>
                        <th className="py-2.5 px-2.5 text-center font-semibold">صادر</th>
                        {selectedProductId && (
                          <th className="py-2.5 px-2.5 text-center font-semibold">
                            {unifiedReport.isTrueStockLedger ? 'الرصيد التراكمي' : 'صافي الفلتر'}
                          </th>
                        )}
                        <th className="py-2.5 px-3 text-left font-semibold">
                          سعر الوحدة (بعملة الفاتورة)
                        </th>
                        <th className="py-2.5 px-3 text-left font-semibold">
                          الإجمالي (بعملة الفاتورة)
                        </th>
                        <th className="py-2.5 px-3 text-center font-semibold no-print">فتح المستند</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unifiedReport.rows.slice(0, visibleReportRows).map((r) => {
                        const curBadge = CURRENCY_BADGE_LABELS[r.currency] || CURRENCY_BADGE_LABELS.YER;
                        const linkedVouchers = getLinkedVouchers(r.refNo);
                        const canOpenDoc = Boolean(r.sourceInvoice || r.sourceRepair || linkedVouchers.length > 0);
                        return (
                          <tr key={r.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-mono-num text-slate-600 whitespace-nowrap">
                              {r.date}
                            </td>
                            <td className="py-2.5 px-3 font-mono-num font-semibold text-sky-700 whitespace-nowrap">
                              {canOpenDoc ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (r.sourceInvoice) {
                                      setViewingDoc({ kind: 'invoice', invoice: r.sourceInvoice });
                                    } else if (r.sourceRepair) {
                                      setViewingDoc({ kind: 'repair', repair: r.sourceRepair });
                                    } else if (linkedVouchers[0]) {
                                      setViewingDoc({ kind: 'voucher', voucher: linkedVouchers[0] });
                                    }
                                  }}
                                  className="hover:underline inline-flex items-center gap-1 text-sky-700"
                                  title="فتح المستند الأصلي"
                                >
                                  <span>{r.refNo}</span>
                                  <ExternalLink className="w-3 h-3 no-print" />
                                </button>
                              ) : (
                                r.refNo
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${
                                  r.direction === 'in'
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                                }`}
                              >
                                {r.movementLabel}
                              </span>
                            </td>
                            {!selectedProductId && (
                              <td className="py-2.5 px-3 font-medium text-slate-900">
                                <button
                                  type="button"
                                  onClick={() => setSelectedProductId(r.productId)}
                                  className="text-right hover:text-sky-700 hover:underline"
                                >
                                  {r.productName}
                                </button>
                                {r.imei && (
                                  <div className="text-[10px] font-mono-num text-slate-500" dir="ltr">
                                    IMEI: {r.imei}
                                  </div>
                                )}
                              </td>
                            )}
                            <td className="py-2.5 px-3 text-slate-800">
                              <div className="font-medium">{r.partyName}</div>
                              <div className="text-[10px] text-slate-400">
                                {r.partyCategory} · {WAREHOUSE_LABELS[r.warehouse]}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${curBadge.badgeClass}`}
                              >
                                {curBadge.label}
                              </span>
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-sky-900 bg-sky-50/40">
                              {r.qty}
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-emerald-700">
                              {r.qtyIn > 0 ? `+${r.qtyIn}` : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-amber-700">
                              {r.qtyOut > 0 ? `-${r.qtyOut}` : '—'}
                            </td>
                            {selectedProductId && (
                              <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-slate-900">
                                {r.runningBalance}
                              </td>
                            )}
                            <td className="py-2.5 px-3 text-left font-mono-num text-slate-800 font-semibold" dir="ltr">
                              {formatMoney(r.unitPriceNative, r.currency)}
                            </td>
                            <td
                              className="py-2.5 px-3 text-left font-mono-num font-bold text-slate-900"
                              dir="ltr"
                            >
                              {formatMoney(r.totalNative, r.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-center no-print whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {r.sourceInvoice && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setViewingDoc({ kind: 'invoice', invoice: r.sourceInvoice! })
                                    }
                                    className="px-2 py-1 text-[10px] font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md inline-flex items-center gap-1"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>فتح الفاتورة</span>
                                  </button>
                                )}
                                {r.sourceRepair && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setViewingDoc({ kind: 'repair', repair: r.sourceRepair! })
                                    }
                                    className="px-2 py-1 text-[10px] font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-md inline-flex items-center gap-1"
                                  >
                                    <Wrench className="w-3 h-3" />
                                    <span>فتح البطاقة</span>
                                  </button>
                                )}
                                {linkedVouchers.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setViewingDoc({
                                        kind: 'voucher',
                                        voucher: linkedVouchers[0],
                                      })
                                    }
                                    className="px-2 py-1 text-[10px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md inline-flex items-center gap-1"
                                    title={`فتح السند المرتبط (${linkedVouchers[0].voucherNo})`}
                                  >
                                    <Receipt className="w-3 h-3" />
                                    <span>فتح السند</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                        <td colSpan={selectedProductId ? 5 : 6} className="py-3 px-3">
                          الإجمالي ({unifiedReport.rows.length} حركة · جمل العدد:{' '}
                          {unifiedReport.totals.totalQtyAll} قطعة)
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-sky-900">
                          {unifiedReport.totals.totalQtyAll}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-emerald-800">
                          +{unifiedReport.totals.totalQtyIn}
                        </td>
                        <td className="py-3 px-2.5 text-center font-mono-num text-amber-800">
                          -{unifiedReport.totals.totalQtyOut}
                        </td>
                        {selectedProductId && (
                          <td className="py-3 px-2.5 text-center font-mono-num">
                            {unifiedReport.closingBalanceAtEnd}
                          </td>
                        )}
                        <td className="py-3 px-3" />
                        <td className="py-3 px-3 text-left font-mono-num" dir="ltr">
                          {unifiedScope === 'sales' ? (
                            renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'salesNet')
                          ) : unifiedScope === 'purchases' ? (
                            renderNativeCurrencyList(
                              unifiedReport.totals.byCurrency,
                              'purchasesNet'
                            )
                          ) : (
                            renderNativeCurrencyList(unifiedReport.totals.byCurrency, 'netTotal')
                          )}
                        </td>
                        <td className="py-3 px-2 no-print" />
                      </tr>
                      <tr className="bg-amber-50/75 font-extrabold text-slate-900 border-t border-amber-200">
                        <td colSpan={selectedProductId ? 5 : 6} className="py-2.5 px-3 text-xs">
                          صافي الفلتر في الكشف التفصيلي
                        </td>
                        <td colSpan={3} className="py-2.5 px-2.5 text-center font-mono-num text-xs" dir="ltr">
                          صافي الكمية:{' '}
                          {unifiedReport.totals.netQtyDelta > 0
                            ? `+${unifiedReport.totals.netQtyDelta}`
                            : unifiedReport.totals.netQtyDelta}
                        </td>
                        {selectedProductId && <td />}
                        <td colSpan={2} className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                          {renderNativeCurrencyList(
                            unifiedReport.totals.byCurrency,
                            'netFilterBalance'
                          )}
                        </td>
                        <td className="py-2.5 px-2 no-print" />
                      </tr>
                    </tfoot>
                  </table>
                  {unifiedReport.rows.length > visibleReportRows && (
                    <div className="no-print px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 font-mono-num">
                        معروض {Math.min(visibleReportRows, unifiedReport.rows.length)} من أصل {unifiedReport.rows.length} حركة
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setVisibleReportRows((prev) => prev + 100)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                        >
                          عرض +100 حركة
                        </button>
                        <button
                          type="button"
                          onClick={() => setVisibleReportRows(unifiedReport.rows.length)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                        >
                          عرض الكل ({unifiedReport.rows.length})
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Income Statement */}
      {reportTab === 'income' && (
        <div className="space-y-5">
          {/* Standalone Maintenance Workshop Profitability Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5">
              <div className="text-xs text-slate-500">إجمالي الإيرادات (مبيعات + صيانة)</div>
              <div className="font-mono-num text-xl font-bold text-emerald-700 mt-1" dir="ltr">
                {formatMoney(financials.totalRevenue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5">
              <div className="text-xs text-slate-500">إجمالي التكاليف والمصروفات</div>
              <div className="font-mono-num text-xl font-bold text-slate-900 mt-1" dir="ltr">
                {formatMoney(financials.totalExpense, currency)}
              </div>
            </div>
            <div className="bg-[#111214] text-white border border-[#D9B23B]/40 rounded-2xl p-5">
              <div className="text-xs text-[#F4D87B] font-semibold">صافي الربح الإجمالي</div>
              <div
                className={`font-mono-num text-xl font-extrabold mt-1 ${
                  financials.netProfit >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
                dir="ltr"
              >
                {formatMoney(financials.netProfit, currency)}
              </div>
              <div className="text-[11px] text-slate-300 mt-1">
                منه صافي ربح ورشة الصيانة:{' '}
                <strong className="font-mono-num text-emerald-300" dir="ltr">
                  {formatMoney(financials.maintNet, currency)}
                </strong>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 font-display text-sm font-bold text-slate-900">
                الإيرادات
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {financials.revenues.map((a) => (
                  <div key={a.id} className="px-5 py-3 flex justify-between">
                    <span>
                      <span className="font-mono-num text-slate-400 ml-2">{a.code}</span>
                      {a.name}
                    </span>
                    <span className="font-mono-num font-semibold text-emerald-700" dir="ltr">
                      {formatMoney(a.balance, currency)}
                    </span>
                  </div>
                ))}
                <div className="px-5 py-3 bg-slate-50 font-bold flex justify-between">
                  <span>إجمالي الإيرادات</span>
                  <span className="font-mono-num" dir="ltr">
                    {formatMoney(financials.totalRevenue, currency)}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 font-display text-sm font-bold text-slate-900">
                التكاليف والمصروفات التشغيلية
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {financials.expenses.map((a) => (
                  <div key={a.id} className="px-5 py-3 flex justify-between">
                    <span>
                      <span className="font-mono-num text-slate-400 ml-2">{a.code}</span>
                      {a.name}
                    </span>
                    <span className="font-mono-num font-semibold text-slate-900" dir="ltr">
                      {formatMoney(a.balance, currency)}
                    </span>
                  </div>
                ))}
                <div className="px-5 py-3 bg-slate-50 font-bold flex justify-between">
                  <span>إجمالي المصروفات</span>
                  <span className="font-mono-num" dir="ltr">
                    {formatMoney(financials.totalExpense, currency)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Trial Balance */}
      {reportTab === 'trial' && (
        <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900">
              ميزان المراجعة بالأرصدة — {settings.companyName}
            </h2>
            <span className="text-xs font-mono-num text-slate-500">{todayISO()}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 text-right font-semibold">رقم الحساب</th>
                  <th className="py-3 px-3 text-right font-semibold">اسم الحساب</th>
                  <th className="py-3 px-3 text-right font-semibold">التصنيف</th>
                  <th className="py-3 px-3 text-left font-semibold">رصيد مدين</th>
                  <th className="py-3 px-4 text-left font-semibold">رصيد دائن</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {financials.trialRows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono-num text-slate-600">{r.code}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{r.name}</td>
                    <td className="py-2.5 px-3 text-slate-500">{ACCOUNT_TYPE_LABELS[r.type]}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                      {r.debit > 0 ? formatMoney(r.debit, currency) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-left font-mono-num" dir="ltr">
                      {r.credit > 0 ? formatMoney(r.credit, currency) : '—'}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                  <td colSpan={3} className="py-3 px-4">
                    المجموع الكلي لميزان المراجعة
                  </td>
                  <td className="py-3 px-3 text-left font-mono-num" dir="ltr">
                    {formatMoney(financials.trialDebit, currency)}
                  </td>
                  <td className="py-3 px-4 text-left font-mono-num" dir="ltr">
                    {formatMoney(financials.trialCredit, currency)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Balance Sheet */}
      {reportTab === 'balance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 font-display text-sm font-bold text-slate-900">
              الأصول (الموجودات)
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {financials.assets.map((a) => (
                <div key={a.id} className="px-5 py-3 flex justify-between">
                  <span>
                    <span className="font-mono-num text-slate-400 ml-2">{a.code}</span>
                    {a.name}
                  </span>
                  <span className="font-mono-num font-semibold" dir="ltr">
                    {formatMoney(a.balance, currency)}
                  </span>
                </div>
              ))}
              <div className="px-5 py-3 bg-slate-50 font-bold flex justify-between">
                <span>إجمالي الأصول</span>
                <span className="font-mono-num text-sky-700" dir="ltr">
                  {formatMoney(financials.totalAssets, currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 font-display text-sm font-bold text-slate-900">
              الخصوم وحقوق الملكية
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {financials.liabilities.map((a) => (
                <div key={a.id} className="px-5 py-3 flex justify-between">
                  <span>
                    <span className="font-mono-num text-slate-400 ml-2">{a.code}</span>
                    {a.name}
                  </span>
                  <span className="font-mono-num font-semibold" dir="ltr">
                    {formatMoney(a.balance, currency)}
                  </span>
                </div>
              ))}
              {financials.equity.map((a) => (
                <div key={a.id} className="px-5 py-3 flex justify-between">
                  <span>
                    <span className="font-mono-num text-slate-400 ml-2">{a.code}</span>
                    {a.name}
                  </span>
                  <span className="font-mono-num font-semibold" dir="ltr">
                    {formatMoney(a.balance, currency)}
                  </span>
                </div>
              ))}
              <div className="px-5 py-3 flex justify-between text-emerald-700 font-medium">
                <span>أرباح / خسائر الفترة الحالية</span>
                <span className="font-mono-num font-semibold" dir="ltr">
                  {formatMoney(financials.netProfit, currency)}
                </span>
              </div>
              <div className="px-5 py-3 bg-slate-50 font-bold flex justify-between">
                <span>إجمالي الخصوم وحقوق الملكية</span>
                <span className="font-mono-num text-sky-700" dir="ltr">
                  {formatMoney(financials.totalLiabilities + financials.totalEquity, currency)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Daily Comprehensive Detailed Report (PDF + Auto WhatsApp + Local Archive) */}
      {reportTab === 'daily' && (
        <DailyComprehensiveReportPanel
          dateISO={dailyDate}
          onDateChange={setDailyDate}
          invoices={invoices}
          repairs={repairs}
          vouchers={vouchers}
          installments={installments}
          settings={settings}
          controller={dailyReportController}
          onOpenInvoice={(inv) => setViewingDoc({ kind: 'invoice', invoice: inv })}
          onOpenRepair={(rep) => setViewingDoc({ kind: 'repair', repair: rep })}
          onOpenVoucher={(v) => setViewingDoc({ kind: 'voucher', voucher: v })}
        />
      )}

      {/* Multi-Currency & Exchange Rates Financial Report */}
      {reportTab === 'currencies' && (
        <div className="space-y-6">
          {/* Summary by Currency */}
          <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900">
                  ملخص حركة الفواتير حسب العملة وأسعار الصرف
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  توحيد جميع الفواتير متعددة العملات إلى العملة الأساسية ({currency}) وفق سعر الصرف الموثّق لكل فاتورة
                </p>
              </div>
            </div>

            {currencyAnalytics.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لا توجد فواتير مسجلة لعرض تحليل العملات.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 text-right font-semibold">العملة</th>
                      <th className="py-3 px-3 text-center font-semibold">عدد الفواتير</th>
                      <th className="py-3 px-3 text-left font-semibold">سعر الصرف الحالي (الإعدادات)</th>
                      <th className="py-3 px-3 text-left font-semibold">متوسط سعر الصرف المطبق</th>
                      <th className="py-3 px-3 text-left font-semibold">الإجمالي بعملة الفاتورة</th>
                      <th className="py-3 px-4 text-left font-semibold">المعادل ({currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {currencyAnalytics.map((row) => (
                      <tr key={row.code}>
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {CURRENCY_NAMES[row.code]}
                        </td>
                        <td className="py-3 px-3 text-center font-mono-num">{row.count}</td>
                        <td className="py-3 px-3 text-left font-mono-num text-slate-600" dir="ltr">
                          {effectiveRates[row.code]}
                        </td>
                        <td className="py-3 px-3 text-left font-mono-num text-slate-800" dir="ltr">
                          {row.avgRate}
                        </td>
                        <td className="py-3 px-3 text-left font-mono-num font-semibold text-slate-900" dir="ltr">
                          {formatMoney(row.totalOriginal, row.code)}
                        </td>
                        <td className="py-3 px-4 text-left font-mono-num font-bold text-sky-700" dir="ltr">
                          {formatMoney(row.totalBase, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Detailed Per-Invoice Exchange Rate Ledger */}
          <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display text-sm font-bold text-slate-900">
                تفاصيل أسعار الصرف المرتبطة بكل فاتورة
              </h3>
            </div>
            {(() => {
              const activeCurrencyInvoices = invoices.filter(isInvoiceActive);
              if (activeCurrencyInvoices.length === 0) {
                return <div className="p-8 text-center text-xs text-slate-500">لا توجد فواتير مسجلة.</div>;
              }
              return (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-4 text-right font-medium">رقم الفاتورة</th>
                      <th className="py-2.5 px-3 text-right font-medium">التاريخ</th>
                      <th className="py-2.5 px-3 text-right font-medium">النوع · الطرف</th>
                      <th className="py-2.5 px-3 text-right font-medium">العملة</th>
                      <th className="py-2.5 px-3 text-left font-medium">سعر الصرف</th>
                      <th className="py-2.5 px-3 text-left font-medium">القيمة الأصلية</th>
                      <th className="py-2.5 px-4 text-left font-medium">المعادل ({currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeCurrencyInvoices.slice(0, visibleReportRows).map((inv) => {
                      const fx =
                        Number(inv.exchangeRateAtTime) > 0
                          ? Number(inv.exchangeRateAtTime)
                          : inv.exchangeRate && inv.exchangeRate > 0
                          ? inv.exchangeRate
                          : 1;
                      return (
                        <tr key={inv.id}>
                          <td className="py-2.5 px-4 font-mono-num font-semibold text-sky-700">
                            <button
                              type="button"
                              onClick={() => setViewingDoc({ kind: 'invoice', invoice: inv })}
                              className="hover:underline inline-flex items-center gap-1"
                              title="فتح الفاتورة الأصلية"
                            >
                              <span>{inv.invoiceNo}</span>
                              <ExternalLink className="w-3 h-3 no-print" />
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-600">{inv.date}</td>
                          <td className="py-2.5 px-3 text-slate-800">
                            {INVOICE_TYPE_LABELS[inv.invoiceType]} · {inv.partyName}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num font-medium text-slate-900">
                            {inv.currency}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num text-slate-700" dir="ltr">
                            1 {inv.currency} = {fx} {currency}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-slate-900" dir="ltr">
                            {formatMoney(inv.total, inv.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-left font-mono-num font-bold text-emerald-700" dir="ltr">
                            {formatMoney(convertToBase(inv.total, fx), currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {activeCurrencyInvoices.length > visibleReportRows && (
                  <div className="no-print px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600 font-mono-num">
                      معروض {Math.min(visibleReportRows, activeCurrencyInvoices.length)} من أصل {activeCurrencyInvoices.length} فاتورة
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setVisibleReportRows((prev) => prev + 100)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                      >
                        عرض +100 فاتورة
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibleReportRows(activeCurrencyInvoices.length)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                      >
                        عرض الكل ({activeCurrencyInvoices.length})
                      </button>
                    </div>
                  </div>
                )}
              </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Official Crystal A4 Print Signatures Footer */}
      <div className="hidden print:grid grid-cols-3 gap-8 pt-8 mt-6 border-t-2 border-slate-900 text-center text-xs text-slate-900">
        <div>
          <div className="font-bold">إعداد المحاسب</div>
          <div className="mt-6 border-t border-slate-500 pt-1">التوقيع</div>
        </div>
        <div>
          <div className="font-bold">المراجعة والتدقيق</div>
          <div className="mt-6 border-t border-slate-500 pt-1">التوقيع</div>
        </div>
        <div>
          <div className="font-bold">اعتماد الإدارة</div>
          <div className="mt-6 border-t border-slate-500 pt-1">الختم والتوقيع</div>
        </div>
      </div>

      {/* Original Document Viewer Modal (Invoice / Voucher / Repair Card) */}
      {viewingDoc && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          dir="rtl"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewingDoc(null);
          }}
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {viewingDoc.kind === 'invoice' && <FileText className="w-5 h-5 text-sky-400 shrink-0" />}
                {viewingDoc.kind === 'voucher' && <Receipt className="w-5 h-5 text-emerald-400 shrink-0" />}
                {viewingDoc.kind === 'repair' && <Wrench className="w-5 h-5 text-violet-400 shrink-0" />}
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm truncate">
                    {viewingDoc.kind === 'invoice' &&
                      `${INVOICE_TYPE_LABELS[viewingDoc.invoice.invoiceType]} · ${viewingDoc.invoice.invoiceNo}`}
                    {viewingDoc.kind === 'voucher' &&
                      `${VOUCHER_TYPE_LABELS[viewingDoc.voucher.voucherType]} · ${viewingDoc.voucher.voucherNo}`}
                    {viewingDoc.kind === 'repair' &&
                      `${REPAIR_CARD_TYPE_LABELS[viewingDoc.repair.cardType]} · ${viewingDoc.repair.ticketNo}`}
                  </div>
                  <div className="text-[11px] text-slate-300 font-mono-num">
                    {viewingDoc.kind === 'invoice' && `${viewingDoc.invoice.date} · ${viewingDoc.invoice.partyName}`}
                    {viewingDoc.kind === 'voucher' &&
                      `${viewingDoc.voucher.date}${viewingDoc.voucher.partyName ? ` · ${viewingDoc.voucher.partyName}` : ''}`}
                    {viewingDoc.kind === 'repair' &&
                      `${viewingDoc.repair.customerName} · ${REPAIR_STATUS_LABELS[viewingDoc.repair.status]}`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingDoc(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
                title="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {viewingDoc.kind === 'invoice' && (() => {
                const inv = viewingDoc.invoice;
                const invCur = inv.currency || currency;
                const relatedVouchers = getLinkedVouchers(inv.invoiceNo);
                return (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                      <div>
                        <div className="text-[10px] text-slate-500">العميل / المورد</div>
                        <div className="font-bold text-slate-900 mt-0.5">{inv.partyName}</div>
                        {inv.partyPhone && (
                          <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                            {inv.partyPhone}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">طريقة الدفع والمستودع</div>
                        <div className="font-semibold text-slate-800 mt-0.5">
                          {PAYMENT_METHOD_LABELS[inv.paymentMethod]} · {WAREHOUSE_LABELS[inv.warehouse]}
                        </div>
                        {inv.cashbox && (
                          <div className="text-[11px] text-slate-500">{CASHBOX_LABELS[inv.cashbox]}</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">العملة وسعر الصرف</div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {CURRENCY_NAMES[invCur]} ({invCur})
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                          FX: {inv.exchangeRate || 1}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">الإجمالي / المدفوع / المتبقي</div>
                        <div className="font-mono-num font-bold text-slate-900 mt-0.5" dir="ltr">
                          {formatMoney(inv.total, invCur)}
                        </div>
                        <div className="text-[11px] font-mono-num" dir="ltr">
                          <span className="text-emerald-700">{formatMoney(inv.paidAmount, invCur)}</span>
                          {' · '}
                          <span className={inv.remainingAmount > 0 ? 'text-rose-700 font-bold' : 'text-slate-500'}>
                            {formatMoney(inv.remainingAmount, invCur)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                            <th className="py-2 px-2.5 text-center w-10">#</th>
                            <th className="py-2 px-3 text-right">الصنف</th>
                            <th className="py-2 px-2.5 text-center">الرمز / IMEI</th>
                            <th className="py-2 px-2.5 text-center">الكمية</th>
                            <th className="py-2 px-3 text-left">سعر الوحدة</th>
                            <th className="py-2 px-3 text-left">الإجمالي</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inv.items.map((it, idx) => (
                            <tr key={`${inv.id}-item-${idx}`}>
                              <td className="py-2 px-2.5 text-center font-mono-num text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-900">{it.name}</td>
                              <td className="py-2 px-2.5 text-center font-mono-num text-slate-600">
                                {it.imei || it.sku || '—'}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono-num font-bold">{it.qty}</td>
                              <td className="py-2 px-3 text-left font-mono-num" dir="ltr">
                                {formatMoney(it.unitPrice, invCur)}
                              </td>
                              <td className="py-2 px-3 text-left font-mono-num font-bold text-slate-900" dir="ltr">
                                {formatMoney(it.total, invCur)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {((inv.discount ?? 0) > 0 || (inv.tax ?? 0) > 0 || inv.notes) && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-amber-900 flex flex-wrap gap-x-5 gap-y-1">
                        {(inv.discount ?? 0) > 0 && (
                          <span>
                            الخصم:{' '}
                            <strong className="font-mono-num">
                              {formatMoney(inv.discount ?? 0, invCur)}
                            </strong>
                          </span>
                        )}
                        {(inv.tax ?? 0) > 0 && (
                          <span>
                            الضريبة:{' '}
                            <strong className="font-mono-num">
                              {formatMoney(inv.tax ?? 0, invCur)}
                            </strong>
                          </span>
                        )}
                        {inv.notes && <span>ملاحظات: {inv.notes}</span>}
                      </div>
                    )}

                    {relatedVouchers.length > 0 && (
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2">
                        <div className="font-bold text-emerald-900 flex items-center gap-1.5">
                          <Receipt className="w-4 h-4" />
                          <span>الأسناد المرتبطة بهذه الفاتورة ({relatedVouchers.length}):</span>
                        </div>
                        <div className="space-y-1.5">
                          {relatedVouchers.map((rv) => (
                            <div
                              key={rv.id}
                              className="bg-white border border-emerald-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div>
                                <span className="font-bold text-emerald-900">
                                  {VOUCHER_TYPE_LABELS[rv.voucherType]} ·{' '}
                                  <span className="font-mono-num">{rv.voucherNo}</span>
                                </span>
                                <span className="text-slate-500 mr-2 font-mono-num">{rv.date}</span>
                                <div className="text-[11px] text-slate-600">{rv.description}</div>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono-num font-bold text-emerald-800" dir="ltr">
                                  {formatMoney(rv.totalAmount, rv.currency || currency)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setViewingDoc({ kind: 'voucher', voucher: rv })}
                                  className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md inline-flex items-center gap-1"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>فتح السند</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}

              {viewingDoc.kind === 'voucher' && (() => {
                const v = viewingDoc.voucher;
                const vCur = v.currency || currency;
                const sourceInv = v.sourceRef
                  ? invoices.find(
                      (i) =>
                        i &&
                        (i as { isDeleted?: boolean }).isDeleted !== true &&
                        String(i.invoiceNo || '').trim().toUpperCase() ===
                          String(v.sourceRef || '').trim().toUpperCase()
                    )
                  : undefined;
                return (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-emerald-50/60 border border-emerald-200 rounded-xl p-3">
                      <div>
                        <div className="text-[10px] text-slate-500">نوع السند والرقم</div>
                        <div className="font-bold text-emerald-950 mt-0.5">
                          {VOUCHER_TYPE_LABELS[v.voucherType]}
                        </div>
                        <div className="font-mono-num text-[11px] text-emerald-800">{v.voucherNo}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">الصندوق والعملة</div>
                        <div className="font-semibold text-slate-800 mt-0.5">
                          {CASHBOX_LABELS[v.cashbox]} · {vCur}
                        </div>
                        {v.partyName && <div className="text-[11px] text-slate-600">{v.partyName}</div>}
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">المبلغ الإجمالي</div>
                        <div className="font-mono-num font-extrabold text-emerald-900 text-sm mt-0.5" dir="ltr">
                          {formatMoney(v.totalAmount, vCur)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">المرجع</div>
                        <div className="font-mono-num text-slate-800 mt-0.5">{v.sourceRef || '—'}</div>
                        {sourceInv && (
                          <button
                            type="button"
                            onClick={() => setViewingDoc({ kind: 'invoice', invoice: sourceInv })}
                            className="mt-1 text-[11px] text-sky-700 hover:underline inline-flex items-center gap-1"
                          >
                            <FileText className="w-3 h-3" />
                            <span>فتح الفاتورة {sourceInv.invoiceNo}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {v.description && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-800">
                        <span className="font-bold">البيان: </span>
                        {v.description}
                      </div>
                    )}

                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                            <th className="py-2 px-3 text-center w-24">رمز الحساب</th>
                            <th className="py-2 px-3 text-right">الحساب</th>
                            <th className="py-2 px-3 text-right">البيان / الطرف</th>
                            <th className="py-2 px-3 text-left">مدين</th>
                            <th className="py-2 px-3 text-left">دائن</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {v.lines.map((ln, idx) => (
                            <tr key={`${v.id}-line-${idx}`}>
                              <td className="py-2 px-3 text-center font-mono-num text-slate-600">
                                {ln.accountCode}
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-900">{ln.accountName}</td>
                              <td className="py-2 px-3 text-slate-600">
                                {ln.partyName ? `${ln.partyName} — ` : ''}
                                {ln.memo || v.description}
                              </td>
                              <td className="py-2 px-3 text-left font-mono-num font-bold text-sky-700" dir="ltr">
                                {ln.debit > 0 ? formatMoney(ln.debit, ln.currency || vCur) : '—'}
                              </td>
                              <td className="py-2 px-3 text-left font-mono-num font-bold text-emerald-700" dir="ltr">
                                {ln.credit > 0 ? formatMoney(ln.credit, ln.currency || vCur) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}

              {viewingDoc.kind === 'repair' && (() => {
                const rep = viewingDoc.repair;
                const repCur = rep.currency || currency;
                const relatedVouchers = getLinkedVouchers(rep.ticketNo);
                return (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-violet-50/70 border border-violet-200 rounded-xl p-3">
                      <div>
                        <div className="text-[10px] text-slate-500">العميل</div>
                        <div className="font-bold text-slate-900 mt-0.5">{rep.customerName}</div>
                        {rep.customerPhone && (
                          <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                            {rep.customerPhone}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">الجهاز والفني</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {[rep.deviceBrand, rep.deviceModel].filter(Boolean).join(' ')}
                        </div>
                        {rep.technicianName && (
                          <div className="text-[11px] text-slate-600">الفني: {rep.technicianName}</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">الأجور وقطع الغيار</div>
                        <div className="font-mono-num text-slate-800 mt-0.5" dir="ltr">
                          أجور: {formatMoney(rep.laborCost || 0, repCur)}
                        </div>
                        <div className="font-mono-num text-slate-700" dir="ltr">
                          قطع: {formatMoney(rep.partsCost || 0, repCur)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">الإجمالي والمدفوع</div>
                        <div className="font-mono-num font-bold text-slate-900 mt-0.5" dir="ltr">
                          {formatMoney(rep.totalCost, repCur)}
                        </div>
                        <div className="font-mono-num text-[11px]" dir="ltr">
                          <span className="text-emerald-700">{formatMoney(rep.advancePaid, repCur)}</span>
                          {' · '}
                          <span className={rep.remainingAmount > 0 ? 'text-rose-700 font-bold' : 'text-slate-500'}>
                            {formatMoney(rep.remainingAmount, repCur)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1">
                      <div>
                        <span className="font-bold text-slate-800">العطل المبلغ عنه: </span>
                        {rep.reportedFault}
                      </div>
                      {rep.technicalDiagnosis && (
                        <div>
                          <span className="font-bold text-slate-800">التشخيص الفني: </span>
                          {rep.technicalDiagnosis}
                        </div>
                      )}
                      {rep.notes && (
                        <div>
                          <span className="font-bold text-slate-800">ملاحظات: </span>
                          {rep.notes}
                        </div>
                      )}
                    </div>

                    {rep.partsUsed && rep.partsUsed.length > 0 && (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                              <th className="py-2 px-3 text-right">قطعة الغيار</th>
                              <th className="py-2 px-3 text-center">الكمية</th>
                              <th className="py-2 px-3 text-left">السعر</th>
                              <th className="py-2 px-3 text-left">الإجمالي</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {rep.partsUsed.map((part, idx) => (
                              <tr key={`${rep.id}-part-${idx}`}>
                                <td className="py-2 px-3 font-semibold text-slate-900">{part.name}</td>
                                <td className="py-2 px-3 text-center font-mono-num">{part.qty}</td>
                                <td className="py-2 px-3 text-left font-mono-num" dir="ltr">
                                  {formatMoney(part.price, repCur)}
                                </td>
                                <td className="py-2 px-3 text-left font-mono-num font-bold" dir="ltr">
                                  {formatMoney(part.qty * part.price, repCur)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {relatedVouchers.length > 0 && (
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-1.5">
                        <div className="font-bold text-emerald-900 flex items-center gap-1.5">
                          <Receipt className="w-4 h-4" />
                          <span>الأسناد المرتبطة ببطاقة الصيانة:</span>
                        </div>
                        {relatedVouchers.map((rv) => (
                          <div
                            key={rv.id}
                            className="bg-white border border-emerald-200 rounded-lg px-3 py-2 flex items-center justify-between"
                          >
                            <span>
                              {VOUCHER_TYPE_LABELS[rv.voucherType]} ·{' '}
                              <span className="font-mono-num">{rv.voucherNo}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setViewingDoc({ kind: 'voucher', voucher: rv })}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" />
                              <span>فتح السند</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {viewingDoc.kind === 'invoice' && onOpenInvoiceInModule && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingDoc.invoice;
                      setViewingDoc(null);
                      onOpenInvoiceInModule(target);
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل في الشاشة الأصلية</span>
                  </button>
                )}
                {viewingDoc.kind === 'voucher' && onOpenVoucherInModule && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingDoc.voucher;
                      setViewingDoc(null);
                      onOpenVoucherInModule(target);
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل في الشاشة الأصلية</span>
                  </button>
                )}
                {viewingDoc.kind === 'repair' && onOpenRepairInModule && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingDoc.repair;
                      setViewingDoc(null);
                      onOpenRepairInModule(target);
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-violet-600 hover:bg-violet-700 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل في الشاشة الأصلية</span>
                  </button>
                )}

                {viewingDoc.kind === 'invoice' && onPreviewInvoice && (
                  <button
                    type="button"
                    onClick={() => onPreviewInvoice(viewingDoc.invoice)}
                    className="px-3.5 py-2 text-xs font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>معاينة وطباعة</span>
                  </button>
                )}
                {viewingDoc.kind === 'voucher' && (
                  <button
                    type="button"
                    onClick={() => setPreviewVoucher(viewingDoc.voucher)}
                    className="px-3.5 py-2 text-xs font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>معاينة وطباعة</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setViewingDoc(null)}
                className="px-4 py-2 text-xs font-semibold bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {previewVoucher && (
        <VoucherPreviewModal
          voucher={previewVoucher}
          parties={parties}
          invoices={invoices}
          vouchers={vouchers}
          settings={settings}
          onClose={() => setPreviewVoucher(null)}
        />
      )}

      {/* Compact Item Movement Filter Dialog (Matching Mobile & Desktop Quick Grouping) */}
      {customerTotalsFilterOpen && (
        <div
          className="fixed inset-0 z-[9990] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200/90 rounded-2xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#111214] text-[#F4D87B] border-b border-[#D9B23B]/35 flex items-center justify-between">
              <div className="font-display text-sm font-bold flex items-center gap-2">
                <Filter className="w-4 h-4" />
                <span>بحث وتصفية حركة الصنف</span>
              </div>
              <button
                type="button"
                onClick={() => setCustomerTotalsFilterOpen(false)}
                className="text-slate-300 hover:text-white text-xs px-2 py-1 rounded-lg hover:bg-white/10"
              >
                إغلاق
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">من تاريخ</label>
                <input
                  type="date"
                  value={cfDateFrom}
                  onChange={(e) => setCfDateFrom(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/50 focus:border-[#D9B23B]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">إلى تاريخ</label>
                <input
                  type="date"
                  value={cfDateTo}
                  onChange={(e) => setCfDateTo(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/50 focus:border-[#D9B23B]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">مجموعة الصنف</label>
                <select
                  value={cfProductCat}
                  onChange={(e) => setCfProductCat(e.target.value as 'all' | ProductCategory)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/50 focus:border-[#D9B23B]"
                >
                  <option value="all">جميع مجموعات الأصناف</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">العميل</label>
                <SearchableSelect
                  options={partyFilterOptions}
                  value={cfPartyId}
                  onChange={setCfPartyId}
                  emptyOptionLabel="جميع العملاء والموردين"
                  placeholder="اختر العميل..."
                  searchPlaceholder="ابحث عن العميل..."
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">تصنيف الحساب</label>
                <select
                  value={cfPartyCat}
                  onChange={(e) => setCfPartyCat(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/50 focus:border-[#D9B23B]"
                >
                  <option value="all">كل التصنيفات</option>
                  {allPartyCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-2 space-y-2 border-t border-slate-100">
                <label className="flex items-center gap-2.5 cursor-pointer select-none font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={cfGroupByCustomer}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCfGroupByCustomer(checked);
                      if (checked) setCfGroupByCategory(false);
                    }}
                    className="w-4 h-4 accent-[#B3861B] rounded"
                  />
                  <span>إجمالي حسب العميل (عملات منفصلة بدون خلط)</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer select-none font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={cfGroupByCategory}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCfGroupByCategory(checked);
                      if (checked) setCfGroupByCustomer(false);
                    }}
                    className="w-4 h-4 accent-[#B3861B] rounded"
                  />
                  <span>إجمالي حسب تصنيف الحساب</span>
                </label>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCustomerTotalsFilterOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-300 text-slate-700 hover:bg-white"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  setMovementDateFrom(cfDateFrom);
                  setMovementDateTo(cfDateTo);
                  setUnifiedProductCategory(cfProductCat);
                  setUnifiedPartyId(cfPartyId);
                  setUnifiedPartyCategory(cfPartyCat);
                  if (cfGroupByCategory) {
                    setUnifiedViewMode('summary_by_category');
                  } else if (cfGroupByCustomer) {
                    setUnifiedViewMode('summary_by_party');
                  } else {
                    setUnifiedViewMode('detailed_ledger');
                  }
                  setExpandedUnifiedKey(null);
                  setCustomerTotalsFilterOpen(false);
                }}
                className="px-5 py-2 text-xs font-bold rounded-xl bg-[#111214] hover:bg-slate-800 text-[#F4D87B] border border-[#D9B23B]/40"
              >
                بحث
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Customer Item Movement & Ledger Options Modal (Zero Profit/Cost) */}
      {movementPrintModal && (
        <CustomerItemMovementPrintModal
          settings={settings}
          parties={parties}
          soldItems={unifiedReport.customerSoldItems}
          ledgerRows={unifiedReport.rows}
          initialMode={movementPrintModal.mode}
          initialPartyId={movementPrintModal.partyId}
          initialPartyName={movementPrintModal.partyName}
          dateFrom={movementDateFrom}
          dateTo={movementDateTo}
          activeFilterLabel={unifiedReport.activeFilterLabel}
          onClose={() => setMovementPrintModal(null)}
        />
      )}
    </div>
  );
}
