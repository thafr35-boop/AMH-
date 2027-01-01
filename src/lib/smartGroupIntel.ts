import {
  Account,
  ALL_CASHBOXES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  convertToBase,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  InstallmentContract,
  Invoice,
  Party,
  Product,
  realTodayISO,
  RepairCard,
  resolveCurrencyCreditLimit,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import {
  computeAccountMultiCurrencyBalances,
  computeAllAccountsMultiCurrencyMap,
  computeAllPartiesMultiCurrencyMap,
  formatMultiCurrencyBalancesInline,
  SUPPORTED_CURRENCIES,
} from './multiCurrencyStatement';

export interface SmartGroupDebtorItem {
  partyId: string;
  name: string;
  phone: string;
  balancesByCurrency: Record<CurrencyCode, number>;
  balancesText: string;
  approxBaseTotal: number;
  daysSinceLastPayment: number | null;
  lastPaymentDate: string | null;
  lastInvoiceDate: string | null;
  nextReminderDate: string | null;
  reason: string;
}

export interface SmartGroupUnpaidInvoiceItem {
  invoiceNo: string;
  date: string;
  partyName: string;
  partyPhone: string;
  currency: CurrencyCode;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  daysSinceInvoice: number;
  itemsSummary: string;
}

export interface SmartGroupLowStockItem {
  name: string;
  sku: string;
  stockQty: number;
  minStock: number;
  suggestedReorderQty: number;
  costPrice: number;
  supplierName: string;
}

export interface SmartGroupStagnantItem {
  name: string;
  sku: string;
  stockQty: number;
  costPrice: number;
  tiedCapital: number;
  daysSinceLastSale: number | null;
  lastSaleDate: string | null;
}

export interface SmartGroupPartyDirectoryItem {
  partyId: string;
  name: string;
  phone: string;
  partyType: Party['partyType'];
  balancesByCurrency: Record<CurrencyCode, number>;
  balancesText: string;
  direction: 'owes_us' | 'we_owe' | 'settled';
  lastInvoiceDate: string | null;
  daysSinceLastInvoice: number | null;
  lastPaymentDate: string | null;
  daysSinceLastPayment: number | null;
}

export interface SmartGroupProductDirectoryItem {
  productId: string;
  name: string;
  sku: string;
  barcode: string;
  brand: string;
  unit: string;
  costPrice: number;
  retailPrice: number;
  semiWholesalePrice: number;
  wholesalePrice: number;
  stockQty: number;
  minStock: number;
  lastPurchasePrice: number | null;
  lastPurchaseCurrency: CurrencyCode | null;
  lastPurchaseDate: string | null;
  supplierName: string;
}

export interface SmartGroupIntelSnapshot {
  generatedAt: string;
  todayDate: string;
  companyName: string;
  baseCurrency: CurrencyCode;
  exchangeRates: Record<CurrencyCode, number>;
  cashboxesSummary: {
    totalByCurrency: Record<CurrencyCode, number>;
    totalText: string;
    breakdown: Array<{
      label: string;
      balancesText: string;
    }>;
  };
  todaySummary: {
    salesCount: number;
    salesByCurrency: Record<CurrencyCode, number>;
    salesText: string;
    receiptsCount: number;
    receiptsByCurrency: Record<CurrencyCode, number>;
    receiptsText: string;
    paymentsCount: number;
    paymentsByCurrency: Record<CurrencyCode, number>;
    paymentsText: string;
    readyRepairsCount: number;
    overdueInstallmentsCount: number;
  };
  totals: {
    totalDebtorsCount: number;
    totalDebtByCurrency: Record<CurrencyCode, number>;
    totalDebtText: string;
    totalSuppliersOwedByCurrency: Record<CurrencyCode, number>;
    totalSuppliersOwedText: string;
    totalProductsCount: number;
    lowStockCount: number;
    stagnantCount: number;
  };
  collectToday: SmartGroupDebtorItem[];
  chronicLatePayers: SmartGroupDebtorItem[];
  unpaidRecentCreditInvoices: SmartGroupUnpaidInvoiceItem[];
  lowStockProducts: SmartGroupLowStockItem[];
  stagnantProducts: SmartGroupStagnantItem[];
  allTopDebtors: SmartGroupDebtorItem[];
  partiesDirectory: SmartGroupPartyDirectoryItem[];
  productsDirectory: SmartGroupProductDirectoryItem[];
  recommendations: string[];
}

function daysBetweenISO(olderISO: string, newerISO: string): number {
  const a = new Date(`${olderISO.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${newerISO.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function formatCurMap(map: Record<CurrencyCode, number>, baseCurrency: CurrencyCode): string {
  const parts = SUPPORTED_CURRENCIES.filter((c) => Math.abs(map[c] || 0) > 0.009).map((c) =>
    formatMoney(map[c], c)
  );
  return parts.length > 0 ? parts.join(' | ') : formatMoney(0, baseCurrency);
}

function emptyCurMap(): Record<CurrencyCode, number> {
  return { YER: 0, SAR: 0, USD: 0 };
}

export function buildSmartGroupIntelSnapshot(params: {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  settings: WorkspaceSettings;
}): SmartGroupIntelSnapshot {
  const { accounts, parties, products, invoices, vouchers, repairs, installments, settings } =
    params;
  const today = realTodayISO();
  const baseCurrency = settings.baseCurrency || 'YER';
  const rates = getEffectiveRates(settings);

  const postedInvoices = invoices.filter(
    (inv) => inv && inv.status === 'posted' && (inv as { isDeleted?: boolean }).isDeleted !== true
  );
  const postedVouchers = vouchers.filter(
    (v) => v && v.status === 'posted' && (v as { isDeleted?: boolean }).isDeleted !== true
  );

  // 1. Multi-currency cashboxes (strictly unmixed)
  const totalCashByCur = emptyCurMap();
  const cashBreakdown: Array<{ label: string; balancesText: string }> = [];
  const allAccountsCurMap = computeAllAccountsMultiCurrencyMap(
    accounts,
    postedVouchers,
    postedInvoices,
    settings
  );
  for (const cb of ALL_CASHBOXES) {
    const code = CASHBOX_ACCOUNT_CODES[cb];
    const acc = accounts.find((a) => a.code === code);
    if (!acc) continue;
    const summaryMap =
      allAccountsCurMap.get(code) ||
      computeAccountMultiCurrencyBalances(
        acc,
        postedVouchers,
        postedInvoices,
        settings
      );
    const summaries = SUPPORTED_CURRENCIES.map((c) => summaryMap[c]);
    const nonZero = summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
    for (const s of summaries) {
      totalCashByCur[s.currency] += s.closingBalance;
    }
    if (nonZero.length > 0 || cb === 'main') {
      cashBreakdown.push({
        label: CASHBOX_LABELS[cb],
        balancesText: formatMultiCurrencyBalancesInline(summaries),
      });
    }
  }

  // 2. Today's activity
  const todaySalesByCur = emptyCurMap();
  let todaySalesCount = 0;
  for (const inv of postedInvoices) {
    if (inv.invoiceType === 'sale' && inv.date?.slice(0, 10) === today) {
      todaySalesCount += 1;
      const cur = inv.currency || baseCurrency;
      todaySalesByCur[cur] = (todaySalesByCur[cur] || 0) + (Number(inv.total) || 0);
    }
  }

  const todayReceiptsByCur = emptyCurMap();
  const todayPaymentsByCur = emptyCurMap();
  let todayReceiptsCount = 0;
  let todayPaymentsCount = 0;
  for (const v of postedVouchers) {
    if (v.date?.slice(0, 10) !== today) continue;
    const cur = v.currency || baseCurrency;
    const amt = Number(v.nativeAmount ?? v.totalAmount) || 0;
    if (v.voucherType === 'receipt') {
      todayReceiptsCount += 1;
      todayReceiptsByCur[cur] = (todayReceiptsByCur[cur] || 0) + amt;
    } else if (v.voucherType === 'payment') {
      todayPaymentsCount += 1;
      todayPaymentsByCur[cur] = (todayPaymentsByCur[cur] || 0) + amt;
    }
  }

  const readyRepairsCount = repairs.filter((r) => r.status === 'ready').length;

  // Map overdue installment customers
  const overdueInstallmentByParty = new Map<string, number>();
  let overdueInstallmentsCount = 0;
  for (const c of installments) {
    if (c.status === 'completed') continue;
    const overdueCount = (c.schedule || []).filter(
      (s) => s.status !== 'paid' && s.dueDate && s.dueDate <= today
    ).length;
    if (overdueCount > 0) {
      overdueInstallmentsCount += overdueCount;
      const key = (c.customerId || c.customerName || '').trim().toLowerCase();
      if (key) {
        overdueInstallmentByParty.set(key, (overdueInstallmentByParty.get(key) || 0) + overdueCount);
      }
    }
  }

  // 3. Per-party isolated multi-currency debt & payment aging
  const totalDebtByCur = emptyCurMap();
  const totalSuppliersOwedByCur = emptyCurMap();
  const debtorItems: SmartGroupDebtorItem[] = [];

  // Index latest payment date & latest credit invoice date per party
  const lastPaymentByPartyId = new Map<string, string>();
  const lastPaymentByPartyName = new Map<string, string>();
  const lastInvoiceByPartyId = new Map<string, string>();
  const lastInvoiceByPartyName = new Map<string, string>();
  const firstUnpaidInvoiceByPartyId = new Map<string, string>();
  const firstUnpaidInvoiceByPartyName = new Map<string, string>();

  const recordLatest = (map: Map<string, string>, key: string, date: string) => {
    if (!key || !date) return;
    const prev = map.get(key);
    if (!prev || date > prev) map.set(key, date);
  };
  const recordEarliest = (map: Map<string, string>, key: string, date: string) => {
    if (!key || !date) return;
    const prev = map.get(key);
    if (!prev || date < prev) map.set(key, date);
  };

  for (const v of postedVouchers) {
    const d = (v.date || '').slice(0, 10);
    if (!d) continue;
    if (v.voucherType === 'receipt') {
      if (v.partyId) recordLatest(lastPaymentByPartyId, v.partyId, d);
      if (v.partyName) recordLatest(lastPaymentByPartyName, v.partyName.trim().toLowerCase(), d);
      for (const l of v.lines || []) {
        if ((Number(l.credit) || 0) > 0) {
          if (l.partyId) recordLatest(lastPaymentByPartyId, l.partyId, d);
          if (l.partyName) recordLatest(lastPaymentByPartyName, l.partyName.trim().toLowerCase(), d);
        }
      }
    }
  }

  for (const inv of postedInvoices) {
    if (inv.invoiceType !== 'sale') continue;
    const d = (inv.date || '').slice(0, 10);
    if (!d) continue;
    const pNameKey = (inv.partyName || '').trim().toLowerCase();
    if (inv.partyId) recordLatest(lastInvoiceByPartyId, inv.partyId, d);
    if (pNameKey) recordLatest(lastInvoiceByPartyName, pNameKey, d);
    if ((Number(inv.paidAmount) || 0) > 0) {
      if (inv.partyId) recordLatest(lastPaymentByPartyId, inv.partyId, d);
      if (pNameKey) recordLatest(lastPaymentByPartyName, pNameKey, d);
    }
    if ((Number(inv.remainingAmount) || 0) > 0.01) {
      if (inv.partyId) recordEarliest(firstUnpaidInvoiceByPartyId, inv.partyId, d);
      if (pNameKey) recordEarliest(firstUnpaidInvoiceByPartyName, pNameKey, d);
    }
  }

  const partiesDirectory: SmartGroupPartyDirectoryItem[] = [];
  const partyStatementMap = computeAllPartiesMultiCurrencyMap(
    parties,
    postedInvoices,
    postedVouchers,
    settings,
    { includeDetails: false }
  );

  for (const party of parties) {
    const stmt = partyStatementMap.get(party.id);
    if (!stmt) continue;
    const balancesByCurrency = emptyCurMap();
    let hasPositiveCustomerDebt = false;
    let hasAnyPositive = false;
    let hasAnyNegative = false;
    let approxBaseTotal = 0;

    for (const s of stmt.currencySummaries) {
      const rawClosing = Number(s?.closingBalance);
      const val = Number((Number.isFinite(rawClosing) ? rawClosing : 0).toFixed(2));
      balancesByCurrency[s.currency] = val;
      if (val > 0.01) hasAnyPositive = true;
      if (val < -0.01) hasAnyNegative = true;
      if (val > 0.01 && party.partyType !== 'supplier') {
        hasPositiveCustomerDebt = true;
        totalDebtByCur[s.currency] += val;
        approxBaseTotal +=
          s.currency === baseCurrency
            ? val
            : convertToBase(val, rates[s.currency] || 1);
      } else if (val < -0.01 && party.partyType !== 'customer') {
        totalSuppliersOwedByCur[s.currency] += Math.abs(val);
      }
    }

    const nameKey = (party.name || '').trim().toLowerCase();
    const lastPaymentDate =
      lastPaymentByPartyId.get(party.id) || lastPaymentByPartyName.get(nameKey) || null;
    const lastInvoiceDate =
      lastInvoiceByPartyId.get(party.id) || lastInvoiceByPartyName.get(nameKey) || null;
    const earliestUnpaid =
      firstUnpaidInvoiceByPartyId.get(party.id) || firstUnpaidInvoiceByPartyName.get(nameKey) || null;

    const referenceDateForAging = lastPaymentDate || earliestUnpaid || lastInvoiceDate;
    const daysSinceLastPayment = referenceDateForAging
      ? daysBetweenISO(referenceDateForAging, today)
      : null;
    const daysSinceLastInvoice = lastInvoiceDate ? daysBetweenISO(lastInvoiceDate, today) : null;

    const dir: SmartGroupPartyDirectoryItem['direction'] = hasAnyPositive
      ? 'owes_us'
      : hasAnyNegative
      ? 'we_owe'
      : 'settled';

    const dirParts = stmt.currencySummaries
      .filter((s) => Math.abs(s.closingBalance) > 0.01)
      .map(
        (s) =>
          `${formatMoney(Math.abs(s.closingBalance), s.currency)} (${
            s.closingBalance > 0 ? 'عليه' : 'له'
          })`
      );

    partiesDirectory.push({
      partyId: party.id,
      name: party.name,
      phone: party.phone || '',
      partyType: party.partyType,
      balancesByCurrency,
      balancesText: dirParts.length > 0 ? dirParts.join(' | ') : `0 ${baseCurrency} (مسدد)`,
      direction: dir,
      lastInvoiceDate,
      daysSinceLastInvoice,
      lastPaymentDate,
      daysSinceLastPayment,
    });

    if (!hasPositiveCustomerDebt) continue;

    const overdueInst =
      overdueInstallmentByParty.get(party.id.toLowerCase()) ||
      overdueInstallmentByParty.get(nameKey) ||
      0;

    const isReminderDueToday = Boolean(
      party.debtReminderEnabled && (!party.nextReminderDate || party.nextReminderDate <= today)
    );

    const reasons: string[] = [];
    if (isReminderDueToday) reasons.push('موعد تحصيل مجدول اليوم');
    if (overdueInst > 0) reasons.push(`لديه ${overdueInst} قسط مستحق`);
    if (daysSinceLastPayment !== null && daysSinceLastPayment >= 30) {
      reasons.push(`متأخر عن السداد منذ ${daysSinceLastPayment} يوماً`);
    } else if (!lastPaymentDate) {
      reasons.push('لم تُسجل له دفعة سداد بعد');
    }
    const exceededCurrencies = stmt.currencySummaries.filter((s) => {
      const limitForCur = resolveCurrencyCreditLimit(party, s.currency, baseCurrency);
      return limitForCur > 0 && s.closingBalance >= limitForCur;
    });
    if (exceededCurrencies.length > 0) {
      reasons.push(
        `تجاوز سقف الائتمان (${exceededCurrencies.map((s) => s.currency).join(' / ')})`
      );
    }

    debtorItems.push({
      partyId: party.id,
      name: party.name,
      phone: party.phone || '',
      balancesByCurrency,
      balancesText: formatMultiCurrencyBalancesInline(stmt.currencySummaries, {
        onlyPositiveNet: true,
      }),
      approxBaseTotal: Number(approxBaseTotal.toFixed(2)),
      daysSinceLastPayment,
      lastPaymentDate,
      lastInvoiceDate,
      nextReminderDate: party.nextReminderDate || null,
      reason: reasons.length > 0 ? reasons.join(' · ') : 'ذمة مدينة نشطة للمتابعة',
    });
  }

  // Who must be collected today
  const collectTodayCandidates = debtorItems
    .filter((d) => {
      const dueBySchedule = Boolean(d.nextReminderDate && d.nextReminderDate <= today);
      const hasUrgentReason =
        d.reason.includes('موعد تحصيل') ||
        d.reason.includes('قسط مستحق') ||
        d.reason.includes('سقف الائتمان');
      return dueBySchedule || hasUrgentReason;
    })
    .sort((a, b) => b.approxBaseTotal - a.approxBaseTotal);

  const collectToday =
    collectTodayCandidates.length > 0
      ? collectTodayCandidates.slice(0, 15)
      : [...debtorItems].sort((a, b) => b.approxBaseTotal - a.approxBaseTotal).slice(0, 10);

  // Chronic late payers / stalled accounts ("من يأخر الحساب ويرقده")
  const chronicLatePayers = [...debtorItems]
    .sort((a, b) => {
      const aNoPay = a.lastPaymentDate ? 0 : 1;
      const bNoPay = b.lastPaymentDate ? 0 : 1;
      const aDays = a.daysSinceLastPayment ?? (aNoPay ? 180 : 0);
      const bDays = b.daysSinceLastPayment ?? (bNoPay ? 180 : 0);
      if (bDays !== aDays) return bDays - aDays;
      return b.approxBaseTotal - a.approxBaseTotal;
    })
    .filter((d) => !d.lastPaymentDate || (d.daysSinceLastPayment ?? 0) >= 14)
    .slice(0, 15);

  // Top overall debtors
  const allTopDebtors = [...debtorItems]
    .sort((a, b) => b.approxBaseTotal - a.approxBaseTotal)
    .slice(0, 25);

  // 4. Latest credit invoices still unpaid ("من أخذ آخر فواتير آجل ولم يسدد قيمتها")
  const unpaidRecentCreditInvoices: SmartGroupUnpaidInvoiceItem[] = postedInvoices
    .filter((inv) => inv.invoiceType === 'sale' && (Number(inv.remainingAmount) || 0) > 0.01)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.invoiceNo || '').localeCompare(a.invoiceNo || ''))
    .slice(0, 20)
    .map((inv) => {
      const d = (inv.date || today).slice(0, 10);
      const itemsSummary = (inv.items || [])
        .slice(0, 3)
        .map((it) => `${it.name}×${it.qty}`)
        .join('، ');
      return {
        invoiceNo: inv.invoiceNo,
        date: d,
        partyName: inv.partyName || 'عميل',
        partyPhone: inv.partyPhone || '',
        currency: inv.currency || baseCurrency,
        total: Number(inv.total) || 0,
        paidAmount: Number(inv.paidAmount) || 0,
        remainingAmount: Number(inv.remainingAmount) || 0,
        daysSinceInvoice: daysBetweenISO(d, today),
        itemsSummary: itemsSummary || 'أصناف فاتورة',
      };
    });

  // 5. Low stock products ("الأصناف التي شارفت على النفاذ")
  const lowStockProducts: SmartGroupLowStockItem[] = products
    .filter((p) => (Number(p.stockQty) || 0) <= Math.max(Number(p.minStock) || 0, 2))
    .sort((a, b) => (Number(a.stockQty) || 0) - (Number(b.stockQty) || 0))
    .slice(0, 25)
    .map((p) => {
      const minStock = Math.max(1, Number(p.minStock) || 2);
      const stockQty = Math.max(0, Number(p.stockQty) || 0);
      const suggestedReorderQty = Math.max(minStock * 2 - stockQty, 5);
      return {
        name: p.name,
        sku: p.sku || '',
        stockQty,
        minStock,
        suggestedReorderQty,
        costPrice: Number(p.costPrice) || 0,
        supplierName: p.supplierName || '',
      };
    });

  // 6. Stagnant products ("الأصناف الراكدة")
  const lastSaleDateByProductId = new Map<string, string>();
  const lastSaleDateByProductName = new Map<string, string>();
  for (const inv of postedInvoices) {
    if (inv.invoiceType !== 'sale') continue;
    const d = (inv.date || '').slice(0, 10);
    if (!d) continue;
    for (const it of inv.items || []) {
      if (it.productId) recordLatest(lastSaleDateByProductId, it.productId, d);
      if (it.name) recordLatest(lastSaleDateByProductName, it.name.trim().toLowerCase(), d);
    }
  }

  const stagnantProducts: SmartGroupStagnantItem[] = products
    .filter((p) => (Number(p.stockQty) || 0) > 0)
    .map((p) => {
      const lastSaleDate =
        lastSaleDateByProductId.get(p.id) ||
        lastSaleDateByProductName.get((p.name || '').trim().toLowerCase()) ||
        null;
      const daysSinceLastSale = lastSaleDate ? daysBetweenISO(lastSaleDate, today) : null;
      const stockQty = Number(p.stockQty) || 0;
      const costPrice = Number(p.costPrice) || 0;
      return {
        name: p.name,
        sku: p.sku || '',
        stockQty,
        costPrice,
        tiedCapital: Number((stockQty * costPrice).toFixed(2)),
        daysSinceLastSale,
        lastSaleDate,
      };
    })
    .filter((item) => item.daysSinceLastSale === null || item.daysSinceLastSale >= 30)
    .sort((a, b) => b.tiedCapital - a.tiedCapital || b.stockQty - a.stockQty)
    .slice(0, 20);

  // 6b. Full Products Directory with latest purchase invoice price for instant WhatsApp Group price lookups
  const latestPurchaseByProductId = new Map<
    string,
    { unitPrice: number; currency: CurrencyCode; date: string }
  >();
  const latestPurchaseByProductName = new Map<
    string,
    { unitPrice: number; currency: CurrencyCode; date: string }
  >();
  for (const inv of postedInvoices) {
    if (inv.invoiceType !== 'purchase') continue;
    const d = (inv.date || '').slice(0, 10);
    const cur = inv.currency || baseCurrency;
    for (const it of inv.items || []) {
      const price = Number(it.unitPrice) || 0;
      if (price <= 0) continue;
      if (it.productId) {
        const prev = latestPurchaseByProductId.get(it.productId);
        if (!prev || d >= prev.date) {
          latestPurchaseByProductId.set(it.productId, { unitPrice: price, currency: cur, date: d });
        }
      }
      const normName = (it.name || '').trim().toLowerCase();
      if (normName) {
        const prev = latestPurchaseByProductName.get(normName);
        if (!prev || d >= prev.date) {
          latestPurchaseByProductName.set(normName, { unitPrice: price, currency: cur, date: d });
        }
      }
    }
  }

  const productsDirectory: SmartGroupProductDirectoryItem[] = products.map((p) => {
    const lastPurchase =
      latestPurchaseByProductId.get(p.id) ||
      latestPurchaseByProductName.get((p.name || '').trim().toLowerCase()) ||
      null;
    return {
      productId: p.id,
      name: p.name,
      sku: p.sku || '',
      barcode: p.barcode || '',
      brand: p.brand || '',
      unit: p.unit || 'حبة',
      costPrice: Number(p.costPrice) || 0,
      retailPrice: Number(p.retailPrice) || 0,
      semiWholesalePrice: Number(p.semiWholesalePrice) || 0,
      wholesalePrice: Number(p.wholesalePrice) || 0,
      stockQty: Number(p.stockQty) || 0,
      minStock: Number(p.minStock) || 0,
      lastPurchasePrice: lastPurchase ? lastPurchase.unitPrice : null,
      lastPurchaseCurrency: lastPurchase ? lastPurchase.currency : null,
      lastPurchaseDate: lastPurchase ? lastPurchase.date : null,
      supplierName: p.supplierName || '',
    };
  });

  // 7. Automated actionable recommendations
  const recommendations: string[] = [];
  if (collectToday.length > 0) {
    const topNames = collectToday
      .slice(0, 3)
      .map((d) => d.name)
      .join('، ');
    recommendations.push(
      `ابدأ التحصيل اليوم بـ (${collectToday.length}) عميل مستحق، أهمهم: ${topNames}.`
    );
  }
  if (chronicLatePayers.length > 0) {
    recommendations.push(
      `يوجد (${chronicLatePayers.length}) حساب راكد/متأخر عن السداد — يُوصى بوقف البيع الآجل الجديد لهم لحين تسوية جزء من المديونية.`
    );
  }
  if (unpaidRecentCreditInvoices.length > 0) {
    const zeroPaidCount = unpaidRecentCreditInvoices.filter((i) => i.paidAmount <= 0).length;
    if (zeroPaidCount > 0) {
      recommendations.push(
        `هناك (${zeroPaidCount}) فواتير آجل أخيرة لم يُسدد منها أي مبلغ حتى الآن — يُنصح بمتابعتها هذا الأسبوع.`
      );
    }
  }
  if (lowStockProducts.length > 0) {
    const outOfStock = lowStockProducts.filter((p) => p.stockQty <= 0).length;
    recommendations.push(
      `جهّز طلبية شراء عاجلة لـ (${lowStockProducts.length}) صنف شارف على النفاذ${
        outOfStock > 0 ? ` (منها ${outOfStock} صنف نفذ تماماً)` : ''
      }.`
    );
  }
  if (stagnantProducts.length > 0) {
    const tiedSum = stagnantProducts.reduce((s, p) => s + p.tiedCapital, 0);
    recommendations.push(
      `اعمل عرض تصفية أو خصم جملة على (${stagnantProducts.length}) صنف راكد لتحرير سيولة بقيمة تقارب ${formatMoney(
        tiedSum,
        baseCurrency
      )}.`
    );
  }
  if (readyRepairsCount > 0) {
    recommendations.push(
      `يوجد (${readyRepairsCount}) جهاز جاهز للتسليم في الورشة — تواصل مع أصحابها لتحصيل أجور الصيانة.`
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    todayDate: today,
    companyName: settings.companyName || 'AMH للمحاسبة',
    baseCurrency,
    exchangeRates: rates,
    cashboxesSummary: {
      totalByCurrency: totalCashByCur,
      totalText: formatCurMap(totalCashByCur, baseCurrency),
      breakdown: cashBreakdown,
    },
    todaySummary: {
      salesCount: todaySalesCount,
      salesByCurrency: todaySalesByCur,
      salesText: formatCurMap(todaySalesByCur, baseCurrency),
      receiptsCount: todayReceiptsCount,
      receiptsByCurrency: todayReceiptsByCur,
      receiptsText: formatCurMap(todayReceiptsByCur, baseCurrency),
      paymentsCount: todayPaymentsCount,
      paymentsByCurrency: todayPaymentsByCur,
      paymentsText: formatCurMap(todayPaymentsByCur, baseCurrency),
      readyRepairsCount,
      overdueInstallmentsCount,
    },
    totals: {
      totalDebtorsCount: debtorItems.length,
      totalDebtByCurrency: totalDebtByCur,
      totalDebtText: formatCurMap(totalDebtByCur, baseCurrency),
      totalSuppliersOwedByCurrency: totalSuppliersOwedByCur,
      totalSuppliersOwedText: formatCurMap(totalSuppliersOwedByCur, baseCurrency),
      totalProductsCount: products.length,
      lowStockCount: lowStockProducts.length,
      stagnantCount: stagnantProducts.length,
    },
    collectToday,
    chronicLatePayers,
    unpaidRecentCreditInvoices,
    lowStockProducts,
    stagnantProducts,
    allTopDebtors,
    partiesDirectory,
    productsDirectory,
    recommendations,
  };
}

/**
 * Formats the proactive Daily Executive Intelligence Briefing for the WhatsApp Group.
 */
export function buildDailyGroupExecutiveBriefing(intel: SmartGroupIntelSnapshot): string {
  const lines: string[] = [];
  lines.push(`📊 *التقرير الذكي اليومي — المحاسب الذكي (${intel.companyName})*`);
  lines.push(`📅 التاريخ: ${intel.todayDate}`);
  lines.push('');

  lines.push(`💰 *السيولة والملخص المالي:*`);
  lines.push(`• إجمالي الصناديق والمحافظ: ${intel.cashboxesSummary.totalText}`);
  lines.push(`• إجمالي ذمم العملاء (${intel.totals.totalDebtorsCount}): ${intel.totals.totalDebtText}`);
  lines.push(`• مبيعات اليوم (${intel.todaySummary.salesCount}): ${intel.todaySummary.salesText}`);
  lines.push(`• تحصيلات اليوم (${intel.todaySummary.receiptsCount}): ${intel.todaySummary.receiptsText}`);
  lines.push('');

  lines.push(`🎯 *1) من يجب تحصيله اليوم (${intel.collectToday.length}):*`);
  if (intel.collectToday.length === 0) {
    lines.push('• لا توجد تحصيلات عاجلة مستحقة اليوم.');
  } else {
    intel.collectToday.slice(0, 6).forEach((d, i) => {
      lines.push(`${i + 1}. *${d.name}* — ${d.balancesText}${d.phone ? ` (${d.phone})` : ''}`);
      lines.push(`   ↳ ${d.reason}`);
    });
  }
  lines.push('');

  lines.push(`⏳ *2) الحسابات الراكدة والمتأخرة عن السداد (${intel.chronicLatePayers.length}):*`);
  if (intel.chronicLatePayers.length === 0) {
    lines.push('• ممتاز! لا توجد حسابات راكدة متأخرة حالياً.');
  } else {
    intel.chronicLatePayers.slice(0, 5).forEach((d, i) => {
      const delayTxt =
        d.daysSinceLastPayment !== null
          ? `متأخر ${d.daysSinceLastPayment} يوماً`
          : 'لم يسدد أي دفعة بعد';
      lines.push(`${i + 1}. *${d.name}* — ${d.balancesText} (${delayTxt})`);
    });
  }
  lines.push('');

  lines.push(`🧾 *3) آخر فواتير الآجل غير المسددة (${intel.unpaidRecentCreditInvoices.length}):*`);
  if (intel.unpaidRecentCreditInvoices.length === 0) {
    lines.push('• لا توجد فواتير آجل غير مسددة.');
  } else {
    intel.unpaidRecentCreditInvoices.slice(0, 5).forEach((inv, i) => {
      const remTxt = formatMoney(inv.remainingAmount, inv.currency);
      const paidNote = inv.paidAmount <= 0 ? 'لم يُسدد منها شيء' : `سُدد ${formatMoney(inv.paidAmount, inv.currency)}`;
      lines.push(
        `${i + 1}. *${inv.partyName}* | فاتورة ${inv.invoiceNo} (${inv.date}) — متبقي *${remTxt}* (${paidNote})`
      );
    });
  }
  lines.push('');

  lines.push(`📦 *4) أصناف شارفت على النفاذ (${intel.lowStockProducts.length}):*`);
  if (intel.lowStockProducts.length === 0) {
    lines.push('• المخزون في وضع آمن حالياً.');
  } else {
    intel.lowStockProducts.slice(0, 6).forEach((p, i) => {
      lines.push(
        `${i + 1}. *${p.name}* — المتبقي: ${p.stockQty} (الحد: ${p.minStock}) | يُقترح طلب: ${p.suggestedReorderQty}`
      );
    });
  }
  lines.push('');

  lines.push(`🧊 *5) الأصناف الراكدة (لم تُبع منذ +30 يوماً: ${intel.stagnantProducts.length}):*`);
  if (intel.stagnantProducts.length === 0) {
    lines.push('• جميع الأصناف تتحرك بشكل جيد.');
  } else {
    intel.stagnantProducts.slice(0, 5).forEach((p, i) => {
      const ageTxt =
        p.daysSinceLastSale !== null ? `آخر بيع قبل ${p.daysSinceLastSale} يوماً` : 'لم يُبع بعد';
      lines.push(
        `${i + 1}. *${p.name}* — كمية: ${p.stockQty} | رأس مال مجمد: ${formatMoney(
          p.tiedCapital,
          intel.baseCurrency
        )} (${ageTxt})`
      );
    });
  }

  if (intel.recommendations.length > 0) {
    lines.push('');
    lines.push(`💡 *توصيات المحاسب الذكي:*`);
    intel.recommendations.forEach((rec) => {
      lines.push(`• ${rec}`);
    });
  }

  lines.push('');
  lines.push(`💬 _يمكنك الكتابة هنا في المجموعة في أي وقت للسؤال عن أي عميل، فاتورة، صنف، أو طلب التقرير الشامل._`);

  return lines.join('\n').slice(0, 3950);
}
