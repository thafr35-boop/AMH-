import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Cloud,
  Edit3,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Trash2,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { printVoucherThermalBixolon } from '../lib/bixolonThermalPrinter';
import { openInstalledWhatsAppApp } from '../lib/whatsapp';
import {
  Account,
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  CURRENCY_NAMES,
  CurrencyCode,
  DailyAutoExpenseRule,
  DailyAutoExpenseRuleType,
  EXPENSE_CATEGORIES,
  formatMoney,
  makeId,
  normalizeDailyAutoExpenses,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  accounts: Account[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
  canDelete?: boolean;
  isSyncingNow?: boolean;
  onRecordQuickExpense: (input: {
    categoryId: string;
    amount: number;
    currency: CurrencyCode;
    cashbox: CashboxType;
    date?: string;
    employeeName?: string;
    beneficiaryPhone?: string;
    note?: string;
  }) => Promise<Voucher | null>;
  onEditVoucher?: (voucher: Voucher) => void;
  onDeleteVoucher?: (voucher: Voucher) => Promise<void>;
  onSaveDailyAutoExpenses?: (rules: DailyAutoExpenseRule[]) => Promise<DailyAutoExpenseRule[]>;
  onRunDailyAutoExpensesNow?: (options?: {
    ruleId?: string;
    date?: string;
    force?: boolean;
  }) => Promise<{ postedCount: number; vouchers: Voucher[] }>;
  onTriggerSyncNow?: () => Promise<void>;
}

const RULE_TYPE_LABELS: Record<DailyAutoExpenseRuleType, string> = {
  salary: 'راتب موظف (سحب يومي)',
  maintenance_cost: 'تكاليف الصيانة',
  other_expense: 'مصروف يومي آخر',
};

export function QuickExpensesPanel({
  accounts,
  vouchers,
  settings,
  canDelete = true,
  isSyncingNow = false,
  onRecordQuickExpense,
  onEditVoucher,
  onDeleteVoucher,
  onSaveDailyAutoExpenses,
  onRunDailyAutoExpensesNow,
  onTriggerSyncNow,
}: Props) {
  const baseCur = settings.baseCurrency || 'YER';
  const today = todayISO();

  // Quick manual expense form state
  const [categoryId, setCategoryId] = useState<string>(EXPENSE_CATEGORIES[0].id);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(baseCur);
  const [cashbox, setCashbox] = useState<CashboxType>('main');
  const [date, setDate] = useState(today);
  const [employeeName, setEmployeeName] = useState('');
  const [beneficiaryPhone, setBeneficiaryPhone] = useState('');
  const [note, setNote] = useState('');
  const [sendWaOnSave, setSendWaOnSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitLockRef = useRef(false);
  const [lastVoucher, setLastVoucher] = useState<Voucher | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Voucher | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Daily Auto-Expenses Management State
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const [runningAutoId, setRunningAutoId] = useState<string | null>(null);
  const [savingRules, setSavingRules] = useState(false);
  const [deleteRuleTarget, setDeleteRuleTarget] = useState<DailyAutoExpenseRule | null>(null);

  // Rule Editor Modal State
  const [editingRuleModalOpen, setEditingRuleModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleType, setRuleType] = useState<DailyAutoExpenseRuleType>('salary');
  const [ruleCategoryId, setRuleCategoryId] = useState('salary');
  const [ruleEmployeeName, setRuleEmployeeName] = useState('');
  const [ruleMonthlySalary, setRuleMonthlySalary] = useState('');
  const [ruleDailyAmount, setRuleDailyAmount] = useState('');
  const [ruleCurrency, setRuleCurrency] = useState<CurrencyCode>(baseCur);
  const [ruleCashbox, setRuleCashbox] = useState<CashboxType>('main');
  const [ruleEnabled, setRuleEnabled] = useState(true);
  const [ruleNotes, setRuleNotes] = useState('');

  const dailyAutoRules = useMemo(
    () => normalizeDailyAutoExpenses(settings.dailyAutoExpenses, true),
    [settings.dailyAutoExpenses]
  );

  const combinedExpenseCategories = useMemo(() => {
    const builtInCodes = new Set(EXPENSE_CATEGORIES.map((c) => c.accountCode));
    const customAccounts = accounts
      .filter(
        (a) =>
          a.type === 'expense' &&
          !a.isGroup &&
          a.code !== '5101' &&
          a.code !== '5102' &&
          !builtInCodes.has(a.code)
      )
      .map((a) => ({
        id: `acc:${a.code}`,
        label: a.name,
        accountCode: a.code,
        accountName: a.name,
        isPayroll: false,
      }));
    return [...EXPENSE_CATEGORIES, ...customAccounts];
  }, [accounts]);

  const selectedCat = useMemo(
    () =>
      combinedExpenseCategories.find((c) => c.id === categoryId) ||
      combinedExpenseCategories[0],
    [categoryId, combinedExpenseCategories]
  );

  const staffNames = useMemo(() => {
    const names = new Set<string>();
    for (const r of dailyAutoRules) {
      if (r.employeeName) names.add(r.employeeName);
    }
    for (const s of settings.staffAccounts || []) {
      if (s.name) names.add(s.name);
    }
    for (const t of settings.technicians || []) {
      if (t) names.add(t);
    }
    return Array.from(names);
  }, [dailyAutoRules, settings.staffAccounts, settings.technicians]);

  const cashboxBalances = useMemo(() => {
    const map = new Map(accounts.map((a) => [a.code, a.balance]));
    return ALL_CASHBOXES.reduce(
      (acc, cb) => {
        acc[cb] = map.get(CASHBOX_ACCOUNT_CODES[cb]) ?? 0;
        return acc;
      },
      {} as Record<CashboxType, number>
    );
  }, [accounts]);

  const expenseVouchers = useMemo(() => {
    return vouchers.filter(
      (v) =>
        v &&
        (v as { isDeleted?: boolean }).isDeleted !== true &&
        v.status !== 'reversed' &&
        (v.sourceRef?.startsWith('EXP:') ||
          v.sourceRef?.startsWith('AUTO:') ||
          (v.voucherType === 'payment' &&
            (v.lines || []).some((l) => l.accountCode.startsWith('52'))))
    );
  }, [vouchers]);

  // Map today's already-posted auto voucher per rule ID
  const todayAutoVoucherByRuleId = useMemo(() => {
    const map = new Map<string, Voucher>();
    for (const r of dailyAutoRules) {
      const safeId = r.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28) || 'auto_rule';
      const ref = `AUTO:${safeId}:${today}`.slice(0, 64);
      const match = vouchers.find(
        (v) =>
          v &&
          (v as { isDeleted?: boolean }).isDeleted !== true &&
          v.status !== 'reversed' &&
          (v.sourceRef === ref || (v.date === today && v.sourceRef?.startsWith(`AUTO:${safeId}:`)))
      );
      if (match) map.set(r.id, match);
    }
    return map;
  }, [dailyAutoRules, vouchers, today]);

  const totalActiveDailyAuto = useMemo(() => {
    return dailyAutoRules
      .filter((r) => r.enabled && r.dailyAmount > 0)
      .reduce((sum, r) => sum + r.dailyAmount, 0);
  }, [dailyAutoRules]);

  const stats = useMemo(() => {
    const monthPrefix = today.slice(0, 7);
    let todayTotal = 0;
    let monthTotal = 0;
    let payrollMonth = 0;
    let maintenanceCostMonth = 0;
    for (const v of expenseVouchers) {
      const baseVal =
        (v.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0) || v.totalAmount;
      if (v.date === today) todayTotal += baseVal;
      if (v.date?.startsWith(monthPrefix)) {
        monthTotal += baseVal;
        if (
          v.sourceRef === 'EXP:salary' ||
          v.sourceRef === 'EXP:advance' ||
          (v.lines || []).some((l) => l.accountCode === '5201' || l.accountCode === '5205')
        ) {
          payrollMonth += baseVal;
        }
        if (
          v.sourceRef === 'EXP:maintenance_costs' ||
          v.sourceRef?.startsWith('AUTO:mnt_') ||
          (v.lines || []).some((l) => l.accountCode === '5210')
        ) {
          maintenanceCostMonth += baseVal;
        }
      }
    }
    return { todayTotal, monthTotal, payrollMonth, maintenanceCostMonth };
  }, [expenseVouchers, today]);

  const sendExpenseWhatsApp = (v: Voucher) => {
    const phone =
      v.partyPhone ||
      beneficiaryPhone ||
      settings.managerReminderPhone ||
      settings.whatsappFallbackPhone ||
      '+967771418679';
    const text = [
      `*سند صرف #${v.voucherNo}* | ${v.date} | ${settings.companyName || 'AMH'}`,
      `المبلغ: *${formatMoney(v.totalAmount, v.currency)}* | ${CASHBOX_LABELS[v.cashbox] || v.cashbox}`,
      v.description,
    ]
      .filter(Boolean)
      .join('\n');
    openInstalledWhatsAppApp(phone, text, settings.whatsappCountryCode);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || submitLockRef.current) return;
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return;
    submitLockRef.current = true;
    setSaving(true);
    try {
      const created = await onRecordQuickExpense({
        categoryId,
        amount: num,
        currency,
        cashbox,
        date,
        employeeName: selectedCat.isPayroll ? employeeName : undefined,
        beneficiaryPhone: beneficiaryPhone.trim() || undefined,
        note: note.trim() || undefined,
      });
      if (created) {
        setLastVoucher(created);
        setAmount('');
        setNote('');
        if (sendWaOnSave) {
          sendExpenseWhatsApp(created);
        }
      }
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !onDeleteVoucher) return;
    setDeleting(true);
    try {
      await onDeleteVoucher(deleteTarget);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const openAddRuleModal = (presetType: DailyAutoExpenseRuleType = 'salary') => {
    setEditingRuleId(null);
    setRuleType(presetType);
    if (presetType === 'salary') {
      setRuleCategoryId('salary');
      setRuleTitle('');
      setRuleEmployeeName('');
      setRuleMonthlySalary('');
      setRuleDailyAmount('');
    } else if (presetType === 'maintenance_cost') {
      setRuleCategoryId('maintenance_costs');
      setRuleTitle('');
      setRuleEmployeeName('');
      setRuleMonthlySalary('');
      setRuleDailyAmount('');
    } else {
      setRuleCategoryId('misc');
      setRuleTitle('');
      setRuleEmployeeName('');
      setRuleMonthlySalary('');
      setRuleDailyAmount('');
    }
    setRuleCurrency(baseCur);
    setRuleCashbox('main');
    setRuleEnabled(true);
    setRuleNotes('');
    setEditingRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: DailyAutoExpenseRule) => {
    setEditingRuleId(rule.id);
    setRuleTitle(rule.title);
    setRuleType(rule.ruleType);
    setRuleCategoryId(rule.categoryId);
    setRuleEmployeeName(rule.employeeName || '');
    setRuleMonthlySalary(rule.monthlySalary ? String(rule.monthlySalary) : '');
    setRuleDailyAmount(String(rule.dailyAmount || ''));
    setRuleCurrency(rule.currency || baseCur);
    setRuleCashbox(rule.cashbox || 'main');
    setRuleEnabled(rule.enabled !== false);
    setRuleNotes(rule.notes || '');
    setEditingRuleModalOpen(true);
  };

  const handleRuleTypeChange = (nextType: DailyAutoExpenseRuleType) => {
    setRuleType(nextType);
    if (nextType === 'salary') {
      setRuleCategoryId('salary');
    } else if (nextType === 'maintenance_cost') {
      setRuleCategoryId('maintenance_costs');
    }
  };

  const handleSaveRuleModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveDailyAutoExpenses) return;
    const dailyVal = Number(ruleDailyAmount);
    if (!Number.isFinite(dailyVal) || dailyVal <= 0) return;

    const matchedCat =
      EXPENSE_CATEGORIES.find((c) => c.id === ruleCategoryId) ||
      (ruleType === 'salary'
        ? EXPENSE_CATEGORIES.find((c) => c.id === 'salary')
        : ruleType === 'maintenance_cost'
        ? EXPENSE_CATEGORIES.find((c) => c.id === 'maintenance_costs')
        : EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1]) ||
      EXPENSE_CATEGORIES[0];

    const cleanEmp = ruleEmployeeName.trim();
    const monthlyVal = Math.max(0, Number(ruleMonthlySalary) || 0);
    const computedTitle =
      ruleTitle.trim() ||
      (ruleType === 'salary' && cleanEmp
        ? `راتب الموظف ${cleanEmp} (سحب يومي)`
        : matchedCat.label);

    const existingRule = editingRuleId
      ? dailyAutoRules.find((r) => r.id === editingRuleId)
      : undefined;

    const nextRule: DailyAutoExpenseRule = {
      id: existingRule?.id || makeId(ruleType === 'salary' ? 'emp' : ruleType === 'maintenance_cost' ? 'mnt' : 'auto'),
      title: computedTitle,
      ruleType,
      categoryId: matchedCat.id,
      employeeName: ruleType === 'salary' ? cleanEmp : '',
      monthlySalary: ruleType === 'salary' ? Number(monthlyVal.toFixed(2)) : 0,
      dailyAmount: Number(dailyVal.toFixed(2)),
      currency: ruleCurrency,
      accountCode: matchedCat.accountCode,
      accountName: matchedCat.accountName,
      cashbox: ruleCashbox,
      enabled: ruleEnabled,
      lastPostedDate: existingRule?.lastPostedDate || '',
      notes: ruleNotes.trim(),
    };

    const nextRules = existingRule
      ? dailyAutoRules.map((r) => (r.id === existingRule.id ? nextRule : r))
      : [...dailyAutoRules, nextRule];

    setSavingRules(true);
    try {
      await onSaveDailyAutoExpenses(nextRules);
      setEditingRuleModalOpen(false);
      setAutoNotice(
        existingRule
          ? `تم تعديل قاعدة السحب اليومي «${nextRule.title}» ومزامنتها سحابياً ✓`
          : `تمت إضافة قاعدة السحب اليومي «${nextRule.title}» ومزامنتها سحابياً ✓`
      );
    } finally {
      setSavingRules(false);
    }
  };

  const handleToggleRuleEnabled = async (rule: DailyAutoExpenseRule) => {
    if (!onSaveDailyAutoExpenses) return;
    const nextRules = dailyAutoRules.map((r) =>
      r.id === rule.id ? { ...r, enabled: !r.enabled } : r
    );
    setSavingRules(true);
    try {
      await onSaveDailyAutoExpenses(nextRules);
      setAutoNotice(
        !rule.enabled
          ? `تم تفعيل السحب اليومي التلقائي لـ «${rule.title}» ومزامنته ✓`
          : `تم إيقاف السحب التلقائي مؤقتاً لـ «${rule.title}» ومزامنته ✓`
      );
    } finally {
      setSavingRules(false);
    }
  };

  const handleConfirmDeleteRule = async () => {
    if (!deleteRuleTarget || !onSaveDailyAutoExpenses) return;
    setSavingRules(true);
    try {
      const nextRules = dailyAutoRules.filter((r) => r.id !== deleteRuleTarget.id);
      await onSaveDailyAutoExpenses(nextRules);
      setAutoNotice(`تم حذف قاعدة السحب التلقائي «${deleteRuleTarget.title}» ومزامنتها ✓`);
      setDeleteRuleTarget(null);
    } finally {
      setSavingRules(false);
    }
  };

  const handleRunAutoNow = async (ruleId?: string) => {
    if (!onRunDailyAutoExpensesNow) return;
    setRunningAutoId(ruleId || '__all__');
    try {
      const res = await onRunDailyAutoExpensesNow({
        ruleId,
        date: today,
        force: Boolean(ruleId),
      });
      if (res.postedCount > 0) {
        setAutoNotice(
          `تم ترحيل وسحب ${res.postedCount} سند مصروف يومي تلقائي بنجاح ومزامنتها سحابياً ✓`
        );
      } else {
        setAutoNotice('جميع السندات اليومية التلقائية المفعّلة مسحوبة ومرحّلة مسبقاً لتاريخ اليوم ✓');
      }
    } finally {
      setRunningAutoId(null);
    }
  };

  const handleManualCloudSync = async () => {
    if (!onTriggerSyncNow) return;
    await onTriggerSyncNow();
    setAutoNotice('تمت مزامنة المصروفات والرواتب وجميع السندات مع السحابة بنجاح ✓');
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-600">مصاريف اليوم</div>
          <div className="text-xl font-extrabold text-rose-700 mt-1 tabular-nums">
            {formatMoney(stats.todayTotal, baseCur)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-600">إجمالي مصاريف الشهر الحالي</div>
          <div className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {formatMoney(stats.monthTotal, baseCur)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-600">الرواتب والسلف (هذا الشهر)</div>
          <div className="text-xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {formatMoney(stats.payrollMonth, baseCur)}
          </div>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-4 bg-rose-50/30">
          <div className="text-xs font-bold text-rose-800 flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5" />
            <span>تكاليف الصيانة (هذا الشهر)</span>
          </div>
          <div className="text-xl font-extrabold text-rose-700 mt-1 tabular-nums">
            {formatMoney(stats.maintenanceCostMonth, baseCur)}
          </div>
        </div>
      </div>

      {/* Daily Automatic Deductions & Salaries Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <CalendarClock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-950">
                الرواتب اليومية وتكاليف الصيانة التلقائية (متزامنة سحابياً)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                تُخصم تلقائياً كل يوم وتُقيد كسندات صرف رسمية ضمن المصروفات، مع إمكانية تعديل القواعد أو تعديل أي سند في أي وقت.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-extrabold text-slate-900 tabular-nums">
              السحب اليومي التلقائي: {formatMoney(totalActiveDailyAuto, baseCur)}
            </div>
            {onRunDailyAutoExpensesNow && (
              <button
                type="button"
                disabled={runningAutoId !== null}
                onClick={() => void handleRunAutoNow()}
                className="px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <PlayCircle className="w-3.5 h-3.5" />
                <span>{runningAutoId === '__all__' ? 'جارٍ الترحيل...' : 'سحب مستحق اليوم الآن'}</span>
              </button>
            )}
            {onTriggerSyncNow && (
              <button
                type="button"
                disabled={isSyncingNow}
                onClick={() => void handleManualCloudSync()}
                className="px-3 py-1.5 text-xs font-bold bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingNow ? 'animate-spin' : ''}`} />
                <span>مزامنة الآن</span>
              </button>
            )}
            {onSaveDailyAutoExpenses && (
              <button
                type="button"
                onClick={() => openAddRuleModal('salary')}
                className="px-3 py-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة موظف / مصروف تلقائي</span>
              </button>
            )}
          </div>
        </div>

        {autoNotice && (
          <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-2 text-xs font-bold text-emerald-900">
            <div className="flex items-center gap-2">
              <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{autoNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setAutoNotice(null)}
              className="p-1 text-emerald-700 hover:bg-emerald-100 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {dailyAutoRules.length === 0 ? (
          <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-300 rounded-xl text-xs text-slate-600">
            لا توجد قواعد سحب يومي تلقائي حالياً. اضغط «إضافة موظف / مصروف تلقائي» للبدء.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {dailyAutoRules.map((rule) => {
              const todayVch = todayAutoVoucherByRuleId.get(rule.id);
              const isSalary = rule.ruleType === 'salary';
              const isMaint = rule.ruleType === 'maintenance_cost';
              return (
                <div
                  key={rule.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                    !rule.enabled
                      ? 'bg-slate-50 border-slate-200 opacity-75'
                      : isMaint
                      ? 'bg-rose-50/40 border-rose-200'
                      : isSalary
                      ? 'bg-amber-50/40 border-amber-200'
                      : 'bg-sky-50/40 border-sky-200'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span
                            className={`px-2 py-0.5 text-[11px] font-extrabold rounded ${
                              isMaint
                                ? 'bg-rose-100 text-rose-800'
                                : isSalary
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-sky-100 text-sky-900'
                            }`}
                          >
                            {isMaint ? 'تكاليف الصيانة' : isSalary ? 'راتب موظف' : rule.accountName}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                              rule.enabled
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {rule.enabled ? 'تلقائي مفعّل' : 'متوقف مؤقتاً'}
                          </span>
                        </div>
                        <h4 className="text-sm font-extrabold text-slate-950 truncate">
                          {rule.title}
                        </h4>
                      </div>
                      <div className="text-left shrink-0">
                        <div className="text-base font-extrabold text-rose-700 tabular-nums">
                          {formatMoney(rule.dailyAmount, rule.currency)}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500">يومياً</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700">
                      {isSalary && (rule.monthlySalary || 0) > 0 && (
                        <span>
                          الراتب الشهري:{' '}
                          <strong className="font-mono text-slate-950">
                            {formatMoney(rule.monthlySalary || 0, rule.currency)}
                          </strong>
                        </span>
                      )}
                      <span>
                        الصندوق:{' '}
                        <strong className="text-slate-900">
                          {CASHBOX_LABELS[rule.cashbox] || rule.cashbox}
                        </strong>
                      </span>
                      <span>
                        الحساب: <strong className="font-mono">{rule.accountCode}</strong> ({rule.accountName})
                      </span>
                    </div>

                    {rule.notes && (
                      <p className="text-[11px] text-slate-600 leading-relaxed">{rule.notes}</p>
                    )}

                    {/* Today's Voucher Status */}
                    <div className="pt-1">
                      {todayVch ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs">
                          <span className="font-bold text-emerald-900 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>
                              سُحب اليوم ({todayVch.voucherNo}) —{' '}
                              {formatMoney(todayVch.totalAmount, todayVch.currency)}
                            </span>
                          </span>
                          {onEditVoucher && (
                            <button
                              type="button"
                              onClick={() => onEditVoucher(todayVch)}
                              className="px-2 py-0.5 text-[11px] font-extrabold bg-white border border-emerald-300 text-emerald-900 hover:bg-emerald-100 rounded inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>تعديل سند اليوم</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs">
                          <span className="text-slate-600 font-medium">
                            {rule.lastPostedDate === today
                              ? 'تم التعامل مع تاريخ اليوم'
                              : rule.enabled
                              ? 'بانتظار السحب لتاريخ اليوم'
                              : 'السحب التلقائي موقوف'}
                          </span>
                          {onRunDailyAutoExpensesNow && (
                            <button
                              type="button"
                              disabled={runningAutoId !== null}
                              onClick={() => void handleRunAutoNow(rule.id)}
                              className="px-2 py-0.5 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white rounded disabled:opacity-50"
                            >
                              {runningAutoId === rule.id ? 'جارٍ السحب...' : 'سحب اليوم الآن'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Rule Controls */}
                  {onSaveDailyAutoExpenses && (
                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-200/80">
                      <button
                        type="button"
                        disabled={savingRules}
                        onClick={() => void handleToggleRuleEnabled(rule)}
                        className={`px-2.5 py-1 text-xs font-bold rounded-lg border inline-flex items-center gap-1 ${
                          rule.enabled
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                            : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {rule.enabled ? (
                          <>
                            <PauseCircle className="w-3.5 h-3.5" />
                            <span>إيقاف مؤقت</span>
                          </>
                        ) : (
                          <>
                            <PlayCircle className="w-3.5 h-3.5" />
                            <span>تفعيل</span>
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditRuleModal(rule)}
                          className="px-2.5 py-1 text-xs font-bold bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteRuleTarget(rule)}
                            className="p-1.5 text-rose-600 hover:bg-rose-100 border border-rose-200 rounded-lg"
                            title="حذف القاعدة التلقائية"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {lastVoucher && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              تم قيد المصروف بنجاح — سند رقم <strong>{lastVoucher.voucherNo}</strong> (
              {formatMoney(lastVoucher.totalAmount, lastVoucher.currency)})
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onEditVoucher && (
              <button
                type="button"
                onClick={() => onEditVoucher(lastVoucher)}
                className="px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Edit3 className="w-3.5 h-3.5" />
                تعديل السند
              </button>
            )}
            <button
              type="button"
              onClick={() => void printVoucherThermalBixolon(lastVoucher, settings)}
              className="px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة حراري
            </button>
            <button
              type="button"
              onClick={() => sendExpenseWhatsApp(lastVoucher)}
              className="px-2.5 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 inline-flex items-center gap-1"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              واتساب
            </button>
          </div>
        </div>
      )}

      {/* Quick Expense Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Receipt className="w-5 h-5 text-rose-600" />
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              تسجيل مصروف سريع أو تكاليف صيانة أو راتب / سلفة موظف
            </h3>
            <p className="text-xs text-slate-600">
              اختر بند المصروف (بما في ذلك تكاليف الصيانة) ليتم ترحيل القيد المحاسبي تلقائياً وخصمه من الصندوق المختار
            </p>
          </div>
        </div>

        {/* Preset & Custom Expense Categories (including مصروف البيت) */}
        <div className="flex flex-wrap gap-2">
          {combinedExpenseCategories.map((cat) => {
            const active = cat.id === categoryId;
            const isMaintCat = cat.id === 'maintenance_costs';
            const isHomeCat = cat.id === 'home_expense';
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryId(cat.id)}
                className={`px-3 py-2 text-xs font-bold rounded-lg border transition-all inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                    : isMaintCat || isHomeCat
                    ? 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                    : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {isMaintCat && <Wrench className="w-3.5 h-3.5" />}
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">المبلغ</label>
            <input
              type="number"
              step="any"
              min="0.01"
              required
              placeholder="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full text-sm font-mono font-bold border border-slate-300 rounded-lg px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">العملة</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full text-xs font-bold border border-slate-300 rounded-lg px-3 py-2 bg-white"
            >
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {CURRENCY_NAMES[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              الصندوق / المحفظة
            </label>
            <select
              value={cashbox}
              onChange={(e) => setCashbox(e.target.value as CashboxType)}
              className="w-full text-xs font-bold border border-slate-300 rounded-lg px-3 py-2 bg-white"
            >
              {ALL_CASHBOXES.map((cb) => (
                <option key={cb} value={cb}>
                  {CASHBOX_LABELS[cb]} ({formatMoney(cashboxBalances[cb], baseCur)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">التاريخ</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full text-xs font-bold border border-slate-300 rounded-lg px-3 py-2"
            />
          </div>
        </div>

        {selectedCat.isPayroll && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-amber-50/70 border border-amber-200 rounded-xl">
            <div>
              <label className="block text-xs font-bold text-amber-900 mb-1 flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                اسم الموظف المستلم
              </label>
              <input
                type="text"
                list="amh-staff-expense-names"
                placeholder="اختر أو اكتب اسم الموظف (مثلاً: عمر أو إياد)..."
                value={employeeName}
                onChange={(e) => setEmployeeName(e.target.value)}
                className="w-full text-xs font-semibold border border-amber-300 rounded-lg px-3 py-2 bg-white"
              />
              <datalist id="amh-staff-expense-names">
                {staffNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-bold text-amber-900 mb-1">
                رقم واتساب الموظف (اختياري)
              </label>
              <input
                type="tel"
                placeholder="+967..."
                value={beneficiaryPhone}
                onChange={(e) => setBeneficiaryPhone(e.target.value)}
                className="w-full text-xs font-mono border border-amber-300 rounded-lg px-3 py-2 bg-white"
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <input
            type="text"
            placeholder="تفاصيل إضافية (مثال: عشاء الورشة / أدوات لحام / فاتورة كهرباء / سلفة)..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="flex-1 w-full text-xs font-medium border border-slate-300 rounded-lg px-3 py-2"
          />
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 shrink-0 cursor-pointer">
            <input
              type="checkbox"
              checked={sendWaOnSave}
              onChange={(e) => setSendWaOnSave(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600"
            />
            إشعار واتساب فور الحفظ
          </label>
          <button
            type="submit"
            disabled={saving || !amount || Number(amount) <= 0}
            className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold rounded-xl shadow-sm disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
          >
            <Wallet className="w-4 h-4" />
            {saving ? 'جارٍ الصرف...' : `صرف ${selectedCat.label}`}
          </button>
        </div>
      </form>

      {/* Expense Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-sm font-extrabold text-slate-900">
            سجل المصاريف والرواتب وتكاليف الصيانة ({expenseVouchers.length})
          </h4>
        </div>
        {expenseVouchers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            لا توجد مصاريف مسجلة بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                  <th className="text-right py-2.5 px-3">رقم السند</th>
                  <th className="text-right py-2.5 px-3">التاريخ</th>
                  <th className="text-right py-2.5 px-3">البيان / المستفيد</th>
                  <th className="text-right py-2.5 px-3">الصندوق</th>
                  <th className="text-right py-2.5 px-3">المبلغ</th>
                  <th className="text-right py-2.5 px-3">بواسطة</th>
                  <th className="text-right py-2.5 px-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenseVouchers.slice(0, 80).map((v) => {
                  const isAuto = Boolean(v.sourceRef?.startsWith('AUTO:'));
                  const isMaint = (v.lines || []).some((l) => l.accountCode === '5210');
                  return (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{v.voucherNo}</span>
                          {isAuto && (
                            <span className="px-1.5 py-0.5 text-[10px] font-extrabold bg-amber-100 text-amber-900 rounded">
                              تلقائي
                            </span>
                          )}
                          {isMaint && (
                            <span className="px-1.5 py-0.5 text-[10px] font-extrabold bg-rose-100 text-rose-800 rounded">
                              صيانة
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 font-medium whitespace-nowrap">
                        {v.date}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 font-semibold">{v.description}</td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {CASHBOX_LABELS[v.cashbox] || v.cashbox}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-extrabold text-rose-700 whitespace-nowrap">
                        {formatMoney(v.totalAmount, v.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {v.recordedBy || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {onEditVoucher && (
                            <button
                              type="button"
                              onClick={() => onEditVoucher(v)}
                              className="p-1.5 text-sky-700 hover:bg-sky-50 rounded"
                              title="تعديل السند"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void printVoucherThermalBixolon(v, settings)}
                            className="p-1.5 text-slate-600 hover:text-sky-700 hover:bg-sky-50 rounded"
                            title="طباعة حرارية"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => sendExpenseWhatsApp(v)}
                            className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded"
                            title="إرسال واتساب"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                          {canDelete && onDeleteVoucher && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(v)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                              title="حذف سند المصروف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Daily Auto-Expense Rule Modal */}
      {editingRuleModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveRuleModal}
            className="bg-white rounded-2xl max-w-lg w-full max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl border border-slate-200"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <h3 className="text-sm font-extrabold text-slate-950">
                {editingRuleId ? 'تعديل قاعدة السحب اليومي التلقائي' : 'إضافة موظف أو مصروف يومي تلقائي'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRuleModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:bg-slate-200 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">نوع المصروف اليومي</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['salary', 'maintenance_cost', 'other_expense'] as DailyAutoExpenseRuleType[]).map(
                    (t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleRuleTypeChange(t)}
                        className={`px-2.5 py-2 rounded-lg border font-bold text-center transition-colors ${
                          ruleType === t
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {RULE_TYPE_LABELS[t]}
                      </button>
                    )
                  )}
                </div>
              </div>

              {ruleType === 'salary' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-amber-50/70 border border-amber-200 rounded-xl">
                  <div>
                    <label className="block font-bold text-amber-950 mb-1">اسم الموظف</label>
                    <input
                      type="text"
                      required
                      placeholder="مثال: عمر / إياد"
                      value={ruleEmployeeName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRuleEmployeeName(val);
                        if (!editingRuleId) {
                          setRuleTitle(val.trim() ? `راتب الموظف ${val.trim()} (سحب يومي)` : '');
                        }
                      }}
                      className="w-full border border-amber-300 rounded-lg px-3 py-2 bg-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-amber-950 mb-1">
                      الراتب الشهري الكامل
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="120000"
                        value={ruleMonthlySalary}
                        onChange={(e) => {
                          const v = e.target.value;
                          setRuleMonthlySalary(v);
                          const n = Number(v);
                          if (Number.isFinite(n) && n > 0) {
                            setRuleDailyAmount(String(Math.round(n / 30)));
                          }
                        }}
                        className="w-full border border-amber-300 rounded-lg px-3 py-2 bg-white font-mono font-bold"
                      />
                    </div>
                    <p className="text-[10px] text-amber-800 mt-1">
                      يحسب السحب اليومي تلقائياً (الراتب ÷ 30) ويمكنك تعديله يدوياً أدناه.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">وصف / عنوان البند</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: عشاء — تكاليف الصيانة أو راتب الموظف عمر"
                  value={ruleTitle}
                  onChange={(e) => setRuleTitle(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-bold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    المبلغ المسحوب يومياً (تلقائياً)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    placeholder="4000"
                    value={ruleDailyAmount}
                    onChange={(e) => setRuleDailyAmount(e.target.value)}
                    className="w-full text-sm font-mono font-extrabold text-rose-700 border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">العملة</label>
                  <select
                    value={ruleCurrency}
                    onChange={(e) => setRuleCurrency(e.target.value as CurrencyCode)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white font-bold"
                  >
                    {ALL_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {CURRENCY_NAMES[c]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">بند المصروف المحاسبي</label>
                  <select
                    value={ruleCategoryId}
                    onChange={(e) => setRuleCategoryId(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white font-bold"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label} ({c.accountCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">الصندوق المسحوب منه</label>
                  <select
                    value={ruleCashbox}
                    onChange={(e) => setRuleCashbox(e.target.value as CashboxType)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white font-bold"
                  >
                    {ALL_CASHBOXES.map((cb) => (
                      <option key={cb} value={cb}>
                        {CASHBOX_LABELS[cb]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  placeholder="تفاصيل إضافية..."
                  value={ruleNotes}
                  onChange={(e) => setRuleNotes(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>

              <label className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ruleEnabled}
                  onChange={(e) => setRuleEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span>تفعيل الخصم اليومي التلقائي لهذا البند</span>
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditingRuleModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-700 border border-slate-300 rounded-lg hover:bg-white"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingRules || !ruleDailyAmount || Number(ruleDailyAmount) <= 0}
                className="px-5 py-2 text-xs font-extrabold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                {savingRules ? 'جارٍ الحفظ والمزامنة...' : 'حفظ ومزامنة سحابية'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Rule Warning Modal */}
      {deleteRuleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-rose-200">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  حذف قاعدة السحب التلقائي؟
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  سيتم إيقاف وحذف قاعدة «<strong>{deleteRuleTarget.title}</strong>» ({formatMoney(deleteRuleTarget.dailyAmount, deleteRuleTarget.currency)} يومياً) ولن تتأثر السندات السابقة المرحّلة.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteRuleTarget(null)}
                className="px-4 py-2 text-xs font-bold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={savingRules}
                onClick={() => void handleConfirmDeleteRule()}
                className="px-4 py-2 text-xs font-extrabold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                {savingRules ? 'جارٍ الحذف...' : 'نعم، احذف القاعدة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Voucher Warning Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-rose-200">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  تحذير: حذف سند مصروف ({deleteTarget.voucherNo})
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  سيتم عكس أثر السند وإعادة المبلغ ({formatMoney(deleteTarget.totalAmount, deleteTarget.currency)}) إلى{' '}
                  {CASHBOX_LABELS[deleteTarget.cashbox] || deleteTarget.cashbox}. هل أنت متأكد؟
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                {deleting ? 'جارٍ الحذف...' : 'نعم، احذف السند'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
