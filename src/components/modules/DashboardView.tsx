import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  BarChart3,
  BellRing,
  BookOpen,
  Clock,
  FileText,
  Package,
  Plus,
  ShoppingCart,
  Smartphone,
  Users,
  Wrench,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Account,
  ALL_CASHBOXES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  convertToBase,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  ImeiRecord,
  InstallmentContract,
  INVOICE_TYPE_LABELS,
  Invoice,
  NavSection,
  Party,
  Product,
  REPAIR_STATUS_LABELS,
  RepairCard,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../../types/amh';
import { isPhoneReadOnlyMode } from '../../lib/appMode';
import {
  computeAllAccountsBalancesMap,
  computeCashboxBalancesExact,
  computeEstimatedBaseEquivalent,
  computeReceivablesAndPayablesByCurrency,
  isInvoiceActive,
  isRecordActive,
  isRepairActive,
  isVoucherActive,
  SUPPORTED_CURRENCIES,
} from '../../utils/balanceEngine';
import { OperationTimeBadge } from '../OperationTimeBadge';

interface Props {
  accounts: Account[];
  parties?: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
  seeding: boolean;
  onSeedDemo: () => Promise<void>;
  onSeedAccountsOnly: () => Promise<void>;
  onNavigate: (section: NavSection) => void;
  onQuickAction?: (
    action:
      | 'shortcuts_help'
      | 'new_sale'
      | 'new_purchase'
      | 'new_sale_return'
      | 'new_purchase_return'
      | 'new_repair'
      | 'open_collections'
      | 'open_statement'
      | 'new_receipt'
      | 'new_payment'
      | 'new_party'
      | 'open_inventory'
      | 'open_smart_accountant'
  ) => void;
  onQuickReorder: (product: Product) => void;
  onPreviewInvoice: (invoice: Invoice) => void;
  canViewCostAndProfit?: boolean;
  canAccessReports?: boolean;
}

