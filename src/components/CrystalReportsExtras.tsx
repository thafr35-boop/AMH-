import { Fragment, useDeferredValue, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Package,
  Printer,
  Receipt,
  Scale,
  Search,
  TrendingUp,
  Users,
  Wrench,
} from 'lucide-react';
import {
  Account,
  ALL_CASHBOXES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CATEGORY_LABELS,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  getCashboxByAccountCode,
  INVOICE_TYPE_LABELS,
  Invoice,
  Party,
  Product,
  RepairCard,
  todayISO,
  triggerSafeBrowserDownload,
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';
import { matchesProductWordTokens } from '../lib/productSearch';
import {
  isAnyCashboxAccountCode,
  isCreditReturnInvoice,
} from '../lib/multiCurrencyStatement';
import {
  isInvoiceActive,
  isRecordActive,
  isRepairActive,
  isVoucherActive,
} from '../utils/balanceEngine';

// ============================================================================
// 1) Crystal Comprehensive Profit Analysis Report (تقرير الأرباح الشامل بدون خلط العملات)
// ============================================================================
type ProfitTabMode = 'by_invoice' | 'by_product' | 'by_customer' | 'by_day_and_repair';

interface UnmixedCurrencyProfitSummary {
  currency: CurrencyCode;
  invoiceCount: number;
  grossSalesNative: number;
  returnsNative: number;
  netSalesNative: number;
  cogsNative: number;
  grossProfitNative: number;
  marginPct: number;
}

function exportToCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (val: string | number) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  triggerSafeBrowserDownload(filename, csv, 'text/csv');
}

export function ProfitAnalysisReport({
  invoices,
  products,
  repairs = [],
  vouchers = [],
  accounts = [],
  parties = [],
  settings,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  onOpenInvoice,
  onOpenRepair,
}: {
  invoices: Invoice[];
  products: Product[];
  repairs?: RepairCard[];
  vouchers?: Voucher[];
  accounts?: Account[];
  parties?: Party[];
  settings: WorkspaceSettings;
  dateFrom: string;
  dateTo: string;
  onDateFromChange: (v: string) => void;
  onDateToChange: (v: string) => void;
  onOpenInvoice?: (inv: Invoice) => void;
  onOpenRepair?: (rep: RepairCard) => void;
}) {
  const [viewMode, setViewMode] = useState<ProfitTabMode>('by_invoice');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [customerFilter, setCustomerFilter] = useState<string>('all');
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const baseCurrency = settings.baseCurrency;

  const productById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.id, p);
    return m;
  }, [products]);

  const partyById = useMemo(() => {
    const m = new Map<string, Party>();
    for (const p of parties) m.set(p.id, p);
    return m;
  }, [parties]);

  const expenseAccountCodes = useMemo(() => {
    const set = new Set<string>(['5102', '5103', '5104', '5105']);
    for (const a of accounts) {
      if (a.type === 'expense' && a.code !== '5101') {
        set.add(a.code);
      }
    }
    return set;
  }, [accounts]);

  // Helper to convert a base-currency cost into an invoice's native currency
  const convertBaseCostToInvoiceCurrency = (
    costInBase: number,
    invCurrency: CurrencyCode,
    invExchangeRate?: number
  ): number => {
    const safeCost = Number.isFinite(Number(costInBase)) ? Number(costInBase) : 0;
    if (invCurrency === baseCurrency) return Number(safeCost.toFixed(2));
    const fx = invExchangeRate && invExchangeRate > 0 ? invExchangeRate : 1;
    return convertBaseToForeign(safeCost, fx);
  };

  const data = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();

    // 1. Filter active sales and sales return invoices in period
    const saleInvsAllCurrencies = invoices.filter((inv) => {
      if (!isInvoiceActive(inv)) return false;
      if (inv.invoiceType !== 'sale' && inv.invoiceType !== 'sale_return') return false;
      if (dateFrom && inv.date < dateFrom) return false;
      if (dateTo && inv.date > dateTo) return false;
      if (
        customerFilter !== 'all' &&
        inv.partyId !== customerFilter &&
        inv.partyName !== customerFilter
      ) {
        return false;
      }
      return true;
    });

    // 2. Unmixed Multi-Currency Profit Breakdown (YER, SAR, USD)
    const currencySummaryMap = new Map<CurrencyCode, UnmixedCurrencyProfitSummary>();
    for (const code of ['YER', 'SAR', 'USD'] as CurrencyCode[]) {
      currencySummaryMap.set(code, {
        currency: code,
        invoiceCount: 0,
        grossSalesNative: 0,
        returnsNative: 0,
        netSalesNative: 0,
        cogsNative: 0,
        grossProfitNative: 0,
        marginPct: 0,
      });
    }

    for (const inv of saleInvsAllCurrencies) {
      const curCode: CurrencyCode = inv.currency || baseCurrency;
      const bucket = currencySummaryMap.get(curCode) || {
        currency: curCode,
        invoiceCount: 0,
        grossSalesNative: 0,
        returnsNative: 0,
        netSalesNative: 0,
        cogsNative: 0,
        grossProfitNative: 0,
        marginPct: 0,
      };
      bucket.invoiceCount += 1;
      const netInvNative = Number(((Number(inv.total) || 0) - (Number(inv.tax) || 0)).toFixed(2));
      const invCostBase = (inv.items || []).reduce((s, it) => {
        const prod = productById.get(it.productId);
        const unitCost = (Number(it.costPrice) || 0) > 0 ? Number(it.costPrice) : Number(prod?.costPrice) || 0;
        return s + unitCost * (Number(it.qty) || 0);
      }, 0);
      const invFx =
        Number(inv.exchangeRateAtTime) > 0 ? Number(inv.exchangeRateAtTime) : inv.exchangeRate;
      const invCostNative = convertBaseCostToInvoiceCurrency(
        invCostBase,
        curCode,
        invFx
      );

      if (inv.invoiceType === 'sale_return') {
        bucket.returnsNative = Number((bucket.returnsNative + netInvNative).toFixed(2));
        bucket.cogsNative = Number((bucket.cogsNative - invCostNative).toFixed(2));
      } else {
        bucket.grossSalesNative = Number((bucket.grossSalesNative + netInvNative).toFixed(2));
        bucket.cogsNative = Number((bucket.cogsNative + invCostNative).toFixed(2));
      }
      bucket.netSalesNative = Number(
        (bucket.grossSalesNative - bucket.returnsNative).toFixed(2)
      );
      bucket.grossProfitNative = Number(
        (bucket.netSalesNative - bucket.cogsNative).toFixed(2)
      );
      bucket.marginPct =
        Math.abs(bucket.netSalesNative) > 0
          ? Number(((bucket.grossProfitNative / Math.abs(bucket.netSalesNative)) * 100).toFixed(1))
          : 0;
      currencySummaryMap.set(curCode, bucket);
    }

    const currencySummaries = Array.from(currencySummaryMap.values());

    // Apply currency filter for detail views
    const saleInvs =
      currencyFilter === 'ALL'
        ? saleInvsAllCurrencies
        : saleInvsAllCurrencies.filter((inv) => (inv.currency || baseCurrency) === currencyFilter);

    // 3. Detailed Invoice Profit Rows (with per-item breakdown & native currency values)
    const invoiceRows = saleInvs
      .map((inv) => {
        const curCode: CurrencyCode = inv.currency || baseCurrency;
        const rawFx = Number(inv.exchangeRateAtTime) > 0 ? Number(inv.exchangeRateAtTime) : Number(inv.exchangeRate);
        const fx = rawFx > 0 ? rawFx : 1;
        const sign = inv.invoiceType === 'sale_return' ? -1 : 1;
        const netSaleNative = Number((sign * ((Number(inv.total) || 0) - (Number(inv.tax) || 0))).toFixed(2));
        const netSaleBase = Number((sign * convertToBase((Number(inv.total) || 0) - (Number(inv.tax) || 0), fx)).toFixed(2));

        const itemBreakdowns = (inv.items || []).map((it) => {
          const prod = productById.get(it.productId);
          const qty = Number(it.qty) || 0;
          const itemTotal = Number(it.total) || 0;
          const unitCostBase = (Number(it.costPrice) || 0) > 0 ? Number(it.costPrice) : Number(prod?.costPrice) || 0;
          const unitCostNative = convertBaseCostToInvoiceCurrency(unitCostBase, curCode, fx);
          const lineSaleNative = Number((sign * itemTotal).toFixed(2));
          const lineCostNative = Number((sign * unitCostNative * qty).toFixed(2));
          const lineProfitNative = Number((lineSaleNative - lineCostNative).toFixed(2));
          const lineSaleBase = Number((sign * convertToBase(itemTotal, fx)).toFixed(2));
          const lineCostBase = Number((sign * unitCostBase * qty).toFixed(2));
          const lineProfitBase = Number((lineSaleBase - lineCostBase).toFixed(2));
          return {
            name: it.name || prod?.name || 'صنف',
            sku: it.sku || prod?.sku || '',
            qty: it.qty,
            unitPriceNative: it.unitPrice,
            unitCostNative,
            lineSaleNative,
            lineCostNative,
            lineProfitNative,
            lineProfitBase,
          };
        });

        const totalCostNative = Number(
          itemBreakdowns.reduce((s, i) => s + i.lineCostNative, 0).toFixed(2)
        );
        const profitNative = Number((netSaleNative - totalCostNative).toFixed(2));

        const totalCostBase = Number(
          (
            sign *
            inv.items.reduce((s, it) => {
              const prod = productById.get(it.productId);
              const unitCost = it.costPrice > 0 ? it.costPrice : prod?.costPrice || 0;
              return s + unitCost * it.qty;
            }, 0)
          ).toFixed(2)
        );
        const profitBase = Number((netSaleBase - totalCostBase).toFixed(2));
        const marginPct =
          Math.abs(netSaleNative) > 0
            ? Number(((profitNative / Math.abs(netSaleNative)) * 100).toFixed(1))
            : 0;

        return {
          inv,
          currency: curCode,
          netSaleNative,
          totalCostNative,
          profitNative,
          netSaleBase,
          totalCostBase,
          profit: profitBase,
          marginPct,
          itemBreakdowns,
        };
      })
      .filter((r) => {
        if (!deferredSearch.trim()) return true;
        return (
          matchesProductWordTokens(deferredSearch, r.inv.invoiceNo, r.inv.partyName) ||
          r.inv.items.some((it) => matchesProductWordTokens(deferredSearch, it.name, it.sku))
        );
      })
      .sort((a, b) => b.inv.date.localeCompare(a.inv.date));

    // 4. Product Profit Rows
    const prodMap = new Map<
      string,
      {
        productId: string;
        name: string;
        sku: string;
        categoryLabel: string;
        qtyGross: number;
        qtyReturned: number;
        qtySold: number;
        revenue: number;
        cost: number;
        profit: number;
        marginPct: number;
      }
    >();

    for (const inv of saleInvs) {
      const fxRaw =
        Number(inv.exchangeRateAtTime) > 0 ? Number(inv.exchangeRateAtTime) : inv.exchangeRate;
      const fx = fxRaw && fxRaw > 0 ? fxRaw : 1;
      const isReturn = inv.invoiceType === 'sale_return';
      const sign = isReturn ? -1 : 1;
      for (const it of inv.items) {
        const prod = productById.get(it.productId);
        const key = it.productId || it.name;
        const rev = sign * convertToBase(it.total, fx);
        const unitCost = it.costPrice > 0 ? it.costPrice : prod?.costPrice || 0;
        const cost = sign * unitCost * it.qty;
        const cur = prodMap.get(key) || {
          productId: key,
          name: it.name || prod?.name || 'صنف',
          sku: it.sku || prod?.sku || '',
          categoryLabel: prod?.category ? CATEGORY_LABELS[prod.category] : 'عام',
          qtyGross: 0,
          qtyReturned: 0,
          qtySold: 0,
          revenue: 0,
          cost: 0,
          profit: 0,
          marginPct: 0,
        };
        if (isReturn) {
          cur.qtyReturned += it.qty;
        } else {
          cur.qtyGross += it.qty;
        }
        cur.qtySold = cur.qtyGross - cur.qtyReturned;
        cur.revenue = Number((cur.revenue + rev).toFixed(2));
        cur.cost = Number((cur.cost + cost).toFixed(2));
        cur.profit = Number((cur.revenue - cur.cost).toFixed(2));
        cur.marginPct =
          Math.abs(cur.revenue) > 0
            ? Number(((cur.profit / Math.abs(cur.revenue)) * 100).toFixed(1))
            : 0;
        prodMap.set(key, cur);
      }
    }

    const productRows = Array.from(prodMap.values())
      .filter((r) => !deferredSearch.trim() || matchesProductWordTokens(deferredSearch, r.name, r.sku))
      .sort((a, b) => b.profit - a.profit);

    // 5. Customer Profitability Rows
    const custMap = new Map<
      string,
      {
        customerKey: string;
        customerName: string;
        category: string;
        invoiceCount: number;
        netSalesBase: number;
        totalCostBase: number;
        profitBase: number;
        marginPct: number;
        byCurrency: Record<CurrencyCode, { sales: number; cost: number; profit: number }>;
      }
    >();

    for (const r of invoiceRows) {
      const party = r.inv.partyId ? partyById.get(r.inv.partyId) : undefined;
      const key = r.inv.partyId || r.inv.partyName || 'عميل نقدي';
      const cur = custMap.get(key) || {
        customerKey: key,
        customerName: r.inv.partyName || party?.name || 'عميل نقدي',
        category: party?.category || 'عام',
        invoiceCount: 0,
        netSalesBase: 0,
        totalCostBase: 0,
        profitBase: 0,
        marginPct: 0,
        byCurrency: {
          YER: { sales: 0, cost: 0, profit: 0 },
          SAR: { sales: 0, cost: 0, profit: 0 },
          USD: { sales: 0, cost: 0, profit: 0 },
        },
      };
      cur.invoiceCount += 1;
      cur.netSalesBase = Number((cur.netSalesBase + r.netSaleBase).toFixed(2));
      cur.totalCostBase = Number((cur.totalCostBase + r.totalCostBase).toFixed(2));
      cur.profitBase = Number((cur.netSalesBase - cur.totalCostBase).toFixed(2));
      cur.marginPct =
        Math.abs(cur.netSalesBase) > 0
          ? Number(((cur.profitBase / Math.abs(cur.netSalesBase)) * 100).toFixed(1))
          : 0;
      const cBucket = cur.byCurrency[r.currency] || { sales: 0, cost: 0, profit: 0 };
      cBucket.sales = Number((cBucket.sales + r.netSaleNative).toFixed(2));
      cBucket.cost = Number((cBucket.cost + r.totalCostNative).toFixed(2));
      cBucket.profit = Number((cBucket.profit + r.profitNative).toFixed(2));
      cur.byCurrency[r.currency] = cBucket;
      custMap.set(key, cur);
    }

    const customerRows = Array.from(custMap.values()).sort((a, b) => b.profitBase - a.profitBase);

    // 6. Maintenance / Repair Profit & Operating Expenses in period
    const filteredRepairs = repairs.filter((rep) => {
      if (!isRepairActive(rep)) return false;
      if (rep.status !== 'ready' && rep.status !== 'delivered') return false;
      const repDate = (rep.deliveredAt || rep.expectedDeliveryDate || '').slice(0, 10);
      if (dateFrom && repDate && repDate < dateFrom) return false;
      if (dateTo && repDate && repDate > dateTo) return false;
      if (
        q &&
        !rep.ticketNo.toLowerCase().includes(q) &&
        !rep.customerName.toLowerCase().includes(q) &&
        !rep.deviceModel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const repairRows = filteredRepairs.map((rep) => {
      const partsCostFromList = (rep.partsUsed || []).reduce(
        (s, p) => s + (Number(p.cost) || 0) * (Number(p.qty) || 0),
        0
      );
      const partsCost = partsCostFromList > 0 ? partsCostFromList : Number(rep.partsCost) || 0;
      const revenue = Number(rep.totalCost) || 0;
      const netProfit = Number((revenue - partsCost).toFixed(2));
      return {
        rep,
        date: (rep.deliveredAt || rep.expectedDeliveryDate || '').slice(0, 10),
        revenue: Number(revenue.toFixed(2)),
        partsCost: Number(partsCost.toFixed(2)),
        netProfit,
      };
    });

    const totalRepairRevenue = Number(
      repairRows.reduce((s, r) => s + r.revenue, 0).toFixed(2)
    );
    const totalRepairPartsCost = Number(
      repairRows.reduce((s, r) => s + r.partsCost, 0).toFixed(2)
    );
    const totalRepairProfit = Number((totalRepairRevenue - totalRepairPartsCost).toFixed(2));

    // Operating Expenses (vouchers affecting expense accounts 5xxx except COGS 5101)
    let totalOperatingExpenses = 0;
    const expenseByDay = new Map<string, number>();
    for (const v of vouchers) {
      if (!isVoucherActive(v)) continue;
      if (dateFrom && v.date < dateFrom) continue;
      if (dateTo && v.date > dateTo) continue;
      let vExp = 0;
      if (v.lines && v.lines.length > 0) {
        for (const l of v.lines) {
          if (expenseAccountCodes.has(l.accountCode) || (l.accountCode.startsWith('5') && l.accountCode !== '5101')) {
            vExp += (Number(l.debit) || 0) - (Number(l.credit) || 0);
          }
        }
      } else if (v.voucherType === 'payment') {
        vExp += Number(v.totalAmount) || 0;
      }
      if (vExp > 0) {
        totalOperatingExpenses = Number((totalOperatingExpenses + vExp).toFixed(2));
        expenseByDay.set(v.date, Number(((expenseByDay.get(v.date) || 0) + vExp).toFixed(2)));
      }
    }

    // 7. Daily Profit Breakdown
    const dayMap = new Map<
      string,
      {
        date: string;
        invoiceCount: number;
        salesRevenue: number;
        salesCost: number;
        salesProfit: number;
        repairProfit: number;
        operatingExpenses: number;
        netProfit: number;
      }
    >();

    const ensureDay = (d: string) => {
      const key = d || todayISO();
      let row = dayMap.get(key);
      if (!row) {
        row = {
          date: key,
          invoiceCount: 0,
          salesRevenue: 0,
          salesCost: 0,
          salesProfit: 0,
          repairProfit: 0,
          operatingExpenses: 0,
          netProfit: 0,
        };
        dayMap.set(key, row);
      }
      return row;
    };

    for (const r of invoiceRows) {
      const d = ensureDay(r.inv.date);
      d.invoiceCount += 1;
      d.salesRevenue = Number((d.salesRevenue + r.netSaleBase).toFixed(2));
      d.salesCost = Number((d.salesCost + r.totalCostBase).toFixed(2));
      d.salesProfit = Number((d.salesRevenue - d.salesCost).toFixed(2));
    }
    for (const rep of repairRows) {
      const d = ensureDay(rep.date);
      d.repairProfit = Number((d.repairProfit + rep.netProfit).toFixed(2));
    }
    for (const [dt, exp] of expenseByDay.entries()) {
      const d = ensureDay(dt);
      d.operatingExpenses = Number((d.operatingExpenses + exp).toFixed(2));
    }
    const dailyRows = Array.from(dayMap.values())
      .map((d) => ({
        ...d,
        netProfit: Number((d.salesProfit + d.repairProfit - d.operatingExpenses).toFixed(2)),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    // Totals
    const totalRevenue = Number(
      invoiceRows.reduce((s, r) => s + r.netSaleBase, 0).toFixed(2)
    );
    const totalCost = Number(
      invoiceRows.reduce((s, r) => s + r.totalCostBase, 0).toFixed(2)
    );
    const totalSalesGrossProfit = Number((totalRevenue - totalCost).toFixed(2));
    const totalNetProfitAfterExpenses = Number(
      (totalSalesGrossProfit + totalRepairProfit - totalOperatingExpenses).toFixed(2)
    );
    const avgMargin =
      Math.abs(totalRevenue) > 0
        ? Number(((totalSalesGrossProfit / Math.abs(totalRevenue)) * 100).toFixed(1))
        : 0;
    const lossCount = invoiceRows.filter(
      (r) => r.profitNative < 0 && r.inv.invoiceType === 'sale'
    ).length;

    return {
      currencySummaries,
      invoiceRows,
      productRows,
      customerRows,
      repairRows,
      dailyRows,
      totalRevenue,
      totalCost,
      totalProfit: totalSalesGrossProfit,
      totalRepairRevenue,
      totalRepairPartsCost,
      totalRepairProfit,
      totalOperatingExpenses,
      totalNetProfitAfterExpenses,
      avgMargin,
      lossCount,
    };
  }, [
    invoices,
    productById,
    partyById,
    repairs,
    vouchers,
    expenseAccountCodes,
    dateFrom,
    dateTo,
    currencyFilter,
    customerFilter,
    deferredSearch,
    baseCurrency,
  ]);

  const handleExportProfitCsv = () => {
    if (viewMode === 'by_invoice') {
      exportToCsv(
        `AMH-Profit-Invoices-${todayISO()}.csv`,
        [
          'رقم الفاتورة',
          'التاريخ',
          'النوع',
          'العميل',
          'عملة الفاتورة',
          'صافي المبيعات (بعملة الفاتورة)',
          'التكلفة (بعملة الفاتورة)',
          'صافي الربح (بعملة الفاتورة)',
          `صافي الربح بالعملة الأساسية (${baseCurrency})`,
          'هامش الربح %',
        ],
        data.invoiceRows.map((r) => [
          r.inv.invoiceNo,
          r.inv.date,
          INVOICE_TYPE_LABELS[r.inv.invoiceType],
          r.inv.partyName,
          r.currency,
          r.netSaleNative,
          r.totalCostNative,
          r.profitNative,
          r.profit,
          `${r.marginPct}%`,
        ])
      );
      return;
    }
    if (viewMode === 'by_product') {
      exportToCsv(
        `AMH-Profit-Products-${todayISO()}.csv`,
        [
          'الصنف',
          'SKU',
          'الفئة',
          'كمية مباعة',
          'مرتجع',
          'صافي الكمية',
          `صافي المبيعات (${baseCurrency})`,
          `إجمالي التكلفة (${baseCurrency})`,
          `صافي الربح (${baseCurrency})`,
          'هامش الربح %',
        ],
        data.productRows.map((r) => [
          r.name,
          r.sku,
          r.categoryLabel,
          r.qtyGross,
          r.qtyReturned,
          r.qtySold,
          r.revenue,
          r.cost,
          r.profit,
          `${r.marginPct}%`,
        ])
      );
      return;
    }
    if (viewMode === 'by_customer') {
      exportToCsv(
        `AMH-Profit-Customers-${todayISO()}.csv`,
        [
          'العميل',
          'التصنيف',
          'عدد الفواتير',
          'ربح (YER)',
          'ربح (SAR)',
          'ربح (USD)',
          `إجمالي صافي الربح (${baseCurrency})`,
          'هامش الربح %',
        ],
        data.customerRows.map((r) => [
          r.customerName,
          r.category,
          r.invoiceCount,
          r.byCurrency.YER.profit,
          r.byCurrency.SAR.profit,
          r.byCurrency.USD.profit,
          r.profitBase,
          `${r.marginPct}%`,
        ])
      );
      return;
    }
    exportToCsv(
      `AMH-Profit-Daily-${todayISO()}.csv`,
      [
        'التاريخ',
        'عدد الفواتير',
        `مجمل ربح المبيعات (${baseCurrency})`,
        `ربح الصيانة (${baseCurrency})`,
        `المصروفات (${baseCurrency})`,
        `صافي الربح النهائي (${baseCurrency})`,
      ],
      data.dailyRows.map((d) => [
        d.date,
        d.invoiceCount,
        d.salesProfit,
        d.repairProfit,
        d.operatingExpenses,
        d.netProfit,
      ])
    );
  };

  return (
    <div className="space-y-5 amh-report-scope amh-executive-reports">
      {/* Control Bar: Tabs + Currency Filter + Date Range + Search + Print/Export */}
      <div className="no-print bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 rounded-xl">
            {(
              [
                ['by_invoice', 'أرباح الفواتير (مع أصناف كل فاتورة)', TrendingUp],
                ['by_product', 'أرباح الأصناف', Package],
                ['by_customer', 'أرباح العملاء', Users],
                ['by_day_and_repair', 'أرباح الصيانة واليوميات', Calendar],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setViewMode(k)}
                className={`py-1.5 px-3 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  viewMode === k
                    ? 'bg-white text-slate-900 border border-slate-200 font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportProfitCsv}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              <span>تصدير جدول الأرباح CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-1.5 text-xs font-bold bg-[#111214] text-[#F4D87B] border border-[#D9B23B]/40 rounded-xl hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة تقرير الأرباح A4</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <label className="block font-medium text-slate-700 mb-1">
              فلتر العملة (بدون خلط العملات)
            </label>
            <select
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
              className="w-full px-2.5 py-2 bg-sky-50 border border-sky-300 text-sky-950 font-semibold rounded-lg"
            >
              <option value="ALL">جميع العملات (عرض كل عملة مستقلة)</option>
              <option value="YER">ريال يمني فقط (ر.ي - YER)</option>
              <option value="SAR">ريال سعودي فقط (ر.س - SAR)</option>
              <option value="USD">دولار أمريكي فقط ($ - USD)</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">فلتر العميل</label>
            <select
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">كل العملاء</option>
              {parties
                .filter((p) => p.partyType !== 'supplier')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">من تاريخ</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => onDateFromChange(e.target.value)}
              className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">إلى تاريخ</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => onDateToChange(e.target.value)}
              className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div className="lg:col-span-3">
            <label className="block font-medium text-slate-700 mb-1">بحث</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="رقم الفاتورة، العميل، أو اسم الصنف..."
                className="w-full pr-9 pl-3 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Unmixed Multi-Currency Sales Profit Table (أرباح المبيعات حسب كل عملة بدون خلط) */}
      <div className="bg-white border border-[#D9B23B]/45 rounded-2xl overflow-hidden">
        <div className="px-5 py-3 bg-[#111214] text-white border-b border-[#D9B23B]/35 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold flex items-center gap-2 text-[#F4D87B]">
            <TrendingUp className="w-4 h-4" />
            <span>ملخص أرباح المبيعات حسب كل عملة مستقلة (بدون خلط العملات — YER / SAR / USD)</span>
          </div>
          <span className="text-[11px] text-slate-300">
            كل عملة محسوبة بمبيعاتها وتكلفتها وصافي ربحها المستقل
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-800">
                <th className="py-2.5 px-3 text-right font-bold border-l border-slate-200">العملة</th>
                <th className="py-2.5 px-3 text-center font-bold border-l border-slate-200">
                  عدد الفواتير
                </th>
                <th className="py-2.5 px-3 text-left font-bold border-l border-slate-200">
                  إجمالي المبيعات
                </th>
                <th className="py-2.5 px-3 text-left font-bold border-l border-slate-200">
                  مرتجع المبيعات
                </th>
                <th className="py-2.5 px-3 text-left font-bold border-l border-slate-200">
                  صافي المبيعات
                </th>
                <th className="py-2.5 px-3 text-left font-bold border-l border-slate-200">
                  تكلفة البضاعة المباعة
                </th>
                <th className="py-2.5 px-3 text-left font-bold border-l border-slate-200">
                  مجمل الربح (بنفس العملة)
                </th>
                <th className="py-2.5 px-3 text-center font-bold">هامش الربح %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {data.currencySummaries.map((cs) => (
                <tr
                  key={cs.currency}
                  className={`hover:bg-slate-50 ${
                    currencyFilter === cs.currency ? 'bg-sky-50/70' : ''
                  }`}
                >
                  <td className="py-2.5 px-3 font-bold text-slate-900 border-l border-slate-200">
                    {CURRENCY_NAMES[cs.currency]} ({cs.currency})
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono-num font-bold text-slate-700 border-l border-slate-200">
                    {cs.invoiceCount}
                  </td>
                  <td
                    className="py-2.5 px-3 text-left font-mono-num text-slate-800 border-l border-slate-200"
                    dir="ltr"
                  >
                    {formatMoney(cs.grossSalesNative, cs.currency)}
                  </td>
                  <td
                    className="py-2.5 px-3 text-left font-mono-num text-rose-700 border-l border-slate-200"
                    dir="ltr"
                  >
                    {formatMoney(cs.returnsNative, cs.currency)}
                  </td>
                  <td
                    className="py-2.5 px-3 text-left font-mono-num font-bold text-slate-900 border-l border-slate-200"
                    dir="ltr"
                  >
                    {formatMoney(cs.netSalesNative, cs.currency)}
                  </td>
                  <td
                    className="py-2.5 px-3 text-left font-mono-num text-amber-800 border-l border-slate-200"
                    dir="ltr"
                  >
                    {formatMoney(cs.cogsNative, cs.currency)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-left font-mono-num font-extrabold border-l border-slate-200 ${
                      cs.grossProfitNative >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                    dir="ltr"
                  >
                    {formatMoney(cs.grossProfitNative, cs.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono-num font-bold">
                    <span
                      className={`px-2 py-0.5 rounded ${
                        cs.marginPct >= 10
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : cs.marginPct >= 0
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-red-50 text-red-800 border border-red-200'
                      }`}
                    >
                      {cs.marginPct}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 6-Card Full Profit Equation Strip (Base Currency Valuation) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
          <div className="text-[11px] text-slate-500">صافي المبيعات ({baseCurrency})</div>
          <div className="font-mono-num text-base font-bold text-slate-900 mt-1" dir="ltr">
            {formatMoney(data.totalRevenue, baseCurrency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {data.invoiceRows.length} فاتورة في النطاق
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
          <div className="text-[11px] text-slate-500">تكلفة البضاعة المباعة (COGS)</div>
          <div className="font-mono-num text-base font-bold text-amber-700 mt-1" dir="ltr">
            {formatMoney(data.totalCost, baseCurrency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">حسب تكلفة شراء كل صنف</div>
        </div>

        <div className="bg-white border border-emerald-200/90 rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-emerald-900">مجمل ربح المبيعات</div>
          <div
            className={`font-mono-num text-base font-bold mt-1 ${
              data.totalProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
            dir="ltr"
          >
            {formatMoney(data.totalProfit, baseCurrency)}
          </div>
          <div className="text-[10px] text-sky-700 font-semibold mt-0.5">
            هامش الربح: {data.avgMargin}%
          </div>
        </div>

        <div className="bg-white border border-sky-200/90 rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-sky-900">صافي ربح الصيانة</div>
          <div className="font-mono-num text-base font-bold text-sky-700 mt-1" dir="ltr">
            {formatMoney(data.totalRepairProfit, baseCurrency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            إيراد {formatMoney(data.totalRepairRevenue, baseCurrency)} - قطع{' '}
            {formatMoney(data.totalRepairPartsCost, baseCurrency)}
          </div>
        </div>

        <div className="bg-white border border-rose-200/90 rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-rose-900">المصروفات التشغيلية</div>
          <div className="font-mono-num text-base font-bold text-rose-700 mt-1" dir="ltr">
            {formatMoney(data.totalOperatingExpenses, baseCurrency)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            سندات الصرف وحسابات المصروفات
          </div>
        </div>

        <div
          className={`border rounded-2xl p-4 ${
            data.totalNetProfitAfterExpenses >= 0
              ? 'bg-[#111214] text-white border-[#D9B23B]/45'
              : 'bg-red-50/70 border-red-400'
          }`}
        >
          <div
            className={`text-[11px] font-extrabold ${
              data.totalNetProfitAfterExpenses >= 0 ? 'text-[#F4D87B]' : 'text-slate-900'
            }`}
          >
            صافي الربح الحقيقي النهائي
          </div>
          <div
            className={`font-mono-num text-base font-extrabold mt-1 ${
              data.totalNetProfitAfterExpenses >= 0 ? 'text-emerald-300' : 'text-red-700'
            }`}
            dir="ltr"
          >
            {formatMoney(data.totalNetProfitAfterExpenses, baseCurrency)}
          </div>
          <div
            className={`text-[10px] mt-0.5 ${
              data.totalNetProfitAfterExpenses >= 0 ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            بعد إضافة الصيانة وخصم المصروفات
          </div>
        </div>
      </div>

      {data.lossCount > 0 && (
        <div className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 flex items-center gap-2 font-semibold">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>
            تنبيه محاسبي: يوجد {data.lossCount} فاتورة بيع تم بيعها بأقل من سعر التكلفة في الفترة المحددة.
          </span>
        </div>
      )}

      {/* Detail Tables by Selected Mode */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-700" />
            <span>
              {viewMode === 'by_invoice'
                ? 'تحليل أرباح الفواتير التفصيلي (بعملة كل فاتورة بدون خلط + تفصيل ربح كل صنف)'
                : viewMode === 'by_product'
                ? 'تحليل أرباح الأصناف (الكميات المباعة والمرتجعة وصافي الربح والهامش)'
                : viewMode === 'by_customer'
                ? 'تحليل ربحية العملاء (مبيعات وربح كل عميل بكل عملة)'
                : 'تحليل أرباح الصيانة والأرباح اليومية الصافية'}
            </span>
          </h3>
        </div>

        <div className="overflow-x-auto">
          {viewMode === 'by_invoice' && (
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3 text-right font-semibold">رقم الفاتورة</th>
                  <th className="py-2.5 px-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2.5 px-3 text-right font-semibold">النوع · العميل</th>
                  <th className="py-2.5 px-2.5 text-center font-semibold">العملة</th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي المبيعات (بعملة الفاتورة)
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    التكلفة (بعملة الفاتورة)
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي الربح (بعملة الفاتورة)
                  </th>
                  <th className="py-2.5 px-3 text-center font-semibold">الهامش %</th>
                  <th className="py-2.5 px-3 text-center font-semibold no-print">أصناف الفاتورة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.invoiceRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-500">
                      لا توجد فواتير مبيعات مطابقة للفلاتر المحددة.
                    </td>
                  </tr>
                ) : (
                  data.invoiceRows.map((r) => {
                    const isExpanded = expandedInvoiceId === r.inv.id;
                    return (
                      <Fragment key={r.inv.id}>
                        <tr
                          className={`hover:bg-slate-50/70 ${
                            r.profitNative < 0 && r.inv.invoiceType === 'sale'
                              ? 'bg-red-50/50'
                              : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 font-mono-num font-bold text-sky-700" dir="ltr">
                            {onOpenInvoice ? (
                              <button
                                type="button"
                                onClick={() => onOpenInvoice(r.inv)}
                                className="hover:underline inline-flex items-center gap-1 text-sky-700"
                                title="فتح الفاتورة الأصلية"
                              >
                                <span>{r.inv.invoiceNo}</span>
                                <ExternalLink className="w-3 h-3 no-print" />
                              </button>
                            ) : (
                              r.inv.invoiceNo
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-600" dir="ltr">
                            {r.inv.date}
                          </td>
                          <td className="py-2.5 px-3 text-slate-900 font-medium">
                            {INVOICE_TYPE_LABELS[r.inv.invoiceType]} · {r.inv.partyName}
                          </td>
                          <td className="py-2.5 px-2.5 text-center">
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono-num font-bold text-[11px] text-slate-800">
                              {r.currency}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-semibold" dir="ltr">
                            {formatMoney(r.netSaleNative, r.currency)}
                          </td>
                          <td
                            className="py-2.5 px-3 text-left font-mono-num text-amber-700"
                            dir="ltr"
                          >
                            {formatMoney(r.totalCostNative, r.currency)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-left font-mono-num font-bold ${
                              r.profitNative >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(r.profitNative, r.currency)}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono-num font-semibold">
                            <span
                              className={
                                r.marginPct >= 10
                                  ? 'text-emerald-700'
                                  : r.marginPct >= 0
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                              }
                            >
                              {r.marginPct}%
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center no-print">
                            <div className="inline-flex items-center gap-1.5">
                              {onOpenInvoice && (
                                <button
                                  type="button"
                                  onClick={() => onOpenInvoice(r.inv)}
                                  className="px-2.5 py-1 text-[11px] font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>فتح الفاتورة</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedInvoiceId(isExpanded ? null : r.inv.id)
                                }
                                className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <span>الأصناف ({r.itemBreakdowns.length})</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={9} className="p-3 border-b border-slate-200">
                              <div className="text-[11px] font-bold text-slate-700 mb-2">
                                تفصيل ربح أصناف الفاتورة رقم {r.inv.invoiceNo} بعملة ({r.currency}):
                              </div>
                              <table className="w-full text-[11px] bg-white border border-slate-200 rounded-lg overflow-hidden">
                                <thead className="bg-slate-100 text-slate-700">
                                  <tr>
                                    <th className="py-1.5 px-2.5 text-right">الصنف</th>
                                    <th className="py-1.5 px-2.5 text-center">الكمية</th>
                                    <th className="py-1.5 px-2.5 text-left">سعر البيع للوحدة</th>
                                    <th className="py-1.5 px-2.5 text-left">تكلفة الوحدة</th>
                                    <th className="py-1.5 px-2.5 text-left">إجمالي البيع</th>
                                    <th className="py-1.5 px-2.5 text-left">إجمالي التكلفة</th>
                                    <th className="py-1.5 px-2.5 text-left">صافي ربح الصنف</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {r.itemBreakdowns.map((ib, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                                        {ib.name}{' '}
                                        {ib.sku && (
                                          <span className="text-[10px] font-mono-num text-slate-400">
                                            ({ib.sku})
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-center font-mono-num font-bold">
                                        {ib.qty}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-left font-mono-num" dir="ltr">
                                        {formatMoney(ib.unitPriceNative, r.currency)}
                                      </td>
                                      <td
                                        className="py-1.5 px-2.5 text-left font-mono-num text-amber-700"
                                        dir="ltr"
                                      >
                                        {formatMoney(ib.unitCostNative, r.currency)}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-left font-mono-num" dir="ltr">
                                        {formatMoney(ib.lineSaleNative, r.currency)}
                                      </td>
                                      <td
                                        className="py-1.5 px-2.5 text-left font-mono-num text-amber-700"
                                        dir="ltr"
                                      >
                                        {formatMoney(ib.lineCostNative, r.currency)}
                                      </td>
                                      <td
                                        className={`py-1.5 px-2.5 text-left font-mono-num font-bold ${
                                          ib.lineProfitNative >= 0
                                            ? 'text-emerald-700'
                                            : 'text-red-700'
                                        }`}
                                        dir="ltr"
                                      >
                                        {formatMoney(ib.lineProfitNative, r.currency)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {viewMode === 'by_product' && (
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4 text-right font-semibold">الصنف · الفئة</th>
                  <th className="py-2.5 px-2.5 text-center font-semibold">كمية مباعة</th>
                  <th className="py-2.5 px-2.5 text-center font-semibold">مرتجع</th>
                  <th className="py-2.5 px-2.5 text-center font-semibold">صافي الكمية</th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي المبيعات ({baseCurrency})
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    إجمالي التكلفة ({baseCurrency})
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي الربح ({baseCurrency})
                  </th>
                  <th className="py-2.5 px-3 text-center font-semibold">هامش الربح %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.productRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      لا توجد مبيعات أصناف في النطاق المحدد.
                    </td>
                  </tr>
                ) : (
                  data.productRows.map((r) => (
                    <tr key={r.productId} className={r.profit < 0 ? 'bg-red-50/50' : ''}>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        <div>{r.name}</div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                          <span>{r.categoryLabel}</span>
                          {r.sku && <span className="font-mono-num">· {r.sku}</span>}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 text-center font-mono-num text-slate-700">
                        {r.qtyGross}
                      </td>
                      <td className="py-2.5 px-2.5 text-center font-mono-num text-rose-600">
                        {r.qtyReturned}
                      </td>
                      <td className="py-2.5 px-2.5 text-center font-mono-num font-bold text-slate-900">
                        {r.qtySold}
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                        {formatMoney(r.revenue, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono-num text-amber-700" dir="ltr">
                        {formatMoney(r.cost, baseCurrency)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-left font-mono-num font-bold ${
                          r.profit >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                        dir="ltr"
                      >
                        {formatMoney(r.profit, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono-num font-semibold">
                        {r.marginPct}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {viewMode === 'by_customer' && (
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4 text-right font-semibold">العميل · التصنيف</th>
                  <th className="py-2.5 px-2.5 text-center font-semibold">عدد الفواتير</th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي الربح (ر.ي YER)
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي الربح (ر.س SAR)
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    صافي الربح ($ USD)
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">
                    إجمالي الربح المعادل ({baseCurrency})
                  </th>
                  <th className="py-2.5 px-3 text-center font-semibold">هامش الربح %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.customerRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      لا توجد مبيعات عملاء في النطاق المحدد.
                    </td>
                  </tr>
                ) : (
                  data.customerRows.map((c) => (
                    <tr key={c.customerKey} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{c.customerName}</div>
                        <div className="text-[10px] text-slate-500">{c.category}</div>
                      </td>
                      <td className="py-2.5 px-2.5 text-center font-mono-num font-bold">
                        {c.invoiceCount}
                      </td>
                      <td
                        className="py-2.5 px-3 text-left font-mono-num font-semibold text-slate-800"
                        dir="ltr"
                      >
                        {c.byCurrency.YER.profit !== 0
                          ? formatMoney(c.byCurrency.YER.profit, 'YER')
                          : '—'}
                      </td>
                      <td
                        className="py-2.5 px-3 text-left font-mono-num font-semibold text-slate-800"
                        dir="ltr"
                      >
                        {c.byCurrency.SAR.profit !== 0
                          ? formatMoney(c.byCurrency.SAR.profit, 'SAR')
                          : '—'}
                      </td>
                      <td
                        className="py-2.5 px-3 text-left font-mono-num font-semibold text-slate-800"
                        dir="ltr"
                      >
                        {c.byCurrency.USD.profit !== 0
                          ? formatMoney(c.byCurrency.USD.profit, 'USD')
                          : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-left font-mono-num font-bold ${
                          c.profitBase >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                        dir="ltr"
                      >
                        {formatMoney(c.profitBase, baseCurrency)}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono-num font-semibold">
                        {c.marginPct}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {viewMode === 'by_day_and_repair' && (
            <div className="divide-y divide-slate-200">
              {/* Daily Profit Breakdown */}
              <div className="p-4">
                <div className="text-xs font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-sky-700" />
                  <span>جدول صافي الأرباح اليومية (مبيعات + صيانة - مصروفات):</span>
                </div>
                <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 text-right font-semibold">التاريخ</th>
                      <th className="py-2 px-3 text-center font-semibold">عدد الفواتير</th>
                      <th className="py-2 px-3 text-left font-semibold">مجمل ربح المبيعات</th>
                      <th className="py-2 px-3 text-left font-semibold">صافي ربح الصيانة</th>
                      <th className="py-2 px-3 text-left font-semibold">المصروفات التشغيلية</th>
                      <th className="py-2 px-3 text-left font-semibold">صافي ربح اليوم النهائي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.dailyRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          لا توجد حركات يومية في النطاق المحدد.
                        </td>
                      </tr>
                    ) : (
                      data.dailyRows.map((d) => (
                        <tr key={d.date} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono-num font-semibold text-slate-800" dir="ltr">
                            {d.date}
                          </td>
                          <td className="py-2 px-3 text-center font-mono-num">{d.invoiceCount}</td>
                          <td
                            className="py-2 px-3 text-left font-mono-num font-semibold text-emerald-700"
                            dir="ltr"
                          >
                            {formatMoney(d.salesProfit, baseCurrency)}
                          </td>
                          <td
                            className="py-2 px-3 text-left font-mono-num font-semibold text-sky-700"
                            dir="ltr"
                          >
                            {formatMoney(d.repairProfit, baseCurrency)}
                          </td>
                          <td
                            className="py-2 px-3 text-left font-mono-num font-semibold text-rose-700"
                            dir="ltr"
                          >
                            {formatMoney(d.operatingExpenses, baseCurrency)}
                          </td>
                          <td
                            className={`py-2 px-3 text-left font-mono-num font-bold ${
                              d.netProfit >= 0 ? 'text-emerald-800' : 'text-red-700'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(d.netProfit, baseCurrency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Maintenance Tickets Profit Breakdown */}
              <div className="p-4">
                <div className="text-xs font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                  <Wrench className="w-4 h-4 text-amber-600" />
                  <span>تفصيل أرباح بطاقات الصيانة المكتملة والمسلّمة ({data.repairRows.length}):</span>
                </div>
                <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 text-right font-semibold">رقم البطاقة</th>
                      <th className="py-2 px-3 text-right font-semibold">التاريخ</th>
                      <th className="py-2 px-3 text-right font-semibold">العميل · الجهاز</th>
                      <th className="py-2 px-3 text-left font-semibold">إيراد الصيانة</th>
                      <th className="py-2 px-3 text-left font-semibold">تكلفة قطع الغيار</th>
                      <th className="py-2 px-3 text-left font-semibold">صافي ربح الصيانة</th>
                      {onOpenRepair && (
                        <th className="py-2 px-3 text-center font-semibold no-print">فتح البطاقة</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.repairRows.length === 0 ? (
                      <tr>
                        <td colSpan={onOpenRepair ? 7 : 6} className="py-6 text-center text-slate-500">
                          لا توجد بطاقات صيانة مكتملة أو مسلّمة في الفترة المحددة.
                        </td>
                      </tr>
                    ) : (
                      data.repairRows.map((r) => (
                        <tr key={r.rep.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono-num font-bold text-sky-700" dir="ltr">
                            {onOpenRepair ? (
                              <button
                                type="button"
                                onClick={() => onOpenRepair(r.rep)}
                                className="hover:underline inline-flex items-center gap-1 text-sky-700"
                              >
                                <span>{r.rep.ticketNo}</span>
                                <ExternalLink className="w-3 h-3 no-print" />
                              </button>
                            ) : (
                              r.rep.ticketNo
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono-num text-slate-600" dir="ltr">
                            {r.date}
                          </td>
                          <td className="py-2 px-3 text-slate-900">
                            {r.rep.customerName} · {r.rep.deviceModel}
                          </td>
                          <td className="py-2 px-3 text-left font-mono-num" dir="ltr">
                            {formatMoney(r.revenue, baseCurrency)}
                          </td>
                          <td
                            className="py-2 px-3 text-left font-mono-num text-amber-700"
                            dir="ltr"
                          >
                            {formatMoney(r.partsCost, baseCurrency)}
                          </td>
                          <td
                            className={`py-2 px-3 text-left font-mono-num font-bold ${
                              r.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(r.netProfit, baseCurrency)}
                          </td>
                          {onOpenRepair && (
                            <td className="py-2 px-3 text-center no-print">
                              <button
                                type="button"
                                onClick={() => onOpenRepair(r.rep)}
                                className="px-2 py-1 text-[11px] font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <Wrench className="w-3 h-3" />
                                <span>فتح البطاقة</span>
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2) Crystal Stagnant / Inactive Items Report (الأصناف الراكدة غير النشطة)
// ============================================================================
export function StagnantStockReport({
  products,
  invoices,
  settings,
  daysThreshold,
  onDaysThresholdChange,
}: {
  products: Product[];
  invoices: Invoice[];
  settings: WorkspaceSettings;
  daysThreshold: number;
  onDaysThresholdChange: (d: number) => void;
}) {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const currency = settings.baseCurrency;

  const data = useMemo(() => {
    const lastSaleByProduct = new Map<string, string>();
    for (const inv of invoices) {
      if (!isInvoiceActive(inv) || inv.invoiceType !== 'sale') continue;
      for (const it of inv.items) {
        const prev = lastSaleByProduct.get(it.productId);
        if (!prev || inv.date > prev) {
          lastSaleByProduct.set(it.productId, inv.date);
        }
      }
    }

    const todayMs = new Date(`${todayISO()}T00:00:00`).getTime();

    const rows = products
      .filter((p) => isRecordActive(p) && p.stockQty > 0)
      .map((p) => {
        const lastSaleDate = lastSaleByProduct.get(p.id) || '';
        const daysSinceSale = lastSaleDate
          ? Math.max(
              0,
              Math.floor((todayMs - new Date(`${lastSaleDate}T00:00:00`).getTime()) / 86400000)
            )
          : null;
        const frozenCapital = Number(((Number(p.stockQty) || 0) * (Number(p.costPrice) || 0)).toFixed(2));
        return {
          product: p,
          lastSaleDate,
          daysSinceSale,
          frozenCapital,
        };
      })
      .filter((r) => {
        if (daysThreshold === -1) {
          if (r.lastSaleDate !== '') return false;
        } else {
          if (r.daysSinceSale !== null && r.daysSinceSale < daysThreshold) return false;
        }
        if (!deferredSearch.trim()) return true;
        return matchesProductWordTokens(
          deferredSearch,
          r.product.name,
          r.product.sku,
          r.product.barcode,
          r.product.brand
        );
      })
      .sort((a, b) => b.frozenCapital - a.frozenCapital);

    const totalFrozenCapital = rows.reduce((s, r) => s + r.frozenCapital, 0);
    const totalQty = rows.reduce((s, r) => s + r.product.stockQty, 0);

    return { rows, totalFrozenCapital, totalQty };
  }, [products, invoices, daysThreshold, deferredSearch]);

  return (
    <div className="space-y-5 amh-report-scope amh-executive-reports">
      <div className="no-print bg-white border border-slate-200/90 rounded-2xl p-4 flex flex-wrap items-end justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-700">مدة الركود (لم يُبع منذ):</span>
          {(
            [
              [15, '15 يوم'],
              [30, '30 يوم'],
              [60, '60 يوم'],
              [90, '90 يوم'],
              [-1, 'لم يُبع أبداً'],
            ] as const
          ).map(([d, label]) => (
            <button
              key={d}
              type="button"
              onClick={() => onDaysThresholdChange(d)}
              className={`px-3 py-1.5 rounded-xl font-semibold border transition-colors ${
                daysThreshold === d
                  ? 'bg-[#111214] text-[#F4D87B] border-[#D9B23B]/45'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالصنف أو الماركة..."
            className="w-full pr-9 pl-3 py-1.5 border border-slate-300 rounded-xl bg-white"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
          <div className="text-xs text-slate-500">عدد الأصناف الراكدة</div>
          <div className="font-mono-num text-xl font-bold text-amber-700 mt-1">
            {data.rows.length} صنف
          </div>
        </div>
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
          <div className="text-xs text-slate-500">إجمالي الكميات الراكدة بالمخازن</div>
          <div className="font-mono-num text-xl font-bold text-slate-900 mt-1">
            {data.totalQty} قطعة
          </div>
        </div>
        <div className="bg-amber-50/45 border border-[#D9B23B]/45 rounded-2xl p-4">
          <div className="text-xs text-amber-900 font-semibold">قيمة رأس المال المجمد (بالتكلفة)</div>
          <div className="font-mono-num text-xl font-bold text-red-700 mt-1" dir="ltr">
            {formatMoney(data.totalFrozenCapital, currency)}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-700" />
            <span>تقرير الأصناف الراكدة وغير النشطة (كريستال)</span>
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-4 text-right font-medium">الصنف · الكود</th>
                <th className="py-2.5 px-3 text-right font-medium">الفئة · المستودع</th>
                <th className="py-2.5 px-3 text-center font-medium">الرصيد المتوفر</th>
                <th className="py-2.5 px-3 text-right font-medium">آخر تاريخ بيع</th>
                <th className="py-2.5 px-3 text-left font-medium">تكلفة الوحدة</th>
                <th className="py-2.5 px-4 text-left font-medium">رأس المال المجمد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-emerald-700 font-medium">
                    ممتاز! لا توجد أصناف راكدة ضمن هذه المدة.
                  </td>
                </tr>
              ) : (
                data.rows.map((r) => (
                  <tr key={r.product.id}>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">
                      <div>{r.product.name}</div>
                      <div className="text-[10px] font-mono-num text-slate-400">
                        {r.product.sku}
                        {r.product.brand ? ` · ${r.product.brand}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {CATEGORY_LABELS[r.product.category]} ·{' '}
                      {WAREHOUSE_LABELS[r.product.warehouse]}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono-num font-bold text-slate-900">
                      {r.product.stockQty}
                    </td>
                    <td className="py-2.5 px-3">
                      {r.lastSaleDate ? (
                        <div>
                          <span className="font-mono-num text-slate-800">{r.lastSaleDate}</span>
                          <span className="text-[11px] text-amber-700 mr-1.5">
                            (منذ {r.daysSinceSale} يوم)
                          </span>
                        </div>
                      ) : (
                        <span className="text-red-600 font-semibold">لم يُبع أبداً</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                      {formatMoney(r.product.costPrice, currency)}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono-num font-bold text-red-700"
                      dir="ltr"
                    >
                      {formatMoney(r.frozenCapital, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3) Crystal Daily Cashbox Reconciliation (مطابقة الصندوق اليومي / إقفال الدرج)
// ============================================================================
export function CashboxReconciliationReport({
  accounts,
  vouchers,
  invoices,
  repairs,
  settings,
  selectedDate,
  onDateChange,
  onOpenVoucher,
}: {
  accounts: Account[];
  vouchers: Voucher[];
  invoices: Invoice[];
  repairs: RepairCard[];
  settings: WorkspaceSettings;
  selectedDate: string;
  onDateChange: (d: string) => void;
  onOpenVoucher?: (v: Voucher) => void;
}) {
  const currency = settings.baseCurrency;
  const [cashboxCode, setCashboxCode] = useState<string>('1101');
  const [actualCounted, setActualCounted] = useState<string>('');
  const [cashierName, setCashierName] = useState('');
  const [reconcileNotes, setReconcileNotes] = useState('');

  const summary = useMemo(() => {
    const account = accounts.find((a) => isRecordActive(a) && a.code === cashboxCode);
    const storedBookBalance = Number((account?.balance ?? 0).toFixed(2));

    let dayIn = 0;
    let dayOut = 0;
    let ledgerPostedNet = 0;
    let reversedIgnoredCount = 0;
    let mispostedCreditCount = 0;
    const dayMoves: {
      id: string;
      voucherNo: string;
      voucher: Voucher;
      description: string;
      inAmount: number;
      outAmount: number;
    }[] = [];

    for (const v of vouchers) {
      if (!isRecordActive(v)) continue;
      if (v.status === 'reversed') {
        if (v.date === selectedDate && (v.lines || []).some((l) => l.accountCode === cashboxCode)) {
          reversedIgnoredCount += 1;
        }
        continue;
      }
      const desc = String(v.description || '');
      const linkedInv =
        v.sourceModule === 'invoice' && v.sourceRef
          ? invoices.find((inv) => {
              if (!isInvoiceActive(inv)) return false;
              const ref = String(v.sourceRef || '').trim();
              return (
                String(inv.invoiceNo || '').trim() === ref ||
                String(inv.id || '').trim() === ref ||
                (inv.originalNo ? String(inv.originalNo).trim() === ref : false)
              );
            })
          : undefined;
      const isCreditReturnInv = Boolean(linkedInv && isCreditReturnInvoice(linkedInv));
      const hasCreditInv = Boolean(
        linkedInv &&
          (linkedInv.paymentMethod === 'credit' || linkedInv.paymentMethod === 'installment') &&
          linkedInv.partyName !== 'عميل نقدي' &&
          linkedInv.partyName !== 'مورد نقدي'
      );
      for (const l of v.lines || []) {
        const effCode = cashboxCode === '1101' && l.accountCode === '1102' ? '1101' : l.accountCode;
        if (effCode !== cashboxCode) continue;
        const d = Number(l.debit) || 0;
        const c = Number(l.credit) || 0;
        if (isCreditReturnInv && isAnyCashboxAccountCode(effCode)) {
          if (d > 0 || c > 0) mispostedCreditCount += 1;
          continue;
        }
        ledgerPostedNet += d - c;
        if (hasCreditInv && (d > 0 || c > 0)) {
          mispostedCreditCount += 1;
        }
        if (v.date !== selectedDate) continue;
        dayIn += d;
        dayOut += c;
        dayMoves.push({
          id: `${v.id}-${l.accountCode}-${dayMoves.length}`,
          voucherNo: v.voucherNo,
          voucher: v,
          description: desc || l.memo || 'حركة صندوق',
          inAmount: d,
          outAmount: c,
        });
      }
    }

    const openingBase =
      account?.openingBalances && typeof account.openingBalances === 'object'
        ? Number(account.openingBalances[currency] || 0)
        : Number((storedBookBalance - ledgerPostedNet).toFixed(2));
    const ledgerBookBalance = Number((openingBase + ledgerPostedNet).toFixed(2));
    const bookDrift = Number((storedBookBalance - ledgerBookBalance).toFixed(2));

    const dayCashSales = invoices
      .filter(
        (i) =>
          isInvoiceActive(i) &&
          i.date === selectedDate &&
          i.invoiceType === 'sale' &&
          i.paymentMethod !== 'credit'
      )
      .reduce(
        (s, i) =>
          s +
          convertToBase(
            i.paidAmount,
            Number(i.exchangeRateAtTime) > 0 ? Number(i.exchangeRateAtTime) : i.exchangeRate
          ),
        0
      );

    const dayRepairCash = repairs
      .filter((r) => isRepairActive(r) && (r.deliveredAt || '').startsWith(selectedDate))
      .reduce((s, r) => s + (r.totalCost - r.remainingAmount), 0);

    const dayNet = Number((dayIn - dayOut).toFixed(2));
    return {
      accountName:
        account?.name ||
        (() => {
          const cb = getCashboxByAccountCode(cashboxCode);
          return cb ? CASHBOX_LABELS[cb] : 'الصندوق';
        })(),
      totalBookBalance: ledgerBookBalance,
      storedBookBalance,
      bookDrift,
      reversedIgnoredCount,
      mispostedCreditCount,
      dayIn: Number(dayIn.toFixed(2)),
      dayOut: Number(dayOut.toFixed(2)),
      dayNet,
      dayCashSales: Number(dayCashSales.toFixed(2)),
      dayRepairCash: Number(dayRepairCash.toFixed(2)),
      dayMoves,
    };
  }, [accounts, vouchers, invoices, repairs, cashboxCode, selectedDate, currency]);

  const parsedActual = actualCounted.trim() === '' ? null : Number(actualCounted);
  const variance =
    parsedActual !== null && Number.isFinite(parsedActual)
      ? Number((parsedActual - summary.totalBookBalance).toFixed(2))
      : null;

  return (
    <div className="space-y-5 amh-report-scope amh-executive-reports">
      {/* Controls */}
      <div className="no-print bg-white border border-slate-200/90 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs items-end">
        <div>
          <label className="block font-medium text-slate-700 mb-1">تاريخ الإقفال والمطابقة</label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => onDateChange(e.target.value)}
            className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-xl bg-white"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">الصندوق / الخزينة</label>
          <select
            value={cashboxCode}
            onChange={(e) => setCashboxCode(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
          >
            {ALL_CASHBOXES.map((cb) => {
              const code = CASHBOX_ACCOUNT_CODES[cb];
              return (
                <option key={cb} value={code}>
                  {code} — {CASHBOX_LABELS[cb]}
                </option>
              );
            })}
          </select>
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">
            المبلغ الفعلي المعدود في الدرج ({currency})
          </label>
          <input
            type="number"
            step="0.01"
            value={actualCounted}
            onChange={(e) => setActualCounted(e.target.value)}
            placeholder={String(summary.totalBookBalance)}
            className="w-full px-3 py-2 font-mono-num font-bold border border-[#D9B23B]/60 rounded-xl bg-amber-50/35 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/50"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1">اسم أمين الصندوق / الكاشير</label>
          <input
            type="text"
            value={cashierName}
            onChange={(e) => setCashierName(e.target.value)}
            placeholder="اختياري لمحضر الإقفال..."
            className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
          />
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
          <div className="text-xs text-slate-500">مقبوضات اليوم ({summary.accountName})</div>
          <div className="font-mono-num text-lg font-bold text-emerald-700 mt-1" dir="ltr">
            +{formatMoney(summary.dayIn, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4">
          <div className="text-xs text-slate-500">مدفوعات ومصروفات اليوم</div>
          <div className="font-mono-num text-lg font-bold text-red-700 mt-1" dir="ltr">
            -{formatMoney(summary.dayOut, currency)}
          </div>
        </div>
        <div className="bg-[#111214] text-white border border-[#D9B23B]/45 rounded-2xl p-4">
          <div className="text-xs text-[#F4D87B] font-semibold">الرصيد الدفتري الحالي بالنظام</div>
          <div className="font-mono-num text-lg font-extrabold text-white mt-1" dir="ltr">
            {formatMoney(summary.totalBookBalance, currency)}
          </div>
        </div>
        <div
          className={`border rounded-2xl p-4 ${
            variance === null
              ? 'bg-white border-slate-200/90'
              : variance === 0
              ? 'bg-emerald-50 border-emerald-300'
              : variance > 0
              ? 'bg-sky-50 border-sky-300'
              : 'bg-red-50 border-red-300'
          }`}
        >
          <div className="text-xs text-slate-600 font-medium">نتيجة المطابقة (العجز / الفائض)</div>
          {variance === null ? (
            <div className="text-xs text-slate-500 mt-2">
              أدخل المبلغ الفعلي المعدود بالدرج لإظهار الفرق
            </div>
          ) : (
            <div className="mt-1 flex items-center gap-1.5">
              {variance === 0 ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 ${
                    variance > 0 ? 'text-sky-700' : 'text-red-700'
                  }`}
                />
              )}
              <span
                className={`font-mono-num text-lg font-bold ${
                  variance === 0
                    ? 'text-emerald-800'
                    : variance > 0
                    ? 'text-sky-800'
                    : 'text-red-700'
                }`}
                dir="ltr"
              >
                {variance === 0
                  ? 'مطابق 100%'
                  : `${variance > 0 ? '+' : ''}${formatMoney(variance, currency)}`}
              </span>
            </div>
          )}
        </div>
      </div>

      {(Math.abs(summary.bookDrift) >= 1 ||
        summary.mispostedCreditCount > 0 ||
        summary.reversedIgnoredCount > 0) && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 text-xs text-amber-900 space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>تنبيه أسباب فرق المطابقة المكتشفة تلقائياً:</span>
          </div>
          {Math.abs(summary.bookDrift) >= 1 && (
            <div>
              • فرق بين الرصيد المخزّن في البطاقة (
              <strong className="font-mono-num" dir="ltr">
                {formatMoney(summary.storedBookBalance, currency)}
              </strong>
              ) ورصيد قيود دفتر الأستاذ الفعلي (
              <strong className="font-mono-num" dir="ltr">
                {formatMoney(summary.totalBookBalance, currency)}
              </strong>
              ) بمقدار{' '}
              <strong className="font-mono-num text-red-700" dir="ltr">
                {formatMoney(summary.bookDrift, currency)}
              </strong>
              . تم اعتماد رصيد دفتر الأستاذ الصحيح للمطابقة أعلاه.
            </div>
          )}
          {summary.mispostedCreditCount > 0 && (
            <div>
              • يوجد <strong>{summary.mispostedCreditCount}</strong> قيد فاتورة/مرتجع آجل مرحلة سابقاً على الصندوق بالخطأ (تم إيقاف هذا السلوك للفواتير والمرتجعات الجديدة).
            </div>
          )}
          {summary.reversedIgnoredCount > 0 && (
            <div>
              • تم استبعاد <strong>{summary.reversedIgnoredCount}</strong> قيد معكوس/ملغي بتاريخ اليوم من حركة الصندوق حتى لا يضخّم الفرق.
            </div>
          )}
        </div>
      )}

      {/* Daily Movements Breakdown */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <Scale className="w-4 h-4 text-sky-700" />
            <span>
              حركات {summary.accountName} بتاريخ {selectedDate}
            </span>
          </h3>
          <div className="text-[11px] text-slate-600">
            مبيعات نقدية اليوم:{' '}
            <strong className="font-mono-num" dir="ltr">
              {formatMoney(summary.dayCashSales, currency)}
            </strong>{' '}
            · صيانة اليوم:{' '}
            <strong className="font-mono-num" dir="ltr">
              {formatMoney(summary.dayRepairCash, currency)}
            </strong>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-4 text-right font-medium">رقم السند / القيد</th>
                <th className="py-2.5 px-3 text-right font-medium">البيان</th>
                <th className="py-2.5 px-3 text-left font-medium">مقبوض (وارد)</th>
                <th className="py-2.5 px-4 text-left font-medium">مدفوع (صادر)</th>
                {onOpenVoucher && (
                  <th className="py-2.5 px-3 text-center font-medium no-print">فتح السند</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.dayMoves.length === 0 ? (
                <tr>
                  <td colSpan={onOpenVoucher ? 5 : 4} className="py-8 text-center text-slate-500">
                    لا توجد حركات نقدية مسجلة على {summary.accountName} في هذا التاريخ.
                  </td>
                </tr>
              ) : (
                summary.dayMoves.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 font-mono-num font-semibold text-sky-700">
                      {onOpenVoucher ? (
                        <button
                          type="button"
                          onClick={() => onOpenVoucher(m.voucher)}
                          className="hover:underline inline-flex items-center gap-1 text-sky-700"
                        >
                          <span>{m.voucherNo}</span>
                          <ExternalLink className="w-3 h-3 no-print" />
                        </button>
                      ) : (
                        m.voucherNo
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-900">{m.description}</td>
                    <td className="py-2.5 px-3 text-left font-mono-num text-emerald-700" dir="ltr">
                      {m.inAmount > 0 ? formatMoney(m.inAmount, currency) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-left font-mono-num text-red-700" dir="ltr">
                      {m.outAmount > 0 ? formatMoney(m.outAmount, currency) : '—'}
                    </td>
                    {onOpenVoucher && (
                      <td className="py-2.5 px-3 text-center no-print">
                        <button
                          type="button"
                          onClick={() => onOpenVoucher(m.voucher)}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Receipt className="w-3 h-3" />
                          <span>فتح السند</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold">
                <td colSpan={2} className="py-2.5 px-4 text-slate-900">
                  إجمالي حركة اليوم (صافي التغير: {formatMoney(summary.dayNet, currency)})
                </td>
                <td className="py-2.5 px-3 text-left font-mono-num text-emerald-800" dir="ltr">
                  {formatMoney(summary.dayIn, currency)}
                </td>
                <td className="py-2.5 px-4 text-left font-mono-num text-red-800" dir="ltr">
                  {formatMoney(summary.dayOut, currency)}
                </td>
                {onOpenVoucher && <td className="no-print" />}
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="p-4 border-t border-slate-200 space-y-3 text-xs">
          <div className="no-print">
            <label className="block font-medium text-slate-700 mb-1">
              ملاحظات محضر إقفال الصندوق (تظهر عند الطباعة)
            </label>
            <input
              type="text"
              value={reconcileNotes}
              onChange={(e) => setReconcileNotes(e.target.value)}
              placeholder="مثال: تم تسليم العهدة للإدارة ومطابقة فئات العملة..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          {reconcileNotes && (
            <div className="hidden print:block text-slate-800">
              <strong>ملاحظات الإقفال:</strong> {reconcileNotes}
            </div>
          )}
          <div className="grid grid-cols-3 gap-4 pt-3 text-center text-[11px] text-slate-700">
            <div>
              <div className="font-bold">أمين الصندوق / الكاشير</div>
              <div className="mt-1">{cashierName || '____________________'}</div>
            </div>
            <div>
              <div className="font-bold">المحاسب المراجع</div>
              <div className="mt-1">____________________</div>
            </div>
            <div>
              <div className="font-bold">اعتماد الإدارة</div>
              <div className="mt-1">____________________</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