export function DashboardView({
  accounts,
  parties = [],
  products,
  imeis,
  invoices,
  repairs,
  installments,
  vouchers,
  settings,
  seeding,
  onSeedDemo,
  onSeedAccountsOnly,
  onNavigate,
  onQuickAction,
  onQuickReorder,
  onPreviewInvoice,
  canViewCostAndProfit = true,
  canAccessReports = true,
}: Props) {
  const currency = settings.baseCurrency;
  const today = todayISO();
  const phoneReadOnly = isPhoneReadOnlyMode();

  const activeInvoicesList = useMemo(() => invoices.filter(isInvoiceActive), [invoices]);
  const activeVouchersList = useMemo(() => vouchers.filter(isVoucherActive), [vouchers]);
  const activeProductsList = useMemo(() => products.filter(isRecordActive), [products]);
  const activeRepairsList = useMemo(() => repairs.filter(isRepairActive), [repairs]);

  const metrics = useMemo(() => {
    const activeAccounts = accounts.filter(isRecordActive);
    const activeParties = parties.filter(isRecordActive);
    const activeInvoices = activeInvoicesList;
    const activeVouchers = activeVouchersList;
    const activeRepairsAll = activeRepairsList;
    const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
    const ratesMap = getEffectiveRates(settings);

    const allAccCurMap = computeAllAccountsBalancesMap(activeAccounts, activeVouchers, activeInvoices, settings);
    const accMap = new Map(activeAccounts.map((a) => [a.code, a.balance]));

    const rawCashboxes = computeCashboxBalancesExact(activeAccounts, activeVouchers, activeInvoices, settings);
    const cashboxBalances = rawCashboxes.map((cb) => ({
      ...cb,
      balance: cb.estimatedBaseEquivalent,
    }));
    const mainCash = cashboxBalances.find((c) => c.key === 'main')?.balance ?? 0;
    const bankCash = cashboxBalances.find((c) => c.key === 'bank')?.balance ?? 0;
    const totalLiquidity = cashboxBalances.reduce((sum, item) => sum + (Number(item.balance) || 0), 0);
    const recPay = computeReceivablesAndPayablesByCurrency(activeParties, activeInvoices, activeVouchers, settings);

    const getAccEstimatedBase = (code: string): number => {
      const m = allAccCurMap.get(code);
      if (!m) return accMap.get(code) ?? 0;
      return computeEstimatedBaseEquivalent(
        {
          YER: m.YER?.closingBalance || 0,
          SAR: m.SAR?.closingBalance || 0,
          USD: m.USD?.closingBalance || 0,
        },
        settings
      );
    };

    const salesRev =
      getAccEstimatedBase('4101') ||
      activeInvoices
        .filter((i) => i.invoiceType === 'sale')
        .reduce((s, i) => {
          const t = Number(i.total) || 0;
          return s + (i.currency === baseCur ? t : convertToBase(t, Number(i.exchangeRateAtTime || i.exchangeRate || ratesMap[i.currency]) || 1));
        }, 0);
    const maintRev =
      getAccEstimatedBase('4102') ||
      activeRepairsAll.reduce((s, r) => s + (Number(r.advancePaid) || 0), 0);
    const activeProducts = products.filter(isRecordActive);
    const activeInstallments = installments.filter(isRecordActive);
    const activeImeis = imeis.filter(isRecordActive);
    const inventoryVal = activeProducts.reduce((s, p) => s + (Number(p.stockQty) || 0) * (Number(p.costPrice) || 0), 0);
    const activeInstallmentsRem = activeInstallments
      .filter((c) => c.status !== 'completed')
      .reduce((s, c) => s + (Number(c.remainingTotal) || 0), 0);
    const activeRepairs = activeRepairsAll.filter(
      (r) => r.status !== 'delivered' && r.status !== 'unrepairable'
    );
    const delayedRepairs = activeRepairs.filter(
      (r) => r.expectedDeliveryDate && r.expectedDeliveryDate < today
    );
    const lowStockProducts = activeProducts.filter((p) => (Number(p.stockQty) || 0) <= (Number(p.minStock) || 0));
    const availableImeis = activeImeis.filter((i) => i.status === 'in_stock').length;

    return {
      mainCash,
      bankCash,
      cashboxBalances,
      totalLiquidity,
      recPay,
      salesRev,
      maintRev,
      inventoryVal,
      activeInstallmentsRem,
      activeRepairsCount: activeRepairs.length,
      delayedRepairs,
      lowStockProducts,
      availableImeis,
      chartBalances: {
        salesRev: Math.max(0, getAccEstimatedBase('4101')),
        maintRev: Math.max(0, getAccEstimatedBase('4102')),
        installmentsRec: Math.max(0, getAccEstimatedBase('1202')),
        sparePartsInv: Math.max(0, getAccEstimatedBase('1302')),
      },
    };
  }, [accounts, parties, activeVouchersList, settings, activeProductsList, imeis, activeInvoicesList, activeRepairsList, installments, today]);

  const chartData = useMemo(() => {
    const walletsTotal = metrics.cashboxBalances
      .filter((c) => c.key !== 'main')
      .reduce((sum, c) => sum + Math.max(0, Number(c.balance) || 0), 0);
    return [
      { name: 'مبيعات الأجهزة', value: Math.round(metrics.chartBalances.salesRev) },
      { name: 'إيرادات الصيانة', value: Math.round(metrics.chartBalances.maintRev) },
      { name: 'الصندوق', value: Math.round(Math.max(0, Number(metrics.mainCash) || 0)) },
      { name: 'المحافظ والصرافة', value: Math.round(walletsTotal) },
      { name: 'ذمم التقسيط', value: Math.round(metrics.chartBalances.installmentsRec) },
      { name: 'مخزون قطع الغيار', value: Math.round(metrics.chartBalances.sparePartsInv) },
    ];
  }, [metrics.mainCash, metrics.cashboxBalances, metrics.chartBalances]);

  const isEmptyWorkspace =
    !phoneReadOnly &&
    accounts.filter(isRecordActive).length === 0 &&
    activeProductsList.length === 0 &&
    activeInvoicesList.length === 0;

  return (
    <div className="space-y-5">
      {/* First-Time Workspace Setup Banner */}
      {isEmptyWorkspace && (
        <div className="amh-card border border-[#D9B23B]/45 rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-[#F0CF65]">
              مرحباً بك في AMH للمحاسبة — تهيئة قاعدة البيانات المحاسبية
            </h2>
            <p className="text-sm text-slate-500 max-w-2xl">
              يمكنك البدء ببيانات تجريبية متكاملة (شجرة الحسابات القياسية، هواتف ذكية، أرقام IMEI،
              بطاقات صيانة، وعقود تقسيط) أو تهيئة دليل الحسابات القياسي فقط للبدء من الصفر.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="btn-gold px-4 py-2 text-xs rounded-xl transition-all disabled:opacity-60 whitespace-nowrap shadow-xs"
            >
              {seeding ? 'جارٍ التهيئة...' : 'توليد بيانات تجريبية متكاملة'}
            </button>
            <button
              type="button"
              onClick={onSeedAccountsOnly}
              disabled={seeding}
              className="px-4 py-2 text-xs font-semibold amh-header-btn border rounded-xl transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              تهيئة شجرة الحسابات فقط
            </button>
          </div>
        </div>
      )}

      {/* Executive Welcome Bar */}
      <div className="amh-card border border-[#D9B23B]/35 rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F0CF65] tracking-tight truncate">
            {settings.companyName || 'AMH للمحاسبة'}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              العملة الأساسية:{' '}
              <span className="font-mono-num text-slate-900 font-semibold">{currency}</span>
            </span>
            <span>·</span>
            <span>
              <span className="font-mono-num text-[#D4AF37] font-semibold">{activeVouchersList.length}</span>{' '}
              قيد مرحّل
            </span>
            <span>·</span>
            <span>
              <span className="font-mono-num text-slate-900 font-semibold">{activeInvoicesList.length}</span>{' '}
              فاتورة مسجلة
            </span>
          </p>
        </div>
        {!phoneReadOnly && (
          <button
            type="button"
            onClick={() => (onQuickAction ? onQuickAction('new_sale') : onNavigate('invoices'))}
            className="px-5 py-2.5 text-sm btn-gold rounded-xl flex items-center gap-2 whitespace-nowrap shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>فاتورة مبيعات جديدة</span>
          </button>
        )}
      </div>

      {/* Quick 1-Tap Main Modules Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => (onQuickAction ? onQuickAction('new_sale') : onNavigate('invoices'))}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/15 text-[#D9B23B] border border-[#D9B23B]/30 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              فاتورة مبيعات
            </div>
            <div className="text-[11px] text-slate-400 truncate">بيع سريع وبحث مباشر</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => (onQuickAction ? onQuickAction('new_purchase') : onNavigate('invoices'))}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/10 text-[#D9B23B] border border-[#D9B23B]/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
            <ShoppingCart className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              فاتورة مشتريات
            </div>
            <div className="text-[11px] text-slate-400 truncate">توريد بضاعة للمخزون</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => (onQuickAction ? onQuickAction('new_repair') : onNavigate('maintenance'))}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/10 text-[#D9B23B] border border-[#D9B23B]/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
            <Wrench className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              ورشة الصيانة
            </div>
            <div className="text-[11px] text-slate-400 truncate">استلام وطباعة لاصق</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('collections')}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-emerald-500/12 text-emerald-500 border border-emerald-500/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] group-hover:border-[#D9B23B] flex items-center justify-center shrink-0 transition-colors">
            <BellRing className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              تحصيل الديون
            </div>
            <div className="text-[11px] text-slate-400 truncate">AutoText وتذكير آلي</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('parties')}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/10 text-[#D9B23B] border border-[#D9B23B]/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              العملاء والموردون
            </div>
            <div className="text-[11px] text-slate-400 truncate">الأرصدة وكشوف الحساب</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/10 text-[#D9B23B] border border-[#D9B23B]/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
            <Package className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              المخزون والأصناف
            </div>
            <div className="text-[11px] text-slate-400 truncate">{products.length} صنف مسجل</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => (onQuickAction ? onQuickAction('new_receipt') : onNavigate('accounting'))}
          className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
        >
          <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/10 text-[#D9B23B] border border-[#D9B23B]/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
              السندات والحسابات
            </div>
            <div className="text-[11px] text-slate-400 truncate">سند قبض وصرف وقيود</div>
          </div>
        </button>

        {canAccessReports && (
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="amh-card amh-interactive-card border hover:border-[#D9B23B]/75 rounded-xl p-3.5 sm:p-4 text-right flex items-center gap-3 group"
          >
            <div className="w-10.5 h-10.5 rounded-xl bg-[#D9B23B]/10 text-[#D9B23B] border border-[#D9B23B]/25 group-hover:bg-[#D9B23B] group-hover:text-[#111214] flex items-center justify-center shrink-0 transition-colors">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-slate-900 group-hover:text-[#B88E1A] truncate">
                التقارير المالية
              </div>
              <div className="text-[11px] text-slate-400 truncate">الأرباح والميزانية</div>
            </div>
          </button>
        )}
      </div>

      {/* Primary KPI Grid (4 Equal Columns) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="amh-card border border-t-2 border-t-[#D9B23B] rounded-xl p-4 sm:p-5 space-y-2.5">
          <div className="text-xs text-slate-400 font-semibold">إجمالي السيولة (المعادل التقديري)</div>
          <div className="font-mono-num text-2xl font-bold text-[#F0CF65]" dir="ltr">
            {formatMoney(metrics.totalLiquidity, currency)}
          </div>
          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-2 border-t border-slate-200">
            <span>
              الصندوق:{' '}
              <strong className="font-mono-num text-slate-900" dir="ltr">
                {formatMoney(metrics.mainCash, currency)}
              </strong>
            </span>
            <span>·</span>
            <span>
              الذيب للصرافة:{' '}
              <strong className="font-mono-num text-slate-900" dir="ltr">
                {formatMoney(metrics.bankCash, currency)}
              </strong>
            </span>
          </div>
        </div>

        <div className="amh-card border border-t-2 border-t-emerald-500 rounded-xl p-4 sm:p-5 space-y-2.5">
          <div className="text-xs text-slate-400 font-semibold">إيرادات المبيعات وورشة الصيانة</div>
          <div className="font-mono-num text-2xl font-bold text-emerald-500" dir="ltr">
            {formatMoney(metrics.salesRev + metrics.maintRev, currency)}
          </div>
          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-2 border-t border-slate-200">
            <span>
              مبيعات:{' '}
              <strong className="font-mono-num text-slate-900" dir="ltr">
                {formatMoney(metrics.salesRev, currency)}
              </strong>
            </span>
            <span>·</span>
            <span>
              صيانة:{' '}
              <strong className="font-mono-num text-slate-900" dir="ltr">
                {formatMoney(metrics.maintRev, currency)}
              </strong>
            </span>
          </div>
        </div>

        <div className="amh-card border border-t-2 border-t-[#D9B23B]/70 rounded-xl p-4 sm:p-5 space-y-2.5">
          <div className="text-xs text-slate-400 font-semibold">
            {canViewCostAndProfit ? 'قيمة المخزون الحالية وأجهزة IMEI' : 'حالة المخزون وأجهزة IMEI'}
          </div>
          <div className="font-mono-num text-2xl font-bold text-slate-900" dir="ltr">
            {canViewCostAndProfit ? formatMoney(metrics.inventoryVal, currency) : `${activeProductsList.length} صنف`}
          </div>
          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-2 border-t border-slate-200">
            <span>{activeProductsList.length} صنف مسجل</span>
            <span>·</span>
            <span>{metrics.availableImeis} IMEI جاهز للبيع</span>
          </div>
        </div>

        <div className="amh-card border border-t-2 border-t-amber-400 rounded-xl p-4 sm:p-5 space-y-2.5">
          <div className="text-xs text-slate-400 font-semibold">أجهزة قيد الصيانة وذمم التقسيط</div>
          <div className="font-mono-num text-2xl font-bold text-[#F0CF65]">
            {metrics.activeRepairsCount}{' '}
            <span className="text-sm font-sans font-normal text-slate-400">جهاز بالورشة</span>
          </div>
          <div className="text-xs text-slate-400 flex items-center gap-2 pt-2 border-t border-slate-200">
            <span>
              ذمم التقسيط:{' '}
              <strong className="font-mono-num text-slate-900" dir="ltr">
                {formatMoney(metrics.activeInstallmentsRem, currency)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Unified Per-Currency Receivables (لنا) & Payables (علينا) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('collections')}
          className="amh-card amh-interactive-card border border-r-2 border-r-emerald-500 rounded-xl p-4 text-right space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-emerald-500">لنا — ذمم العملاء (عملات مفصولة بدون خلط)</span>
            <span className="text-[10px] font-mono-num text-slate-400">{metrics.recPay.debtorCount} حساب</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {SUPPORTED_CURRENCIES.map((cur) => (
              <div key={cur} className="amh-card-sub border rounded-lg px-2.5 py-1.5">
                <div className="text-[10px] text-slate-400 font-semibold">{cur}</div>
                <div className="font-mono-num text-xs font-bold text-emerald-500 truncate" dir="ltr">
                  {formatMoney(metrics.recPay.receivables[cur], cur)}
                </div>
              </div>
            ))}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('parties')}
          className="amh-card amh-interactive-card border border-r-2 border-r-rose-500 rounded-xl p-4 text-right space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-rose-500">علينا — ذمم الموردين والدائنين (بدون خلط)</span>
            <span className="text-[10px] font-mono-num text-slate-400">{metrics.recPay.creditorCount} حساب</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {SUPPORTED_CURRENCIES.map((cur) => (
              <div key={cur} className="amh-card-sub border rounded-lg px-2.5 py-1.5">
                <div className="text-[10px] text-slate-400 font-semibold">{cur}</div>
                <div className="font-mono-num text-xs font-bold text-rose-500 truncate" dir="ltr">
                  {formatMoney(metrics.recPay.payables[cur], cur)}
                </div>
              </div>
            ))}
          </div>
        </button>
      </div>

      {/* Cashboxes & Wallets Quick Strip */}
      <div className="amh-card border rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold text-[#F0CF65]">
              أرصدة الصناديق والمحافظ والصرافة
            </h2>
            <p className="text-[11px] text-slate-400">
              الصندوق الرئيسي · المحافظ الإلكترونية · شركات الصرافة (الذيب وأبو عمر والكريمي)
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('accounting')}
            className="text-xs font-semibold text-[#F0CF65] hover:underline flex items-center gap-1 whitespace-nowrap"
          >
            <span>إدارة الصناديق والأرصدة الافتتاحية</span>
            <ArrowUpLeft className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 gap-2">
          {metrics.cashboxBalances.map((cb) => {
            const activeSummaries = cb.summaries.filter(
              (s) => Math.abs(s.closingBalance) > 0.009
            );
            const shownSummaries =
              activeSummaries.length > 0 ? activeSummaries : [cb.summaries[0]];
            return (
              <button
                key={cb.key}
                type="button"
                onClick={() => onNavigate('accounting')}
                className={`amh-interactive-card rounded-xl p-2.5 text-right border ${
                  cb.key === 'main'
                    ? 'bg-[#D9B23B]/14 border-[#D9B23B]/55 hover:border-[#D9B23B]'
                    : 'amh-card-sub border hover:border-[#D9B23B]/60'
                }`}
              >
                <div className="text-[11px] font-bold text-slate-900 truncate">{cb.label}</div>
                <div className="text-[10px] font-mono-num text-slate-400">{cb.code}</div>
                <div className="mt-1 space-y-0.5">
                  {shownSummaries.map((s) => (
                    <div
                      key={s.currency}
                      className={`font-mono-num text-[11px] font-bold truncate ${
                        s.closingBalance > 0.009
                          ? 'text-[#F0CF65]'
                          : s.closingBalance < -0.009
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }`}
                      dir="ltr"
                    >
                      {formatMoney(s.closingBalance, s.currency)}
                    </div>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Analytics + Actionable Alerts Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Financial Snapshot Bar Chart */}
        <div className="lg:col-span-7 amh-card border rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                توزيع الأرصدة المالية والإيرادات
              </h2>
              <p className="text-xs text-slate-500">
                قراءة لحظية من شجرة الحسابات والصناديق والمحافظ
              </p>
            </div>
            {canAccessReports && (
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="text-xs font-semibold amh-gold-ink hover:underline flex items-center gap-1 whitespace-nowrap"
              >
                <span>التقارير المالية</span>
                <ArrowUpLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="h-64 w-full mt-auto" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <defs>
                  <linearGradient id="amhGoldBar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F4D87B" stopOpacity={0.96} />
                    <stop offset="100%" stopColor="#C69B24" stopOpacity={0.88} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.22)" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#9BA2B0' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#9BA2B0' }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(217, 178, 59, 0.08)' }}
                  formatter={(v) => formatMoney(Number(v ?? 0), currency)}
                  contentStyle={{
                    backgroundColor: '#181A1E',
                    borderRadius: '10px',
                    border: '1px solid rgba(217, 178, 59, 0.6)',
                    color: '#F8F9FA',
                    fontSize: '12px',
                    boxShadow: '0 10px 25px rgba(0,0,0,0.35)',
                  }}
                  itemStyle={{ color: '#F4D87B' }}
                />
                <Bar dataKey="value" fill="url(#amhGoldBar)" radius={[6, 6, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Low Stock & Delayed Repairs Operational Alerts */}
        <div className="lg:col-span-5 amh-card border rounded-xl p-5 flex flex-col gap-5">
          {/* Low Stock Alerts */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900">
                  تنبيهات الحد الأدنى للمخزون ({metrics.lowStockProducts.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-xs font-semibold amh-gold-ink hover:underline whitespace-nowrap"
              >
                عرض الكل
              </button>
            </div>
            {metrics.lowStockProducts.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                جميع الأصناف فوق الحد الأدنى المطلوب للمخزون.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {metrics.lowStockProducts.slice(0, 4).map((prod) => (
                  <div
                    key={prod.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{prod.name}</div>
                      <div className="text-slate-500 mt-0.5">
                        المتوفر:{' '}
                        <strong className="font-mono-num text-red-700">{prod.stockQty}</strong> · الحد
                        الأدنى: <span className="font-mono-num">{prod.minStock}</span>
                        {prod.supplierName ? ` · ${prod.supplierName}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onQuickReorder(prod)}
                      className="px-2.5 py-1 text-xs font-semibold amh-header-btn border rounded-lg hover:border-[#D9B23B] transition-colors whitespace-nowrap shrink-0"
                    >
                      طلب شراء
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Delayed Maintenance Alerts */}
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-red-500 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900">
                  أجهزة متأخرة في ورشة الصيانة ({metrics.delayedRepairs.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('maintenance')}
                className="text-xs font-semibold amh-gold-ink hover:underline whitespace-nowrap"
              >
                متابعة الورشة
              </button>
            </div>
            {metrics.delayedRepairs.length === 0 ? (
              <p className="text-xs text-slate-500 py-1">
                لا توجد أجهزة متأخرة عن موعد التسليم المتوقع.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {metrics.delayedRepairs.slice(0, 3).map((rep) => (
                  <div key={rep.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        {rep.deviceModel} — {rep.customerName}
                      </div>
                      <div className="text-slate-500">
                        <span className="font-mono-num">{rep.ticketNo}</span> · موعد التسليم:{' '}
                        <span className="font-mono-num text-red-700">{rep.expectedDeliveryDate}</span>
                      </div>
                    </div>
                    <span className="text-amber-700 font-medium whitespace-nowrap shrink-0">
                      {REPAIR_STATUS_LABELS[rep.status]}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Tables: Recent Invoices + Active Repairs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="amh-card border rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#D9B23B]" />
              <h3 className="font-display text-sm font-bold text-slate-900">أحدث الفواتير الصادرة</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('invoices')}
              className="text-xs font-semibold amh-gold-ink hover:underline whitespace-nowrap"
            >
              سجل الفواتير
            </button>
          </div>
          {activeInvoicesList.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              لم تصدر فواتير بعد. ابدأ بإصدار أول فاتورة بيع أو شراء.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500 bg-slate-50/70">
                    <th className="py-2.5 px-4 text-right font-medium">الرقم</th>
                    <th className="py-2.5 px-3 text-right font-medium">الطرف</th>
                    <th className="py-2.5 px-3 text-right font-medium">النوع</th>
                    <th className="py-2.5 px-4 text-left font-medium">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeInvoicesList.slice(0, 5).map((inv) => (
                    <tr
                      key={inv.id}
                      onClick={() => onPreviewInvoice(inv)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono-num font-medium amh-gold-ink">{inv.invoiceNo}</div>
                        <div className="text-[10px] font-semibold text-slate-500">
                          {inv.recordedBy || 'المدير'}
                        </div>
                        <OperationTimeBadge
                          createdAt={inv.createdAt}
                          updatedAt={inv.updatedAt}
                          referenceDate={inv.date}
                          stacked
                          className="mt-1"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 font-medium">{inv.partyName}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {INVOICE_TYPE_LABELS[inv.invoiceType]}
                      </td>
                      <td className="py-2.5 px-4 text-left font-mono-num font-semibold text-slate-900" dir="ltr">
                        {formatMoney(inv.total, inv.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="amh-card border rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#D9B23B]" />
              <h3 className="font-display text-sm font-bold text-slate-900">أحدث بطاقات الصيانة</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('maintenance')}
              className="text-xs font-semibold amh-gold-ink hover:underline whitespace-nowrap"
            >
              ورشة الصيانة
            </button>
          </div>
          {activeRepairsList.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              لا توجد بطاقات صيانة مسجلة حالياً.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500 bg-slate-50/70">
                    <th className="py-2.5 px-4 text-right font-medium">البطاقة</th>
                    <th className="py-2.5 px-3 text-right font-medium">الجهاز / العميل</th>
                    <th className="py-2.5 px-3 text-right font-medium">الحالة</th>
                    <th className="py-2.5 px-4 text-left font-medium">التكلفة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeRepairsList.slice(0, 5).map((rep) => (
                    <tr
                      key={rep.id}
                      onClick={() => onNavigate('maintenance')}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono-num font-medium text-slate-900">{rep.ticketNo}</div>
                        <div className="text-[10px] font-semibold text-slate-500">
                          {rep.recordedBy || 'المدير'}
                        </div>
                        <OperationTimeBadge
                          createdAt={rep.createdAt}
                          updatedAt={rep.updatedAt}
                          stacked
                          className="mt-1"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{rep.deviceModel}</div>
                        <div className="text-[11px] text-slate-500">{rep.customerName}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-medium ${
                            rep.status === 'ready' || rep.status === 'delivered'
                              ? 'text-emerald-700'
                              : rep.status === 'unrepairable'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {REPAIR_STATUS_LABELS[rep.status]}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-left font-mono-num font-semibold text-slate-900" dir="ltr">
                        {formatMoney(rep.totalCost, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
