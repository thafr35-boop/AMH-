import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useVirtualWindow } from '../ui/VirtualRows';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BellRing,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DollarSign,
  Eye,
  FileText,
  FileUp,
  FolderTree,
  Lock,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Minimize2,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  PlusCircle,
  Printer,
  RefreshCw,
  Save,
  Search,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import {
  VoucherCalculatorModal,
  type VoucherCalculatorTarget,
} from '../VoucherCalculatorModal';
import { OperationTimeBadge } from '../OperationTimeBadge';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import {
  buildAccountTransferWhatsAppMessage,
  buildCustomerDebtReminderMessage,
  buildSmsUrl,
  buildWhatsAppUrl,
  cleanPhoneForSave,
  getCountryPrefix,
  getDefaultPhonePrefix,
  openInstalledWhatsAppApp,
} from '../../lib/whatsapp';
import {
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  sendBackgroundWaMessage,
} from '../../lib/whatsappBackgroundClient';
import { requestSendConfirmation } from '../../lib/preSendConfirmBus';
import { loadModuleSubState, saveModuleSubState } from '../../lib/appStability';
import { getPhoneOperationLabel } from '../../lib/syncEngine';
import {
  computeBalanceImpact,
  detectDuplicateVoucherToday,
  detectFutureDateWarning,
} from '../../lib/accountingMath';
import { setUnsavedDraft } from '../../lib/unsavedDraftGuard';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';
import {
  loadAutoPrintSettings,
  printVoucherThermalBixolon,
  subscribeAutoPrintSettings,
} from '../../lib/bixolonThermalPrinter';
import {
  canRunInvoicesVouchersAutoSendOnThisDevice,
  isPhoneDevice,
  subscribeDesktopOnlyInvoicesAutoSendSetting,
} from '../../lib/appMode';
import {
  computeAccountMultiCurrencyBalances,
  computeAllAccountsMultiCurrencyMap,
  computeAllPartiesMultiCurrencyMap,
  CurrencyBalanceSummary,
  enrichVoucherLinesWithParties,
  formatPartyMultiCurrencyRemainingSummary,
  MultiCurrencyStatementResult,
} from '../../lib/multiCurrencyStatement';
import {
  computeAllAccountsBaseBalanceExactMap,
  computeEstimatedBaseEquivalent,
  exactSum,
  fromCents,
  toCents,
} from '../../utils/balanceEngine';
import {
  compareAccountCodesNatural,
  computeMissingChartAccounts,
  PROTECTED_SYSTEM_ACCOUNT_CODES,
  STANDARD_CHART_ACCOUNTS,
} from '../../lib/standardAccounts';
import {
  ACCOUNT_TYPE_LABELS,
  Account,
  AccountType,
  addDaysISO,
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  computeNextReminderDate,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CURRENCY_SYMBOLS,
  CurrencyCode,
  DailyAutoExpenseRule,
  DEBT_FREQUENCY_LABELS,
  DebtReminderFrequency,
  DEFAULT_CUSTOMER_CATEGORIES,
  DEFAULT_SUPPLIER_CATEGORIES,
  formatMoney,
  getCashboxAccountCode,
  getEffectiveRatesForDate,
  Invoice,
  Party,
  PartyType,
  resolveCurrencyCreditLimit,
  sanitizeCreditLimits,
  ShiftCloseCashboxItem,
  ShiftCloseRecord,
  ShareholderRecord,
  StaffActionPermissions,
  subscribePinnedTransactionDate,
  todayISO,
  VOUCHER_TYPE_LABELS,
  Voucher,
  VoucherLine,
  VoucherType,
  WorkspaceSettings,
} from '../../types/amh';
import {
  AccountStatementPrintModal,
  StatementLaunchConfig,
} from '../AccountStatementPrintModal';
import { PdfVoucherImportModal, type ParsedVoucherRow } from '../PdfVoucherImportModal';
import { QuickExpensesPanel } from '../QuickExpensesPanel';
import { SearchableSelect, type SearchableSelectHandle } from '../SearchableSelect';
import { ShareholdersPanel } from '../ShareholdersPanel';
import { ShiftClosePanel } from '../ShiftClosePanel';
import { compareDocsNewestFirst } from '../../lib/docSorting';
import { focusErpSelector } from '../../lib/enterKeyNavigation';
import {
  canMutateVouchersOnMobile,
  MOBILE_VOUCHER_DANGER_MESSAGE,
  MOBILE_VOUCHER_DANGER_TITLE,
} from '../../lib/appMode';
import { VoucherPreviewModal } from '../VoucherPreviewModal';

interface Props {
  accounts: Account[];
  vouchers: Voucher[];
  invoices: Invoice[];
  parties: Party[];
  settings: WorkspaceSettings;
  onCreateAccount: (input: {
    code: string;
    name: string;
    parentCode?: string;
    type: AccountType;
    isGroup: boolean;
    balance: number;
    creditLimits?: Partial<Record<CurrencyCode, number>>;
  }) => Promise<void>;
  onUpdateAccount?: (
    id: string,
    patch: {
      code?: string;
      name?: string;
      parentCode?: string;
      type?: AccountType;
      isGroup?: boolean;
      currency?: CurrencyCode;
      creditLimits?: Partial<Record<CurrencyCode, number>>;
    }
  ) => Promise<{ ok: boolean; error?: string } | void>;
  onVerifyChartOfAccounts?: () => Promise<{
    ok: boolean;
    addedCount: number;
    addedNames: string[];
    totalAccounts: number;
    orphanParentCount: number;
    circularParentCount: number;
    error?: string;
  }>;
  onDeleteAccount?: (id: string) => Promise<{ ok: boolean; error?: string } | void>;
  onCreateVoucher: (input: {
    voucherType: VoucherType;
    date: string;
    description: string;
    cashbox: CashboxType;
    currency?: CurrencyCode;
    nativeAmount?: number;
    partyId?: string;
    partyName?: string;
    partyPhone?: string;
    lines: VoucherLine[];
  }) => Promise<Voucher | null>;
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
  onDeleteVoucher?: (voucher: Voucher) => Promise<void>;
  onSetCashboxOpeningBalance?: (input: {
    cashbox: CashboxType;
    amount?: number;
    currency?: CurrencyCode;
    openingBalances?: Partial<Record<CurrencyCode, number>>;
    date?: string;
    mode: 'multi_currency_opening' | 'opening_voucher' | 'direct_balance';
    note?: string;
  }) => Promise<boolean>;
  onSetAccountOpeningBalances?: (input: {
    accountCode: string;
    openingBalances: Partial<Record<CurrencyCode, number>>;
    fallbackName?: string;
    fallbackParentCode?: string;
    fallbackType?: AccountType;
    note?: string;
  }) => Promise<boolean>;
  onTransferBetweenAccounts?: (input: {
    mode?: 'accounts' | 'parties' | 'mixed' | 'universal';
    date: string;
    currency: CurrencyCode;
    amount: number;
    fee?: number;
    fromAccountCode: string;
    toAccountCode: string;
    fromPartyId?: string;
    toPartyId?: string;
    note?: string;
    whatsappPhone?: string;
  }) => Promise<{
    voucher: Voucher;
    fromLabel: string;
    toLabel: string;
    baseAmount: number;
    baseFee: number;
  } | null>;
  onMarkVoucherWhatsappSent?: (id: string, phone: string) => Promise<void>;
  onWhatsAppVoucher: (voucher: Voucher, autoTriggered?: boolean) => Promise<void> | void;
  onUpdateParty?: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onQuickCreateParty?: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onOpenCollections?: () => void;
  quickAction?: { kind: 'receipt' | 'payment' | 'statement' | 'expenses' | 'vouchers_list'; nonce: number } | null;
  openVoucherAction?: { voucher: Voucher; nonce: number } | null;
  shiftCloses?: ShiftCloseRecord[];
  staffPermissions?: StaffActionPermissions;
  isManager?: boolean;
  isSyncingNow?: boolean;
  onCloseShift?: (input: {
    date?: string;
    items: ShiftCloseCashboxItem[];
    notes?: string;
    postVarianceVoucher?: boolean;
  }) => Promise<ShiftCloseRecord | null>;
  onRecordQuickExpense?: (input: {
    categoryId: string;
    amount: number;
    currency: CurrencyCode;
    cashbox: CashboxType;
    date?: string;
    employeeName?: string;
    beneficiaryPhone?: string;
    note?: string;
  }) => Promise<Voucher | null>;
  onSaveDailyAutoExpenses?: (rules: DailyAutoExpenseRule[]) => Promise<DailyAutoExpenseRule[]>;
  onRunDailyAutoExpensesNow?: (options?: {
    ruleId?: string;
    date?: string;
    force?: boolean;
  }) => Promise<{ postedCount: number; vouchers: Voucher[] }>;
  onSaveShareholders?: (shareholders: ShareholderRecord[]) => Promise<void>;
  onTriggerSyncNow?: () => Promise<void>;
  sharedPartyMultiCurrencyMap?: Map<string, MultiCurrencyStatementResult>;
}

interface VoucherRowDraft {
  id: string;
  partyId: string;
  accountCode: string;
  currency: CurrencyCode;
  amount: number;
  cashboxCurrency: CurrencyCode;
  cashboxAmount: number;
  cashboxAmountManual: boolean;
  memo: string;
  note: string;
}

interface JournalRowDraft {
  id: string;
  partyId: string;
  accountCode: string;
  currency: CurrencyCode;
  debit: number;
  credit: number;
  memo: string;
  note: string;
}

let draftRowCounter = 1;
function makeDraftRowId(prefix = 'vrow'): string {
  draftRowCounter += 1;
  return `${prefix}_${Date.now()}_${draftRowCounter}`;
}

export function AccountingView({
  accounts,
  vouchers,
  invoices,
  parties,
  settings,
  onCreateAccount,
  onUpdateAccount,
  onVerifyChartOfAccounts,
  onDeleteAccount,
  onCreateVoucher,
  onUpdateVoucher,
  onDeleteVoucher,
  onSetCashboxOpeningBalance,
  onSetAccountOpeningBalances,
  onTransferBetweenAccounts,
  onMarkVoucherWhatsappSent,
  onWhatsAppVoucher,
  onUpdateParty,
  onQuickCreateParty,
  onOpenCollections,
  quickAction,
  openVoucherAction,
  shiftCloses = [],
  staffPermissions,
  isManager = true,
  isSyncingNow = false,
  onCloseShift,
  onRecordQuickExpense,
  onSaveDailyAutoExpenses,
  onRunDailyAutoExpensesNow,
  onSaveShareholders,
  onTriggerSyncNow,
  sharedPartyMultiCurrencyMap,
}: Props) {
  const canDelete = staffPermissions?.canDelete ?? true;
  const canEditPosted = staffPermissions?.canEditPosted ?? true;
  const canManageCashboxes = staffPermissions?.canManageCashboxes ?? true;
  const allowMobileVoucherEdit = canMutateVouchersOnMobile();
  const [mobileDangerConfirm, setMobileDangerConfirm] = useState<{
    label: string;
    amountText: string;
    partyText: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [tab, setTab] = useState<'vouchers' | 'expenses' | 'shareholders' | 'shift' | 'coa' | 'debts'>(() =>
    loadModuleSubState<'vouchers' | 'expenses' | 'shareholders' | 'shift' | 'coa' | 'debts'>(
      settings.ownerId || 'default',
      'accounting_tab',
      'vouchers'
    )
  );
  const [vouchersMode, setVouchersMode] = useState<'create' | 'list'>('list');
  const [showCashboxesGrid, setShowCashboxesGrid] = useState(false);
  const [voucherExpandedView, setVoucherExpandedView] = useState(false);
  const [voucherSearch, setVoucherSearch] = useState('');
  const [voucherTypeFilter, setVoucherTypeFilter] = useState<
    'all' | 'receipt' | 'payment' | 'journal' | 'transfer'
  >('all');
  const [voucherDateFilter, setVoucherDateFilter] = useState<'all' | 'today' | 'month' | 'custom'>(
    'all'
  );
  const [voucherCustomDate, setVoucherCustomDate] = useState(todayISO());
  const [voucherCashboxFilter, setVoucherCashboxFilter] = useState<'all' | CashboxType>('all');
  const [coaDeleteBlockedNotice, setCoaDeleteBlockedNotice] = useState<{
    account: Account;
    message: string;
  } | null>(null);
  const [coaSearch, setCoaSearch] = useState('');
  const [coaVerifyLoading, setCoaVerifyLoading] = useState(false);
  const [coaVerifyBanner, setCoaVerifyBanner] = useState<{
    kind: 'success' | 'warning';
    text: string;
  } | null>(null);
  useEffect(() => {
    saveModuleSubState(settings.ownerId || 'default', 'accounting_tab', tab);
  }, [settings.ownerId, tab]);
  const [editingVoucher, setEditingVoucher] = useState<Voucher | null>(null);
  const [pendingDeleteVoucher, setPendingDeleteVoucher] = useState<Voucher | null>(null);
  const [deletingVoucher, setDeletingVoucher] = useState(false);
  const [accountModal, setAccountModal] = useState(false);
  const [accountModalTarget, setAccountModalTarget] = useState<{
    kind: 'voucher' | 'journal';
    rowId: string;
  } | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<Voucher | null>(null);
  const [previewVoucherAutoPrint, setPreviewVoucherAutoPrint] = useState(false);
  const [statementConfig, setStatementConfig] = useState<StatementLaunchConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const voucherFormRef = useRef<HTMLFormElement | null>(null);
  const partySelectRef = useRef<SearchableSelectHandle | null>(null);
  const printVoucherAfterSaveRef = useRef(false);
  const [voucherFocusNonce, setVoucherFocusNonce] = useState(0);

  // Quick Add Customer/Supplier Modal (inline beside Customer selector in Vouchers)
  const [quickPartyOpen, setQuickPartyOpen] = useState(false);
  const [quickPartyTarget, setQuickPartyTarget] = useState<{
    kind: 'voucher' | 'journal';
    rowId: string;
  } | null>(null);
  const [qpName, setQpName] = useState('');
  const [qpType, setQpType] = useState<PartyType>('customer');
  const [qpPhone, setQpPhone] = useState('');
  const [qpCategory, setQpCategory] = useState('عام');
  const [qpOpeningAmount, setQpOpeningAmount] = useState('');
  const [qpOpeningCurrency, setQpOpeningCurrency] = useState<CurrencyCode>(
    settings.baseCurrency || 'YER'
  );
  const [qpOpeningDir, setQpOpeningDir] = useState<'debit' | 'credit'>('debit');
  const [qpNotes, setQpNotes] = useState('');
  const [qpError, setQpError] = useState('');
  const [qpSaving, setQpSaving] = useState(false);

  // Cashbox & Account Opening Balance Modal State (Manager Only)
  const [openingModalCashbox, setOpeningModalCashbox] = useState<CashboxType | null>(null);
  const [openingModalAccount, setOpeningModalAccount] = useState<Account | null>(null);
  const [openingMultiValues, setOpeningMultiValues] = useState<Record<CurrencyCode, string>>({
    YER: '0',
    SAR: '0',
    USD: '0',
  });
  const [openingAmount, setOpeningAmount] = useState(0);
  const [openingVoucherSign, setOpeningVoucherSign] = useState<'positive' | 'negative'>('positive');
  const [openingCurrency, setOpeningCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [openingDate, setOpeningDate] = useState(todayISO());
  const [openingMode, setOpeningMode] = useState<'multi_currency_opening' | 'opening_voucher'>(
    'multi_currency_opening'
  );
  const [openingNote, setOpeningNote] = useState('');
  const [openingSaving, setOpeningSaving] = useState(false);

  // Universal Account / Party Transfer Modal State
  const [transferModal, setTransferModal] = useState(false);
  const [transferScopeFilter, setTransferScopeFilter] = useState<
    'all' | 'cashboxes' | 'parties' | 'accounts'
  >('all');
  const [transferDate, setTransferDate] = useState(todayISO());
  const [transferCurrency, setTransferCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [transferAmount, setTransferAmount] = useState(0);
  const [transferFee, setTransferFee] = useState(0);
  const [transferFromKey, setTransferFromKey] = useState('acc:1101');
  const [transferToKey, setTransferToKey] = useState('acc:1104');
  const [transferNote, setTransferNote] = useState('');
  const [transferWaPhone, setTransferWaPhone] = useState(
    () =>
      settings.whatsappFallbackPhone ||
      settings.companyPhone ||
      getDefaultPhonePrefix(settings.whatsappCountryCode)
  );
  const [transferWaPhone2, setTransferWaPhone2] = useState('');
  const [transferSendWa, setTransferSendWa] = useState(true);
  const [transferSendCopyOwner, setTransferSendCopyOwner] = useState(false);
  const [transferSaving, setTransferSaving] = useState(false);
  const [operationFeedback, setOperationFeedback] = useState<{
    kind: 'success' | 'warning';
    text: string;
  } | null>(null);

  // Popup Accounting Calculator target state (transfers computed total directly into voucher)
  const [calcTarget, setCalcTarget] = useState<VoucherCalculatorTarget | null>(null);
  const [pdfVoucherImportOpen, setPdfVoucherImportOpen] = useState(false);

  // Invoices-Style Multi-Row Voucher Builder State (with per-row Cross-Currency & Party support)
  const [voucherType, setVoucherType] = useState<VoucherType>('receipt');
  const [vDate, setVDate] = useState(todayISO());
  useEffect(() => {
    return subscribePinnedTransactionDate(() => {
      const next = todayISO();
      setVDate(next);
      setTransferDate(next);
      setOpeningDate(next);
    });
  }, []);
  const DEFAULT_CASHBOX_CURRENCY: CurrencyCode = 'YER';
  const [cashbox, setCashbox] = useState<CashboxType>('main');
  const [vCurrency, setVCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [vCashboxCurrency, setVCashboxCurrency] = useState<CurrencyCode>(DEFAULT_CASHBOX_CURRENCY);
  const [partyPhone, setPartyPhone] = useState('');
  const [description, setDescription] = useState('');
  const [voucherRows, setVoucherRows] = useState<VoucherRowDraft[]>(() => {
    const baseCur = settings.baseCurrency || 'YER';
    return [
      {
        id: makeDraftRowId('vr'),
        partyId: '',
        accountCode: '1201',
        currency: baseCur,
        amount: 0,
        cashboxCurrency: DEFAULT_CASHBOX_CURRENCY,
        cashboxAmount: 0,
        cashboxAmountManual: false,
        memo: '',
        note: '',
      },
    ];
  });
  const voucherDraftsByTypeRef = useRef<
    Partial<Record<'receipt' | 'payment', { rows: VoucherRowDraft[]; description: string }>>
  >({});
  const [journalRows, setJournalRows] = useState<JournalRowDraft[]>(() => {
    const baseCur = settings.baseCurrency || 'YER';
    return [
      {
        id: makeDraftRowId('jr'),
        partyId: '',
        accountCode: '5202',
        currency: baseCur,
        debit: 0,
        credit: 0,
        memo: '',
        note: '',
      },
      {
        id: makeDraftRowId('jr'),
        partyId: '',
        accountCode: '1101',
        currency: baseCur,
        debit: 0,
        credit: 0,
        memo: '',
        note: '',
      },
    ];
  });
  // Classic Blue-White Voucher Sheet ("القيد") Quick-Entry & Picker State
  const [msActivePicker, setMsActivePicker] = useState<'none' | 'cashbox' | 'currency' | 'menu'>('none');
  const [qEntryOpen, setQEntryOpen] = useState(true);
  const [qEntrySearch, setQEntrySearch] = useState('');
  const [qEntryEditingRowId, setQEntryEditingRowId] = useState<string | null>(null);
  const [qEntryPartyId, setQEntryPartyId] = useState('');
  const [qEntryAccountCode, setQEntryAccountCode] = useState('1201');
  const [qEntryCurrency, setQEntryCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [qEntryAmount, setQEntryAmount] = useState('');
  const [qEntryCashboxCurrency, setQEntryCashboxCurrency] = useState<CurrencyCode>('YER');
  const [qEntryCashboxAmount, setQEntryCashboxAmount] = useState('');
  const [qEntryCashboxManual, setQEntryCashboxManual] = useState(false);
  const [qEntryMemo, setQEntryMemo] = useState('');
  const [qEntryNote, setQEntryNote] = useState('');
  const [qEntrySuggestOpen, setQEntrySuggestOpen] = useState(false);
  const [autoSendWhatsapp, setAutoSendWhatsapp] = useState(
    () => canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendVouchers ?? true)
  );
  const [autoPrintOnSave, setAutoPrintOnSave] = useState<boolean>(
    () => loadAutoPrintSettings().autoPrintVouchersOnSave
  );
  // Floating 2-second balance toast on Receipt / Payment voucher account selection
  const [balanceToast, setBalanceToast] = useState<{
    name: string;
    balanceText: string;
    kind: 'party' | 'account';
  } | null>(null);
  const balanceToastTimerRef = useRef<number | null>(null);
  const triggerBalanceToast = useCallback(
    (name: string, balanceText: string, kind: 'party' | 'account') => {
      if (balanceToastTimerRef.current !== null) {
        window.clearTimeout(balanceToastTimerRef.current);
      }
      setBalanceToast({ name, balanceText, kind });
      balanceToastTimerRef.current = window.setTimeout(() => {
        setBalanceToast(null);
        balanceToastTimerRef.current = null;
      }, 2200);
    },
    []
  );
  useEffect(() => {
    return () => {
      if (balanceToastTimerRef.current !== null) {
        window.clearTimeout(balanceToastTimerRef.current);
      }
    };
  }, []);
  const [debtWaFeedback, setDebtWaFeedback] = useState<string | null>(null);
  useEffect(() => {
    return subscribeAutoPrintSettings((next) => {
      setAutoPrintOnSave(next.autoPrintVouchersOnSave);
    });
  }, []);
  useEffect(() => {
    return subscribeDesktopOnlyInvoicesAutoSendSetting(() => {
      setAutoSendWhatsapp(
        canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendVouchers ?? true)
      );
    });
  }, [settings.whatsappAutoSendVouchers]);

  // Account Modal State
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);

  useMobileBackHandler(msActivePicker !== 'none', () => setMsActivePicker('none'), 35);
  useMobileBackHandler(qEntrySuggestOpen, () => setQEntrySuggestOpen(false), 35);
  useMobileBackHandler(Boolean(qEntryEditingRowId), () => setQEntryEditingRowId(null), 26);
  useMobileBackHandler(Boolean(calcTarget), () => setCalcTarget(null), 24);
  useMobileBackHandler(pdfVoucherImportOpen, () => setPdfVoucherImportOpen(false), 22);
  useMobileBackHandler(Boolean(pendingDeleteVoucher), () => setPendingDeleteVoucher(null), 22);
  useMobileBackHandler(Boolean(previewVoucher), () => {
    setPreviewVoucher(null);
    setPreviewVoucherAutoPrint(false);
  }, 22);
  useMobileBackHandler(Boolean(statementConfig), () => setStatementConfig(null), 20);
  useMobileBackHandler(quickPartyOpen, () => setQuickPartyOpen(false), 20);
  useMobileBackHandler(Boolean(openingModalCashbox || openingModalAccount), () => {
    setOpeningModalCashbox(null);
    setOpeningModalAccount(null);
  }, 20);
  useMobileBackHandler(transferModal, () => setTransferModal(false), 20);
  useMobileBackHandler(accountModal, () => {
    setAccountModal(false);
    setEditingAccount(null);
  }, 20);
  useMobileBackHandler(Boolean(editingVoucher), () => setEditingVoucher(null), 14);
  useMobileBackHandler(vouchersMode === 'create' && tab === 'vouchers', () => setVouchersMode('list'), 8);
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('expense');
  const [accParent, setAccParent] = useState('52');
  const [accIsGroup, setAccIsGroup] = useState(false);
  const [accCurrency, setAccCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [accBalance, setAccBalance] = useState(0);
  const [accCreditLimits, setAccCreditLimits] = useState<Record<CurrencyCode, string>>({
    YER: '0',
    SAR: '0',
    USD: '0',
  });
  const [accAlsoCreateParty, setAccAlsoCreateParty] = useState<boolean>(true);
  const [accPartyPhone, setAccPartyPhone] = useState<string>('');
  const [accFormError, setAccFormError] = useState<string>('');

  const openEditAccountModal = (acc: Account) => {
    const baseCur = settings.baseCurrency || 'YER';
    setEditingAccount(acc);
    setAccountModalTarget(null);
    setAccCode(acc.code);
    setAccName(acc.name);
    setAccType(acc.type);
    setAccParent(acc.parentCode || '');
    setAccIsGroup(Boolean(acc.isGroup));
    setAccCurrency(acc.code === '1101' ? 'YER' : acc.currency || baseCur);
    setAccBalance(acc.balance || 0);
    setAccCreditLimits({
      YER: String(resolveCurrencyCreditLimit(acc, 'YER', baseCur)),
      SAR: String(resolveCurrencyCreditLimit(acc, 'SAR', baseCur)),
      USD: String(resolveCurrencyCreditLimit(acc, 'USD', baseCur)),
    });
    setAccFormError('');
    setAccountModal(true);
  };

  // Suggest next sequential sub-account code under a prefix
  const suggestNextCode = (prefix: string) => {
    const existing = accounts
      .map((a) => a.code)
      .filter((c) => c.startsWith(prefix) && c.length > prefix.length);
    const nums = existing
      .map((c) => Number(c.slice(prefix.length)))
      .filter((n) => Number.isFinite(n) && n > 0);
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return `${prefix}${String(next).padStart(2, '0')}`;
  };

  const applyAccountPreset = (
    preset: 'customer' | 'supplier' | 'cashbox' | 'expense' | 'revenue' | 'equity'
  ) => {
    setAccIsGroup(false);
    setAccFormError('');
    if (preset === 'customer') {
      setAccType('asset');
      setAccParent('1201');
      setAccCode(suggestNextCode('1201'));
    } else if (preset === 'supplier') {
      setAccType('liability');
      setAccParent('2101');
      setAccCode(suggestNextCode('2101'));
    } else if (preset === 'cashbox') {
      setAccType('asset');
      setAccParent('11');
      setAccCode(suggestNextCode('11'));
    } else if (preset === 'expense') {
      setAccType('expense');
      setAccParent('52');
      setAccCode(suggestNextCode('52'));
    } else if (preset === 'equity') {
      setAccType('equity');
      setAccParent('3');
      setAccCode(suggestNextCode('31'));
    } else {
      setAccType('revenue');
      setAccParent('41');
      setAccCode(suggestNextCode('41'));
    }
  };

  const computeCrossCurrencyConverted = (
    srcAmt: number,
    srcCur: CurrencyCode,
    dstCur: CurrencyCode,
    dateStr: string
  ): number => {
    const clean = Number(srcAmt) || 0;
    if (clean <= 0) return 0;
    if (srcCur === dstCur) return Number(clean.toFixed(2));
    const baseCur = settings.baseCurrency || 'YER';
    const { rates } = getEffectiveRatesForDate(settings, dateStr);
    const inBase =
      srcCur === baseCur ? clean : convertToBase(clean, Number(rates[srcCur]) || 1);
    if (dstCur === baseCur) return Number(inBase.toFixed(2));
    return convertBaseToForeign(inBase, Number(rates[dstCur]) || 1);
  };

  const makeEmptyVoucherRow = (
    vType: VoucherType,
    cur: CurrencyCode,
    cbCur: CurrencyCode
  ): VoucherRowDraft => ({
    id: makeDraftRowId('vr'),
    partyId: '',
    accountCode: vType === 'payment' ? '2101' : '1201',
    currency: cur,
    amount: 0,
    cashboxCurrency: cbCur,
    cashboxAmount: 0,
    cashboxAmountManual: false,
    memo: '',
    note: '',
  });

  const makeEmptyJournalRow = (cur: CurrencyCode, defaultCode = '1201'): JournalRowDraft => ({
    id: makeDraftRowId('jr'),
    partyId: '',
    accountCode: defaultCode,
    currency: cur,
    debit: 0,
    credit: 0,
    memo: '',
    note: '',
  });

  const voucherSubmitLockRef = useRef(false);
  const transferSubmitLockRef = useRef(false);

  const resetVoucherBuilder = (nextType: VoucherType = 'receipt') => {
    const baseCur = settings.baseCurrency || 'YER';
    if (nextType === 'receipt' || nextType === 'payment') {
      delete voucherDraftsByTypeRef.current[nextType];
    }
    setEditingVoucher(null);
    setVoucherType(nextType);
    setVDate(todayISO());
    setCashbox('main');
    setVCurrency(baseCur);
    setVCashboxCurrency(DEFAULT_CASHBOX_CURRENCY);
    setPartyPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
    setDescription('');
    setVoucherRows([makeEmptyVoucherRow(nextType, baseCur, DEFAULT_CASHBOX_CURRENCY)]);
    setJournalRows([
      makeEmptyJournalRow(baseCur, '5202'),
      makeEmptyJournalRow(baseCur, '1101'),
    ]);
    setAutoSendWhatsapp(
      canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendVouchers ?? true)
    );
    setMsActivePicker('none');
    setQEntryOpen(true);
    setQEntrySearch('');
    setQEntryEditingRowId(null);
    setQEntryPartyId('');
    setQEntryAccountCode(nextType === 'payment' ? '2101' : '1201');
    setQEntryCurrency(baseCur);
    setQEntryAmount('');
    setQEntryCashboxCurrency(DEFAULT_CASHBOX_CURRENCY);
    setQEntryCashboxAmount('');
    setQEntryCashboxManual(false);
    setQEntryMemo('');
    setQEntryNote('');
    setQEntrySuggestOpen(false);
  };

  const updateVoucherRow = (
    rowId: string,
    updater: (row: VoucherRowDraft) => VoucherRowDraft
  ) => {
    setVoucherRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const next = updater(row);
        if (!next.cashboxAmountManual) {
          next.cashboxAmount = computeCrossCurrencyConverted(
            next.amount,
            next.currency,
            next.cashboxCurrency,
            vDate
          );
        }
        return next;
      })
    );
  };

  const updateJournalRow = (
    rowId: string,
    updater: (row: JournalRowDraft) => JournalRowDraft
  ) => {
    setJournalRows((prev) => prev.map((row) => (row.id === rowId ? updater(row) : row)));
  };

  // Recompute auto-converted cashbox amounts whenever the voucher date or rates change
  useEffect(() => {
    setVoucherRows((prev) =>
      prev.map((row) => {
        if (row.cashboxAmountManual) return row;
        const nextConverted = computeCrossCurrencyConverted(
          row.amount,
          row.currency,
          row.cashboxCurrency,
          vDate
        );
        if (nextConverted === row.cashboxAmount) return row;
        return { ...row, cashboxAmount: nextConverted };
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vDate, settings.baseCurrency, settings.exchangeRates]);

  useEffect(() => {
    if (!quickAction || quickAction.nonce <= 0) return;
    if (quickAction.kind === 'receipt' || quickAction.kind === 'payment') {
      setPreviewVoucher(null);
      setStatementConfig(null);
      setQuickPartyOpen(false);
      setAccountModal(false);
      setPendingDeleteVoucher(null);
      setPdfVoucherImportOpen(false);
      setOpeningModalCashbox(null);
      setOpeningModalAccount(null);
      setTransferModal(false);
      setMsActivePicker('none');
      setTab('vouchers');
      resetVoucherBuilder(quickAction.kind === 'receipt' ? 'receipt' : 'payment');
      setVouchersMode('create');
      setVoucherFocusNonce((n) => n + 1);
    } else if (quickAction.kind === 'statement') {
      setStatementConfig({
        scope: 'all_trees',
        detailMode: 'summary',
      });
    } else if (quickAction.kind === 'expenses') {
      setTab('expenses');
    } else if (quickAction.kind === 'vouchers_list') {
      setTab('vouchers');
      setVouchersMode('list');
      setVoucherSearch('');
      setVoucherTypeFilter('all');
      setVoucherCashboxFilter('all');
      setVoucherDateFilter('all');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction?.nonce]);

  const leafAccounts = useMemo(
    () =>
      accounts
        .filter((a) => !a.isGroup)
        .slice()
        .sort((a, b) => compareAccountCodesNatural(a.code, b.code)),
    [accounts]
  );

  // Single-pass cached multi-currency balance map across ALL accounts & cashboxes
  const allAccountsMultiCurrencyMap = useMemo(
    () => computeAllAccountsMultiCurrencyMap(accounts, vouchers, invoices, settings),
    [accounts, vouchers, invoices, settings]
  );

  // Isolated 3-currency balances for all 9 cashboxes (YER / SAR / USD — zero cross-currency mixing)
  const cashboxMultiCurrencyMap = useMemo(() => {
    const map = {} as Record<CashboxType, Record<CurrencyCode, CurrencyBalanceSummary>>;
    for (const cb of ALL_CASHBOXES) {
      const code = CASHBOX_ACCOUNT_CODES[cb];
      const existing = allAccountsMultiCurrencyMap.get(code);
      if (existing) {
        map[cb] = existing;
      } else {
        const acc = accounts.find((a) => a.code === code);
        map[cb] = computeAccountMultiCurrencyBalances(acc, vouchers, invoices, settings, code);
      }
    }
    return map;
  }, [allAccountsMultiCurrencyMap, accounts, vouchers, invoices, settings]);

  // Instant lookup of live multi-currency balances for leaf accounts when Chart of Accounts tab is open
  const coaAccountLiveBalancesMap = useMemo(() => {
    const map = new Map<string, Record<CurrencyCode, CurrencyBalanceSummary>>();
    if (tab !== 'coa') return map;
    for (const acc of leafAccounts) {
      const hit = allAccountsMultiCurrencyMap.get(acc.code);
      if (hit) {
        map.set(acc.code, hit);
      } else {
        map.set(acc.code, computeAccountMultiCurrencyBalances(acc, vouchers, invoices, settings, acc.code));
      }
    }
    return map;
  }, [tab, leafAccounts, allAccountsMultiCurrencyMap, vouchers, invoices, settings]);

  // Compute opening-modal account balances once instead of once per currency inside render
  const openingModalAccountBalances = useMemo(() => {
    if (!openingModalAccount || openingModalCashbox) return null;
    return (
      allAccountsMultiCurrencyMap.get(openingModalAccount.code) ||
      computeAccountMultiCurrencyBalances(
        openingModalAccount,
        vouchers,
        invoices,
        settings,
        openingModalAccount.code
      )
    );
  }, [openingModalAccount, openingModalCashbox, allAccountsMultiCurrencyMap, vouchers, invoices, settings]);

  const totalCashboxesByCurrency = useMemo(() => {
    const totals: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    for (const cb of ALL_CASHBOXES) {
      const entry = cashboxMultiCurrencyMap[cb];
      if (!entry) continue;
      for (const cur of ALL_CURRENCIES) {
        totals[cur] = Number((totals[cur] + (entry[cur]?.closingBalance || 0)).toFixed(2));
      }
    }
    return totals;
  }, [cashboxMultiCurrencyMap]);

  const coaHealth = useMemo(
    () =>
      computeMissingChartAccounts({
        existingAccounts: accounts,
        vouchers,
        parties,
        settings,
      }),
    [accounts, vouchers, parties, settings]
  );

  interface HierarchicalAccountNode {
    account: Account;
    depth: number;
    childCount: number;
    hasMissingParent: boolean;
    rolledUpBalance: number;
  }

  const groupedAccounts = useMemo(() => {
    const groups: Record<AccountType, Account[]> = {
      asset: [],
      liability: [],
      equity: [],
      revenue: [],
      expense: [],
    };
    for (const acc of accounts) {
      if (groups[acc.type]) {
        groups[acc.type].push(acc);
      }
    }
    for (const k of Object.keys(groups) as AccountType[]) {
      groups[k].sort((a, b) => compareAccountCodesNatural(a.code, b.code));
    }
    return groups;
  }, [accounts]);

  const hierarchicalAccountsByType = useMemo(() => {
    const allCodes = new Set(accounts.map((a) => a.code));
    const result: Record<AccountType, HierarchicalAccountNode[]> = {
      asset: [],
      liability: [],
      equity: [],
      revenue: [],
      expense: [],
    };

    for (const typeKey of Object.keys(groupedAccounts) as AccountType[]) {
      const sectionList = groupedAccounts[typeKey];
      const byCode = new Map(sectionList.map((a) => [a.code, a]));
      const childrenMap = new Map<string, Account[]>();
      const roots: Account[] = [];

      for (const acc of sectionList) {
        const pCode = String(acc.parentCode || '').trim();
        if (pCode && pCode !== acc.code && byCode.has(pCode)) {
          const list = childrenMap.get(pCode) || [];
          list.push(acc);
          childrenMap.set(pCode, list);
        } else {
          roots.push(acc);
        }
      }

      const computeSubtreeBalance = (code: string, trail = new Set<string>()): number => {
        if (trail.has(code)) return 0;
        const acc = byCode.get(code);
        if (!acc) return 0;
        const kids = childrenMap.get(code) || [];
        if (kids.length === 0) return Number(acc.balance) || 0;
        const nextTrail = new Set(trail);
        nextTrail.add(code);
        const kidsSum = kids.reduce((s, k) => s + computeSubtreeBalance(k.code, nextTrail), 0);
        return Number(((acc.isGroup ? 0 : Number(acc.balance) || 0) + kidsSum).toFixed(2));
      };

      const visited = new Set<string>();
      const walk = (acc: Account, depth: number) => {
        if (visited.has(acc.id)) return;
        visited.add(acc.id);
        const pCode = String(acc.parentCode || '').trim();
        const kids = (childrenMap.get(acc.code) || []).sort((a, b) =>
          compareAccountCodesNatural(a.code, b.code)
        );
        result[typeKey].push({
          account: acc,
          depth,
          childCount: kids.length,
          hasMissingParent: Boolean(pCode && !allCodes.has(pCode)),
          rolledUpBalance: computeSubtreeBalance(acc.code),
        });
        for (const kid of kids) {
          walk(kid, depth + 1);
        }
      };

      for (const root of roots.sort((a, b) => compareAccountCodesNatural(a.code, b.code))) {
        walk(root, 0);
      }
      // Safety pass for any disconnected cyclic nodes
      for (const acc of sectionList) {
        if (!visited.has(acc.id)) {
          walk(acc, 0);
        }
      }
    }

    return result;
  }, [accounts, groupedAccounts]);

  // Unified searchable options covering ALL Cashboxes + ALL Accounts across the entire Chart of Accounts
  const allAccountsSearchOptions = useMemo(() => {
    const cashboxCodeSet = new Set<string>(Object.values(CASHBOX_ACCOUNT_CODES));
    const seenCodes = new Set<string>();
    const options: {
      value: string;
      label: string;
      subLabel?: string;
      meta?: string;
      keywords?: string;
    }[] = [];

    // 1. All 9 standard cashboxes & wallets first
    for (const cb of ALL_CASHBOXES) {
      const code = CASHBOX_ACCOUNT_CODES[cb];
      const acc = accounts.find((a) => a.code === code);
      const labelName = acc?.name || CASHBOX_LABELS[cb];
      const curMap = cashboxMultiCurrencyMap[cb];
      const baseBal = acc?.balance ?? curMap?.[settings.baseCurrency || 'YER']?.closingBalance ?? 0;
      seenCodes.add(code);
      options.push({
        value: code,
        label: `${code} — ${labelName}`,
        subLabel: 'صناديق ومحافظ وصرافة',
        meta: formatMoney(baseBal, cb === 'main' ? 'YER' : settings.baseCurrency),
        keywords: `${code} ${labelName} ${CASHBOX_LABELS[cb]} صندوق محفظة صرافة`,
      });
    }

    // 2. All remaining Chart of Accounts leaf accounts (plus missing standard leaf definitions)
    const mergedNonCashbox: Array<{
      code: string;
      name: string;
      type: AccountType;
      balance: number;
      currency: CurrencyCode;
    }> = [];

    for (const acc of leafAccounts) {
      if (cashboxCodeSet.has(acc.code) || seenCodes.has(acc.code)) continue;
      seenCodes.add(acc.code);
      mergedNonCashbox.push({
        code: acc.code,
        name: acc.name,
        type: acc.type,
        balance: acc.balance,
        currency: acc.currency || settings.baseCurrency || 'YER',
      });
    }

    for (const std of STANDARD_CHART_ACCOUNTS) {
      if (std.isGroup || cashboxCodeSet.has(std.code) || seenCodes.has(std.code)) continue;
      seenCodes.add(std.code);
      mergedNonCashbox.push({
        code: std.code,
        name: std.name,
        type: std.type,
        balance: 0,
        currency: settings.baseCurrency || 'YER',
      });
    }

    mergedNonCashbox.sort((a, b) => compareAccountCodesNatural(a.code, b.code));
    for (const item of mergedNonCashbox) {
      const typeLabel = ACCOUNT_TYPE_LABELS[item.type] || item.type;
      options.push({
        value: item.code,
        label: `${item.code} — ${item.name}`,
        subLabel: typeLabel,
        meta: formatMoney(item.balance, item.currency),
        keywords: `${item.code} ${item.name} ${typeLabel}`,
      });
    }

    return options;
  }, [accounts, leafAccounts, cashboxMultiCurrencyMap, settings.baseCurrency]);

  // Unified searchable entities for Universal Transfer (ANY Cashbox + ANY Chart Account + ANY Customer/Supplier)
  const universalTransferOptions = useMemo(() => {
    const cashboxCodeSet = new Set<string>(Object.values(CASHBOX_ACCOUNT_CODES));
    const baseCur = settings.baseCurrency || 'YER';
    const items: {
      value: string;
      group: 'cashboxes' | 'parties' | 'accounts';
      label: string;
      subLabel?: string;
      meta?: string;
      keywords?: string;
    }[] = [];

    // 1. Cashboxes & Wallets
    for (const opt of allAccountsSearchOptions) {
      if (cashboxCodeSet.has(opt.value)) {
        items.push({
          value: `acc:${opt.value}`,
          group: 'cashboxes',
          label: opt.label,
          subLabel: 'صندوق / محفظة / صرافة',
          meta: opt.meta,
          keywords: `${opt.keywords || ''} صندوق محفظة حساب`,
        });
      }
    }

    // 2. Customers & Suppliers (Parties)
    for (const p of parties) {
      const pTypeLabel =
        p.partyType === 'supplier' ? 'مورد' : p.partyType === 'both' ? 'عميل ومورد' : 'عميل';
      const bal = Number(p.balance || 0);
      const balStatus = bal > 0.009 ? 'عليه' : bal < -0.009 ? 'له' : '';
      items.push({
        value: `party:${p.id}`,
        group: 'parties',
        label: p.name,
        subLabel: p.phone ? `${pTypeLabel} · ${p.phone}` : pTypeLabel,
        meta: `${formatMoney(Math.abs(bal), baseCur)}${balStatus ? ` ${balStatus}` : ''}`,
        keywords: `${p.name} ${p.phone || ''} ${pTypeLabel} ${p.category || ''} عميل مورد طرف`,
      });
    }

    // 3. Remaining Chart of Accounts leaf nodes (Expenses, Revenues, Capital, Banks, Partners, etc.)
    for (const opt of allAccountsSearchOptions) {
      if (!cashboxCodeSet.has(opt.value)) {
        items.push({
          value: `acc:${opt.value}`,
          group: 'accounts',
          label: opt.label,
          subLabel: opt.subLabel || 'حساب محاسبي',
          meta: opt.meta,
          keywords: `${opt.keywords || ''} حساب شجرة`,
        });
      }
    }

    return items;
  }, [allAccountsSearchOptions, parties, settings.baseCurrency]);

  const filteredUniversalTransferOptions = useMemo(() => {
    if (transferScopeFilter === 'all') return universalTransferOptions;
    return universalTransferOptions.filter((opt) => opt.group === transferScopeFilter);
  }, [universalTransferOptions, transferScopeFilter]);

  const today = todayISO();
  const countryCode = settings.whatsappCountryCode || '967';

  const partyDebtStatementMap = useMemo(
    () =>
      sharedPartyMultiCurrencyMap ??
      computeAllPartiesMultiCurrencyMap(parties, invoices, vouchers, settings, {
        includeDetails: false,
      }),
    [sharedPartyMultiCurrencyMap, parties, invoices, vouchers, settings]
  );

  const dueAndOverdueDebts = useMemo(() => {
    return parties
      .filter((p) => {
        if (!p || (p as { isDeleted?: boolean }).isDeleted === true || p.partyType === 'supplier') {
          return false;
        }
        const stmt = partyDebtStatementMap.get(p.id);
        if (stmt) {
          return stmt.currencySummaries.some((s) => Number(s.closingBalance) > 0.01);
        }
        return p.balance > 0;
      })
      .sort((a, b) => {
        const aOverdue = a.nextReminderDate && a.nextReminderDate < today ? 2 : a.nextReminderDate === today ? 1 : 0;
        const bOverdue = b.nextReminderDate && b.nextReminderDate < today ? 2 : b.nextReminderDate === today ? 1 : 0;
        if (aOverdue !== bOverdue) return bOverdue - aOverdue;
        const aStmt = partyDebtStatementMap.get(a.id);
        const bStmt = partyDebtStatementMap.get(b.id);
        const aBase = aStmt ? aStmt.currencySummaries.find((s) => s.currency === settings.baseCurrency)?.closingBalance || 0 : a.balance;
        const bBase = bStmt ? bStmt.currencySummaries.find((s) => s.currency === settings.baseCurrency)?.closingBalance || 0 : b.balance;
        return bBase - aBase;
      });
  }, [parties, partyDebtStatementMap, settings.baseCurrency, today]);

  const receivableDebtByCurrency = useMemo(() => {
    const totals: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    for (const p of dueAndOverdueDebts) {
      const stmt = partyDebtStatementMap.get(p.id);
      if (stmt) {
        for (const s of stmt.currencySummaries) {
          if (Number(s.closingBalance) > 0.01) {
            totals[s.currency] = fromCents(toCents(totals[s.currency]) + toCents(s.closingBalance));
          }
        }
      } else if (p.balance > 0) {
        const baseCur = settings.baseCurrency || 'YER';
        totals[baseCur] = fromCents(toCents(totals[baseCur]) + toCents(p.balance));
      }
    }
    return totals;
  }, [dueAndOverdueDebts, partyDebtStatementMap, settings.baseCurrency]);

  const overdueDebtsCount = useMemo(
    () =>
      dueAndOverdueDebts.filter(
        (p) => p.debtReminderEnabled && p.nextReminderDate && p.nextReminderDate <= today
      ).length,
    [dueAndOverdueDebts, today]
  );

  const debouncedVoucherSearch = useDebouncedValue(voucherSearch, 180);
  const initialVoucherPageSize =
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 40 : 80;
  const [visibleVouchersCount, setVisibleVouchersCount] = useState<number>(initialVoucherPageSize);

  useEffect(() => {
    setVisibleVouchersCount(initialVoucherPageSize);
  }, [
    debouncedVoucherSearch,
    voucherTypeFilter,
    voucherCashboxFilter,
    voucherDateFilter,
    voucherCustomDate,
    initialVoucherPageSize,
  ]);

  const filteredVouchers = useMemo(() => {
    const q = debouncedVoucherSearch.trim().toLowerCase();
    const monthPrefix = today.slice(0, 7);
    return vouchers.filter((v) => {
      if (!v || v.isDeleted === true || v.status === 'reversed') return false;
      if (voucherTypeFilter === 'transfer') {
        if (v.sourceRef !== 'TRANSFER') return false;
      } else if (voucherTypeFilter !== 'all') {
        if (v.sourceRef === 'TRANSFER' || v.voucherType !== voucherTypeFilter) return false;
      }
      if (voucherCashboxFilter !== 'all' && v.cashbox !== voucherCashboxFilter) {
        return false;
      }
      if (voucherDateFilter === 'today' && v.date !== today) return false;
      if (voucherDateFilter === 'month' && !(v.date || '').startsWith(monthPrefix)) return false;
      if (voucherDateFilter === 'custom' && voucherCustomDate && v.date !== voucherCustomDate) {
        return false;
      }
      if (q) {
        const hay = [
          v.voucherNo,
          v.originalNo,
          v.description,
          v.partyName,
          v.partyPhone,
          v.recordedBy,
          CASHBOX_LABELS[v.cashbox],
          ...(v.lines || []).map(
            (l) =>
              `${l.accountCode} ${l.accountName} ${l.partyName || ''} ${l.memo || ''} ${l.note || ''}`
          ),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) =>
      compareDocsNewestFirst(
        { date: a.date, createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.voucherNo },
        { date: b.date, createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.voucherNo }
      )
    );
  }, [
    vouchers,
    debouncedVoucherSearch,
    voucherTypeFilter,
    voucherCashboxFilter,
    voucherDateFilter,
    voucherCustomDate,
    today,
  ]);

  const vouchersScrollRef = useRef<HTMLDivElement | null>(null);
  const virtualVouchers = useVirtualWindow({
    itemCount: filteredVouchers.length,
    estimatedRowHeight: 168,
    overscan: 8,
    scrollContainerRef: vouchersScrollRef,
  });

  const voucherListStats = useMemo(() => {
    const baseCur = settings.baseCurrency || 'YER';
    let receiptTotalBase = 0;
    let paymentTotalBase = 0;
    let receiptCount = 0;
    let paymentCount = 0;
    let journalCount = 0;
    let transferCount = 0;

    for (const v of filteredVouchers) {
      if (v.sourceRef === 'TRANSFER') {
        transferCount += 1;
        continue;
      }
      const { rates } = getEffectiveRatesForDate(settings, v.date || today);
      const cur = v.currency || baseCur;
      const rawAmt =
        typeof v.nativeAmount === 'number' && v.nativeAmount > 0 ? v.nativeAmount : v.totalAmount;
      const effectiveRate =
        Number(v.exchangeRateAtTime) > 0
          ? Number(v.exchangeRateAtTime)
          : Number((v as { exchangeRate?: number }).exchangeRate) > 0
          ? Number((v as { exchangeRate?: number }).exchangeRate)
          : Number(rates[cur]) || 1;
      const amtBase =
        cur === baseCur ? Number(rawAmt) || 0 : convertToBase(Number(rawAmt) || 0, effectiveRate);

      if (v.voucherType === 'receipt') {
        receiptCount += 1;
        receiptTotalBase += amtBase;
      } else if (v.voucherType === 'payment') {
        paymentCount += 1;
        paymentTotalBase += amtBase;
      } else {
        journalCount += 1;
      }
    }

    return {
      receiptTotalBase: Number(receiptTotalBase.toFixed(2)),
      paymentTotalBase: Number(paymentTotalBase.toFixed(2)),
      netBase: Number((receiptTotalBase - paymentTotalBase).toFixed(2)),
      receiptCount,
      paymentCount,
      journalCount,
      transferCount,
    };
  }, [filteredVouchers, settings, today]);

  const openQuickReceiptForDebtor = (p: Party) => {
    const baseCur = settings.baseCurrency || 'YER';
    const stmt = partyDebtStatementMap.get(p.id);
    const nonZeroSummaries = (stmt?.currencySummaries || []).filter(
      (s) => Number(s.closingBalance) > 0.01
    );
    const baseSummary = nonZeroSummaries.find((s) => s.currency === baseCur);
    const primarySummary = baseSummary || nonZeroSummaries[0];
    const receiptCur: CurrencyCode = primarySummary ? primarySummary.currency : baseCur;
    const rawBal = primarySummary
      ? Math.abs(Number(primarySummary.closingBalance) || 0)
      : Math.abs(Number(p.balance) || 0);
    const bal = Number(rawBal.toFixed(2));
    const cbAmt = computeCrossCurrencyConverted(bal, receiptCur, DEFAULT_CASHBOX_CURRENCY, today);
    setEditingVoucher(null);
    setVoucherType('receipt');
    setVDate(today);
    setCashbox('main');
    setVCurrency(receiptCur);
    setVCashboxCurrency(DEFAULT_CASHBOX_CURRENCY);
    setPartyPhone(p.phone || getDefaultPhonePrefix(countryCode));
    setDescription(`تحصيل دين مستحق من العميل ${p.name}`);
    setVoucherRows([
      {
        id: makeDraftRowId('vr'),
        partyId: p.id,
        accountCode: p.accountCode || '1201',
        currency: receiptCur,
        amount: bal,
        cashboxCurrency: DEFAULT_CASHBOX_CURRENCY,
        cashboxAmount: cbAmt,
        cashboxAmountManual: false,
        memo: `تحصيل من ${p.name}`,
        note: `تحصيل من ${p.name}`,
      },
    ]);
    setAutoSendWhatsapp(
      canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendVouchers ?? true)
    );
    setTab('vouchers');
    setVouchersMode('create');
  };

  const openEditVoucherModal = (v: Voucher) => {
    const baseCur = settings.baseCurrency || 'YER';
    setEditingVoucher(v);
    setVoucherType(v.voucherType);
    setVDate(v.date || todayISO());
    setCashbox(v.cashbox || 'main');
    const topMatchedParty = v.partyName
      ? parties.find((p) => String(p.name || '').trim() === String(v.partyName || '').trim())
      : undefined;
    setPartyPhone(v.partyPhone || topMatchedParty?.phone || '');
    setDescription(v.description || '');
    const cashCode = getCashboxAccountCode(v.cashbox || 'main');

    if (v.voucherType === 'receipt' || v.voucherType === 'payment') {
      const enrichedVLines = enrichVoucherLinesWithParties(v, parties);
      const cashLines = enrichedVLines.filter((l) =>
        v.voucherType === 'receipt'
          ? l.debit > 0 && l.accountCode === cashCode
          : l.credit > 0 && l.accountCode === cashCode
      );
      const counterLines = enrichedVLines.filter((l) =>
        v.voucherType === 'receipt'
          ? l.credit > 0 && l.accountCode !== cashCode
          : l.debit > 0 && l.accountCode !== cashCode
      );

      const reconstructed: VoucherRowDraft[] = [];
      const isMainCashbox = (v.cashbox || 'main') === 'main';
      if (counterLines.length > 0) {
        counterLines.forEach((cLine, idx) => {
          const matchedCash = cashLines[idx] || cashLines[0];
          const partyCur = cLine.currency || v.currency || baseCur;
          const cbCur: CurrencyCode = isMainCashbox ? 'YER' : matchedCash?.currency || partyCur;
          const baseSide = v.voucherType === 'receipt' ? Number(cLine.credit) || 0 : Number(cLine.debit) || 0;
          const partyAmt =
            typeof cLine.nativeAmount === 'number' && cLine.nativeAmount > 0
              ? cLine.nativeAmount
              : counterLines.length === 1
              ? Number(v.totalAmount) || baseSide
              : baseSide;
          const cbAmt = isMainCashbox
            ? matchedCash &&
              matchedCash.currency === 'YER' &&
              typeof matchedCash.nativeAmount === 'number' &&
              matchedCash.nativeAmount > 0 &&
              cashLines.length === counterLines.length
              ? matchedCash.nativeAmount
              : baseCur === 'YER' && baseSide > 0
              ? baseSide
              : computeCrossCurrencyConverted(partyAmt, partyCur, 'YER', v.date || todayISO())
            : matchedCash && typeof matchedCash.nativeAmount === 'number' && matchedCash.nativeAmount > 0
            ? cashLines.length === counterLines.length
              ? matchedCash.nativeAmount
              : computeCrossCurrencyConverted(partyAmt, partyCur, cbCur, v.date || todayISO())
            : partyAmt;
          const rowParty = cLine.partyId
            ? parties.find((p) => p.id === cLine.partyId)
            : cLine.partyName
            ? parties.find((p) => String(p.name || '').trim() === String(cLine.partyName || '').trim())
            : counterLines.length === 1
            ? topMatchedParty
            : undefined;
          reconstructed.push({
            id: makeDraftRowId('vr'),
            partyId: rowParty?.id || '',
            accountCode: cLine.accountCode || (v.voucherType === 'payment' ? '2101' : '1201'),
            currency: partyCur,
            amount: Number(partyAmt.toFixed(2)),
            cashboxCurrency: cbCur,
            cashboxAmount: Number(cbAmt.toFixed(2)),
            cashboxAmountManual: cbCur !== partyCur,
            memo: cLine.memo && cLine.memo !== rowParty?.name ? cLine.memo : '',
            note:
              String(cLine.note || '').trim() ||
              (cLine.memo && cLine.memo !== rowParty?.name ? cLine.memo : ''),
          });
        });
      }

      if (reconstructed.length === 0) {
        reconstructed.push(
          makeEmptyVoucherRow(
            v.voucherType,
            v.currency || baseCur,
            isMainCashbox ? 'YER' : v.currency || baseCur
          )
        );
      }
      setVCurrency(reconstructed[0].currency);
      setVCashboxCurrency(isMainCashbox ? 'YER' : reconstructed[0].cashboxCurrency);
      setVoucherRows(reconstructed);
    } else {
      const reconstructedJournal: JournalRowDraft[] = (v.lines || []).map((l) => {
        const hasNative = typeof l.nativeAmount === 'number' && l.nativeAmount > 0;
        const lCur = l.currency || (hasNative ? v.currency || baseCur : baseCur);
        const rowParty = l.partyId
          ? parties.find((p) => p.id === l.partyId)
          : l.partyName
          ? parties.find((p) => String(p.name || '').trim() === String(l.partyName || '').trim())
          : undefined;
        const debitVal = l.debit > 0 ? (hasNative ? l.nativeAmount! : l.debit) : 0;
        const creditVal = l.credit > 0 ? (hasNative ? l.nativeAmount! : l.credit) : 0;
        return {
          id: makeDraftRowId('jr'),
          partyId: rowParty?.id || '',
          accountCode: l.accountCode || '1201',
          currency: lCur,
          debit: Number(debitVal.toFixed(2)),
          credit: Number(creditVal.toFixed(2)),
          memo: l.memo || '',
          note: String(l.note || '').trim() || l.memo || '',
        };
      });
      setVCurrency(reconstructedJournal[0]?.currency || v.currency || baseCur);
      setJournalRows(
        reconstructedJournal.length >= 2
          ? reconstructedJournal
          : [
              makeEmptyJournalRow(v.currency || baseCur, '5202'),
              makeEmptyJournalRow(v.currency || baseCur, '1101'),
            ]
      );
    }

    setAutoSendWhatsapp(false);
    setTab('vouchers');
    setVouchersMode('create');
  };

  useEffect(() => {
    if (!openVoucherAction?.voucher || !openVoucherAction.nonce) return;
    openEditVoucherModal(openVoucherAction.voucher);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openVoucherAction?.nonce]);

  const openOpeningBalanceModal = (cb: CashboxType) => {
    if (!isManager) return;
    const summaryMap = cashboxMultiCurrencyMap[cb];
    setOpeningModalAccount(null);
    setOpeningModalCashbox(cb);
    setOpeningMultiValues({
      YER: String(summaryMap?.YER?.openingBalance ?? 0),
      SAR: String(summaryMap?.SAR?.openingBalance ?? 0),
      USD: String(summaryMap?.USD?.openingBalance ?? 0),
    });
    setOpeningCurrency(cb === 'main' ? 'YER' : settings.baseCurrency || 'YER');
    setOpeningDate(todayISO());
    setOpeningMode('multi_currency_opening');
    setOpeningAmount(0);
    setOpeningVoucherSign('positive');
    setOpeningNote(`رصيد افتتاحي — ${CASHBOX_LABELS[cb]}`);
  };

  const openAccountOpeningBalanceModal = (acc: Account) => {
    if (!isManager) return;
    const summaryMap = computeAccountMultiCurrencyBalances(acc, vouchers, invoices, settings, acc.code);
    setOpeningModalCashbox(null);
    setOpeningModalAccount(acc);
    setOpeningMultiValues({
      YER: String(summaryMap.YER.openingBalance ?? 0),
      SAR: String(summaryMap.SAR.openingBalance ?? 0),
      USD: String(summaryMap.USD.openingBalance ?? 0),
    });
    setOpeningMode('multi_currency_opening');
    setOpeningNote(`تعديل الرصيد الافتتاحي — ${acc.name}`);
  };

  const openTransferModalForCashbox = (fromCb?: CashboxType) => {
    const fromCode = fromCb ? CASHBOX_ACCOUNT_CODES[fromCb] : '1101';
    const toCode = fromCode === '1104' ? '1101' : '1104';
    setTransferScopeFilter('all');
    setTransferDate(todayISO());
    setTransferCurrency(settings.baseCurrency || 'YER');
    setTransferAmount(0);
    setTransferFee(0);
    setTransferFromKey(`acc:${fromCode}`);
    setTransferToKey(`acc:${toCode}`);
    setTransferNote('');
    setTransferWaPhone(
      settings.whatsappFallbackPhone ||
        settings.companyPhone ||
        getDefaultPhonePrefix(settings.whatsappCountryCode)
    );
    setTransferWaPhone2('');
    setTransferSendWa(true);
    setTransferSendCopyOwner(false);
    setTransferModal(true);
  };

  const handleSelectTransferSide = (side: 'from' | 'to', nextKey: string) => {
    if (side === 'from') {
      setTransferFromKey(nextKey);
      if (nextKey.startsWith('party:')) {
        const p = parties.find((x) => x.id === nextKey.slice(6));
        if (p?.phone) setTransferWaPhone(p.phone);
      }
    } else {
      setTransferToKey(nextKey);
      if (nextKey.startsWith('party:')) {
        const p = parties.find((x) => x.id === nextKey.slice(6));
        if (p?.phone) {
          if (transferFromKey.startsWith('party:')) {
            setTransferWaPhone2(p.phone);
          } else {
            setTransferWaPhone(p.phone);
          }
        }
      }
    }
  };

  const dispatchTransferWhatsApp = async (
    phones: string[],
    message: string,
    voucherId: string
  ) => {
    const uniquePhones = Array.from(
      new Set(
        phones
          .map((p) => cleanPhoneForSave(p, countryCode))
          .filter((p) => p.length > 0)
      )
    );
    if (uniquePhones.length === 0) {
      setOperationFeedback({
        kind: 'warning',
        text: 'تم تنفيذ التحويل بنجاح، لكن لم يُحدد رقم واتساب لإرسال الإشعار.',
      });
      return;
    }

    const approvedTransferWa = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'إشعار تحويل عبر واتساب',
      title: `هل تريد إرسال إشعار التحويل عبر واتساب (${uniquePhones.length})؟`,
      recipientLabel: uniquePhones.join(' ، '),
      recipientPhone: uniquePhones.length === 1 ? uniquePhones[0] : undefined,
      recipientCount: uniquePhones.length,
      recipientsPreview: uniquePhones,
      previewText: message,
      isAutomatic: false,
    });
    if (!approvedTransferWa) {
      setOperationFeedback({
        kind: 'warning',
        text: 'تم تنفيذ التحويل بنجاح، وتم إلغاء إرسال إشعار واتساب بناءً على اختيارك.',
      });
      return;
    }

    let bg = getCachedBackgroundWaStatus();
    if (!bg.connected) {
      bg = await fetchBackgroundWaStatus();
    }

    if (bg.connected || bg.hasSavedSession) {
      let sentCount = 0;
      const failed: string[] = [];
      for (const ph of uniquePhones) {
        const res = await sendBackgroundWaMessage(ph, message, countryCode, { skipConfirm: true });
        if (res.ok) {
          sentCount += 1;
        } else {
          failed.push(ph);
        }
      }
      if (sentCount > 0 && onMarkVoucherWhatsappSent) {
        await onMarkVoucherWhatsappSent(voucherId, uniquePhones[0]);
      }
      if (failed.length === 0) {
        setOperationFeedback({
          kind: 'success',
          text: `تم تنفيذ التحويل وإرسال إشعار واتساب تلقائياً بالخلفية إلى (${uniquePhones.join(' ، ')}) ✓`,
        });
      } else {
        setOperationFeedback({
          kind: 'warning',
          text: `تم تنفيذ التحويل (أُرسل إلى ${sentCount}، وتعذر الإرسال إلى: ${failed.join('، ')})`,
        });
      }
      return;
    }

    if (getStrictBackgroundWaOnly()) {
      setOperationFeedback({
        kind: 'warning',
        text: 'تم تنفيذ التحويل ✓ — وضع الإرسال الصامت مفعّل والربط غير متصل حالياً، اربط واتساب من قسم تحصيل الديون أو أرسل يدوياً من زر واتساب.',
      });
      return;
    }

    openInstalledWhatsAppApp(uniquePhones[0], message, countryCode);
    if (onMarkVoucherWhatsappSent) {
      await onMarkVoucherWhatsappSent(voucherId, uniquePhones[0]);
    }
    setOperationFeedback({
      kind: 'success',
      text: `تم تنفيذ التحويل وفتح إشعار واتساب إلى ${uniquePhones[0]} ✓`,
    });
  };

  const handleSubmitOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isManager) return;
    if (!openingModalCashbox && !openingModalAccount) return;

    const parseSigned = (raw: string): number => {
      const n = Number(String(raw ?? '').replace(/,/g, '').trim());
      return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
    };

    if (openingModalAccount && onSetAccountOpeningBalances) {
      setOpeningSaving(true);
      try {
        const isMainCashAcc = openingModalAccount.code === '1101' || openingModalAccount.code === '1102';
        const openingBalances: Record<CurrencyCode, number> = {
          YER: parseSigned(openingMultiValues.YER),
          SAR: isMainCashAcc ? 0 : parseSigned(openingMultiValues.SAR),
          USD: isMainCashAcc ? 0 : parseSigned(openingMultiValues.USD),
        };
        const ok = await onSetAccountOpeningBalances({
          accountCode: openingModalAccount.code,
          openingBalances,
          fallbackName: openingModalAccount.name,
          fallbackParentCode: openingModalAccount.parentCode,
          fallbackType: openingModalAccount.type,
          note: openingNote.trim() || undefined,
        });
        if (ok) {
          setOperationFeedback({
            kind: 'success',
            text: isMainCashAcc
              ? `تم حفظ الرصيد الافتتاحي لحساب «${openingModalAccount.name}» بالريال اليمني فقط بنجاح ✓`
              : `تم حفظ الرصيد الافتتاحي للحساب «${openingModalAccount.name}» بجميع العملات بنجاح ✓`,
          });
          setOpeningModalAccount(null);
        }
      } finally {
        setOpeningSaving(false);
      }
      return;
    }

    if (!openingModalCashbox || !onSetCashboxOpeningBalance) return;
    if (openingMode === 'opening_voucher' && Math.abs(Number(openingAmount) || 0) <= 0) return;

    setOpeningSaving(true);
    try {
      const isMainCb = openingModalCashbox === 'main';
      if (openingMode === 'multi_currency_opening') {
        const openingBalances: Record<CurrencyCode, number> = {
          YER: parseSigned(openingMultiValues.YER),
          SAR: isMainCb ? 0 : parseSigned(openingMultiValues.SAR),
          USD: isMainCb ? 0 : parseSigned(openingMultiValues.USD),
        };
        const ok = await onSetCashboxOpeningBalance({
          cashbox: openingModalCashbox,
          openingBalances,
          mode: 'multi_currency_opening',
          note: openingNote.trim() || undefined,
        });
        if (ok) {
          setOperationFeedback({
            kind: 'success',
            text: isMainCb
              ? `تم تحديث الرصيد الافتتاحي لصندوق «${CASHBOX_LABELS[openingModalCashbox]}» بالريال اليمني فقط بنجاح ✓`
              : `تم تحديث الرصيد الافتتاحي لصندوق «${CASHBOX_LABELS[openingModalCashbox]}» بجميع العملات (موجب/سالب) بنجاح ✓`,
          });
          setOpeningModalCashbox(null);
        }
      } else {
        const absVal = Math.abs(Number(openingAmount) || 0);
        const signedAmt = openingVoucherSign === 'negative' ? -absVal : absVal;
        const ok = await onSetCashboxOpeningBalance({
          cashbox: openingModalCashbox,
          amount: signedAmt,
          currency: isMainCb ? 'YER' : openingCurrency,
          date: openingDate,
          mode: 'opening_voucher',
          note: openingNote.trim() || undefined,
        });
        if (ok) {
          setOperationFeedback({
            kind: 'success',
            text: `تم ترحيل القيد الافتتاحي (${signedAmt < 0 ? 'سالب / دائن' : 'موجب / مدين'}) لصندوق «${CASHBOX_LABELS[openingModalCashbox]}» بنجاح ✓`,
          });
          setOpeningModalCashbox(null);
        }
      }
    } finally {
      setOpeningSaving(false);
    }
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onTransferBetweenAccounts || transferSaving || transferSubmitLockRef.current) return;
    const amt = Number(transferAmount) || 0;
    if (amt <= 0) return;

    if (!transferFromKey || !transferToKey) {
      setOperationFeedback({
        kind: 'warning',
        text: 'يرجى اختيار الطرف أو الحساب المحوَّل منه والطرف أو الحساب المحوَّل إليه.',
      });
      return;
    }
    if (transferFromKey === transferToKey) {
      setOperationFeedback({
        kind: 'warning',
        text: 'لا يمكن التحويل من وإلى نفس الحساب أو الطرف.',
      });
      return;
    }

    const fromIsParty = transferFromKey.startsWith('party:');
    const toIsParty = transferToKey.startsWith('party:');
    const fromPartyId = fromIsParty ? transferFromKey.slice(6) : undefined;
    const toPartyId = toIsParty ? transferToKey.slice(6) : undefined;
    const fromAccountCode = !fromIsParty && transferFromKey.startsWith('acc:') ? transferFromKey.slice(4) : '';
    const toAccountCode = !toIsParty && transferToKey.startsWith('acc:') ? transferToKey.slice(4) : '';
    const resolvedMode: 'accounts' | 'parties' | 'mixed' | 'universal' =
      fromIsParty && toIsParty
        ? 'parties'
        : !fromIsParty && !toIsParty
        ? 'accounts'
        : 'mixed';

    transferSubmitLockRef.current = true;
    setTransferSaving(true);
    try {
      const primaryPhoneClean = cleanPhoneForSave(transferWaPhone, countryCode);
      const feeNum = Math.max(0, Number(transferFee) || 0);
      const res = await onTransferBetweenAccounts({
        mode: resolvedMode,
        date: transferDate,
        currency: transferCurrency,
        amount: amt,
        fee: feeNum,
        fromAccountCode,
        toAccountCode,
        fromPartyId,
        toPartyId,
        note: transferNote.trim() || undefined,
        whatsappPhone: primaryPhoneClean || undefined,
      });
      if (res) {
        setTransferModal(false);
        setTransferAmount(0);
        setTransferFee(0);
        setTransferNote('');

        if (transferSendWa) {
          const waMsg = buildAccountTransferWhatsAppMessage(
            {
              voucherNo: res.voucher.voucherNo,
              date: res.voucher.date,
              fromLabel: res.fromLabel,
              toLabel: res.toLabel,
              amount: amt,
              currency: transferCurrency,
              baseAmount: res.baseAmount,
              fee: feeNum,
              description: res.voucher.description,
              recordedBy: res.voucher.recordedBy,
            },
            settings
          );
          const recipients: string[] = [];
          if (primaryPhoneClean) recipients.push(primaryPhoneClean);
          if (transferWaPhone2.trim()) {
            recipients.push(transferWaPhone2.trim());
          }
          if (transferSendCopyOwner) {
            const ownerPh = settings.whatsappFallbackPhone || settings.companyPhone || '';
            if (ownerPh) recipients.push(ownerPh);
          }
          await dispatchTransferWhatsApp(recipients, waMsg, res.voucher.id);
        } else {
          setOperationFeedback({
            kind: 'success',
            text: `تم ترحيل قيد التحويل رقم ${res.voucher.voucherNo} (${res.fromLabel} ← ${res.toLabel}) بنجاح ✓`,
          });
        }
      }
    } finally {
      transferSubmitLockRef.current = false;
      setTransferSaving(false);
    }
  };

  const handleConfirmDeleteVoucher = async () => {
    if (!pendingDeleteVoucher || !onDeleteVoucher) return;
    setDeletingVoucher(true);
    try {
      const deletedNo = pendingDeleteVoucher.voucherNo;
      await onDeleteVoucher(pendingDeleteVoucher);
      setPendingDeleteVoucher(null);
      setOperationFeedback({
        kind: 'success',
        text: `تم حذف السند رقم ${deletedNo} وعكس أثره المحاسبي بنجاح ✓`,
      });
    } finally {
      setDeletingVoucher(false);
    }
  };

  // Live totals for Multi-Row Voucher Builder
  const voucherRowSummary = useMemo(() => {
    const baseCur = settings.baseCurrency || 'YER';
    const { rates } = getEffectiveRatesForDate(settings, vDate);
    const partyTotals: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const cashboxTotals: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    let totalBase = 0;
    let validCount = 0;

    for (const row of voucherRows) {
      const amt = Number(row.amount) || 0;
      if (amt <= 0) continue;
      validCount += 1;
      const effectiveCbCur: CurrencyCode = cashbox === 'main' ? 'YER' : row.cashboxCurrency;
      const isCross = effectiveCbCur !== row.currency;
      const cbAmt = isCross
        ? Number(row.cashboxAmount) ||
          computeCrossCurrencyConverted(amt, row.currency, effectiveCbCur, vDate)
        : amt;
      partyTotals[row.currency] = Number((partyTotals[row.currency] + amt).toFixed(2));
      cashboxTotals[effectiveCbCur] = Number((cashboxTotals[effectiveCbCur] + cbAmt).toFixed(2));
      const fx = row.currency === baseCur ? 1 : Number(rates[row.currency]) || 1;
      const rowBase =
        isCross && effectiveCbCur === baseCur
          ? cbAmt
          : row.currency === baseCur
          ? amt
          : convertToBase(amt, fx);
      totalBase = Number((totalBase + rowBase).toFixed(2));
    }

    return { partyTotals, cashboxTotals, totalBase, validCount };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voucherRows, cashbox, vDate, settings.baseCurrency, settings.exchangeRates]);

  // Pre-save balance impact preview & duplicate/future-date warning guard
  const preSaveVoucherGuard = useMemo(() => {
    if (vouchersMode !== 'create') return null;
    const isFuture = detectFutureDateWarning(vDate, today);
    if (voucherType !== 'receipt' && voucherType !== 'payment') {
      return isFuture ? { isFuture, duplicate: null, impact: null, overLimit: null } : null;
    }
    const activeAmt = Number(qEntryAmount) || 0;
    const activeRow =
      activeAmt > 0 && qEntryPartyId
        ? { partyId: qEntryPartyId, currency: qEntryCurrency, amount: activeAmt }
        : voucherRows.find((r) => (Number(r.amount) || 0) > 0 && r.partyId)
        ? (() => {
            const first = voucherRows.find((r) => (Number(r.amount) || 0) > 0 && r.partyId)!;
            return {
              partyId: first.partyId,
              currency: first.currency,
              amount: Number(first.amount) || 0,
            };
          })()
        : null;

    if (!activeRow) {
      return isFuture ? { isFuture, duplicate: null, impact: null, overLimit: null } : null;
    }

    const duplicate = detectDuplicateVoucherToday({
      vouchers,
      partyId: activeRow.partyId,
      voucherType,
      amount: activeRow.amount,
      currency: activeRow.currency,
      dateIso: vDate,
      excludeVoucherId: editingVoucher?.id,
    });

    const stmt = partyDebtStatementMap.get(activeRow.partyId);
    const curBal =
      stmt?.currencySummaries.find((s) => s.currency === activeRow.currency)?.closingBalance ?? 0;
    const targetParty = parties.find((p) => p.id === activeRow.partyId);
    const partyName = targetParty?.name || '';
    const computedImpact = computeBalanceImpact(curBal, voucherType, activeRow.amount);
    const impact = {
      partyName,
      currency: activeRow.currency,
      ...computedImpact,
    };
    const curLimit = targetParty
      ? resolveCurrencyCreditLimit(
          targetParty,
          activeRow.currency,
          settings.baseCurrency || 'YER'
        )
      : 0;
    const overLimit =
      curLimit > 0 && computedImpact.after > curLimit + 0.0001
        ? { limit: curLimit, after: computedImpact.after, currency: activeRow.currency }
        : null;

    return { isFuture, duplicate, impact, overLimit };
  }, [
    vouchersMode,
    voucherType,
    vDate,
    today,
    qEntryAmount,
    qEntryPartyId,
    qEntryCurrency,
    voucherRows,
    vouchers,
    editingVoucher?.id,
    partyDebtStatementMap,
    parties,
  ]);

  // Warn before closing tab if a voucher is currently open with unsaved amounts
  useEffect(() => {
    const dirty =
      vouchersMode === 'create' &&
      (voucherRowSummary.validCount > 0 || (Number(qEntryAmount) || 0) > 0);
    setUnsavedDraft('voucher', dirty ? 'سند قيد الكتابة' : null);
    return () => setUnsavedDraft('voucher', null);
  }, [vouchersMode, voucherRowSummary.validCount, qEntryAmount]);

  // Ctrl+S quick save inside Voucher Create screen
  useEffect(() => {
    if (vouchersMode !== 'create') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.code === 'KeyS')) {
        e.preventDefault();
        if (!saving) voucherFormRef.current?.requestSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vouchersMode, saving]);

  const journalSummary = useMemo(() => {
    const baseCur = settings.baseCurrency || 'YER';
    const { rates } = getEffectiveRatesForDate(settings, vDate);
    let totalDebitBase = 0;
    let totalCreditBase = 0;
    let validCount = 0;
    for (const row of journalRows) {
      const d = Number(row.debit) || 0;
      const c = Number(row.credit) || 0;
      if (d <= 0 && c <= 0) continue;
      validCount += 1;
      const fx = row.currency === baseCur ? 1 : Number(rates[row.currency]) || 1;
      if (d > 0) {
        totalDebitBase += row.currency === baseCur ? d : convertToBase(d, fx);
      }
      if (c > 0) {
        totalCreditBase += row.currency === baseCur ? c : convertToBase(c, fx);
      }
    }
    totalDebitBase = Number(totalDebitBase.toFixed(2));
    totalCreditBase = Number(totalCreditBase.toFixed(2));
    const diff = Number(Math.abs(totalDebitBase - totalCreditBase).toFixed(2));
    return {
      totalDebitBase,
      totalCreditBase,
      diff,
      isBalanced: validCount >= 2 && totalDebitBase > 0 && diff < 0.05,
      validCount,
    };
  }, [journalRows, vDate, settings]);

  const openQuickPartyModalForRow = (
    kind: 'voucher' | 'journal',
    rowId: string,
    initialQuery = ''
  ) => {
    const trimmed = initialQuery.trim();
    const digitsOnly = trimmed.replace(/[\s+\-()]/g, '');
    const looksLikePhone = Boolean(trimmed && /^\d{6,}$/.test(digitsOnly));
    setQuickPartyTarget({ kind, rowId });
    setQpName(looksLikePhone ? '' : trimmed);
    setQpType(voucherType === 'payment' ? 'supplier' : 'customer');
    setQpPhone(looksLikePhone ? trimmed : getDefaultPhonePrefix(settings.whatsappCountryCode));
    setQpCategory('عام');
    setQpOpeningAmount('');
    setQpOpeningCurrency(settings.baseCurrency || 'YER');
    setQpOpeningDir(voucherType === 'payment' ? 'credit' : 'debit');
    setQpNotes('');
    setQpError('');
    setQuickPartyOpen(true);
  };

  const openAccountModalForRow = (kind: 'voucher' | 'journal', rowId: string) => {
    setAccountModalTarget({ kind, rowId });
    applyAccountPreset(voucherType === 'payment' ? 'expense' : 'customer');
    setAccName('');
    setAccBalance(0);
    setAccCreditLimits({ YER: '0', SAR: '0', USD: '0' });
    setAccountModal(true);
  };

  const handleQuickCreatePartySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onQuickCreateParty || !qpName.trim()) return;
    setQpSaving(true);
    setQpError('');
    try {
      const cleaned = cleanPhoneForSave(qpPhone, settings.whatsappCountryCode);
      const baseCur = settings.baseCurrency || 'YER';
      const openNum = isManager ? Math.abs(Number(qpOpeningAmount) || 0) : 0;
      const signedOpen = qpOpeningDir === 'credit' ? -openNum : openNum;
      const openingBalances: Record<CurrencyCode, number> = {
        YER: qpOpeningCurrency === 'YER' ? signedOpen : 0,
        SAR: qpOpeningCurrency === 'SAR' ? signedOpen : 0,
        USD: qpOpeningCurrency === 'USD' ? signedOpen : 0,
      };
      const { rates } = getEffectiveRatesForDate(settings, vDate || todayISO());
      const fx = qpOpeningCurrency === baseCur ? 1 : Number(rates[qpOpeningCurrency]) || 1;
      const baseBal =
        signedOpen === 0
          ? 0
          : qpOpeningCurrency === baseCur
          ? signedOpen
          : convertToBase(signedOpen, fx);

      const created = await onQuickCreateParty({
        name: qpName.trim(),
        partyType: qpType,
        category: qpCategory.trim() || 'عام',
        phone: cleaned || qpPhone.trim(),
        email: '',
        address: '',
        accountCode: qpType === 'supplier' ? '2101' : '1201',
        priceTier: 'retail',
        creditLimit: 0,
        loyaltyPoints: 0,
        openingBalances,
        balance: Number(baseBal.toFixed(2)),
        notes: qpNotes.trim(),
        debtReminderEnabled: false,
        debtReminderFrequency: 'none',
        debtReminderChannel: 'whatsapp',
        debtReminderNote: '',
      });
      if (!created) {
        setQpError('تعذر حفظ العميل في السحابة. تأكد من الاتصال بالإنترنت ثم أعد المحاولة.');
        return;
      }
      if (quickPartyTarget) {
        const defaultAcc = created.accountCode || (created.partyType === 'supplier' ? '2101' : '1201');
        if (quickPartyTarget.kind === 'voucher') {
          updateVoucherRow(quickPartyTarget.rowId, (r) => ({
            ...r,
            partyId: created.id,
            accountCode: defaultAcc,
          }));
          if (
            quickPartyTarget.rowId === 'new' ||
            quickPartyTarget.rowId === qEntryEditingRowId ||
            quickPartyTarget.rowId === voucherRows[0]?.id
          ) {
            setQEntryPartyId(created.id);
            setQEntrySearch(created.name);
            setQEntryAccountCode(defaultAcc);
          }
        } else {
          updateJournalRow(quickPartyTarget.rowId, (r) => ({
            ...r,
            partyId: created.id,
            accountCode: defaultAcc,
          }));
        }
        if (created.phone) {
          setPartyPhone(created.phone);
        }
        setOperationFeedback({
          kind: 'success',
          text: `تم إنشاء حساب «${created.name}» وإضافته وتحديده تلقائياً في السند ✓`,
        });
      }
      setQuickPartyOpen(false);
      setQuickPartyTarget(null);
    } catch (err) {
      setQpError(
        err instanceof Error && err.message
          ? err.message
          : 'حدث خطأ أثناء حفظ حساب العميل — يرجى المحاولة مرة أخرى.'
      );
    } finally {
      setQpSaving(false);
    }
  };

  const triggerPrintSavedVoucher = (saved: Voucher, fallbackToPreviewModal = false) => {
    const matchedP =
      parties.find((p) => p.id === saved.partyId) ||
      (saved.partyName
        ? parties.find(
            (p) =>
              String(p.name || '').trim().toLowerCase() ===
              String(saved.partyName || '').trim().toLowerCase()
          )
        : undefined);
    const remSummary = matchedP
      ? formatPartyMultiCurrencyRemainingSummary(
          matchedP,
          invoices,
          vouchers,
          settings,
          saved
        )
      : null;
    const remLabel = remSummary
      ? `إجمالي باقي الحساب (${remSummary.direction === 'for_you' ? 'لكم' : 'عليكم'}): ${remSummary.text}`
      : undefined;
    void printVoucherThermalBixolon(saved, settings, remLabel)
      .then((res) => {
        if (!res.ok) {
          if (fallbackToPreviewModal) {
            setPreviewVoucher(saved);
            setPreviewVoucherAutoPrint(true);
          }
          setOperationFeedback({ kind: 'warning', text: res.message });
        }
      })
      .catch(() => {
        if (fallbackToPreviewModal) {
          setPreviewVoucher(saved);
          setPreviewVoucherAutoPrint(true);
        }
      });
  };

  const triggerSavePostAndPrintVoucher = () => {
    if (saving) return;
    printVoucherAfterSaveRef.current = true;
    voucherFormRef.current?.requestSubmit();
  };

  // Keyboard shortcut F11 inside Voucher Create/Edit: Save, Post & Print
  const latestVoucherKeyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  latestVoucherKeyHandlerRef.current = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== 'F11') return;
    if (tab !== 'vouchers' || vouchersMode !== 'create') return;
    if (
      quickPartyOpen ||
      accountModal ||
      Boolean(previewVoucher) ||
      Boolean(pendingDeleteVoucher) ||
      Boolean(statementConfig) ||
      pdfVoucherImportOpen ||
      Boolean(openingModalCashbox) ||
      Boolean(openingModalAccount)
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    triggerSavePostAndPrintVoucher();
  };

  useEffect(() => {
    if (tab !== 'vouchers' || vouchersMode !== 'create') return;
    const handleVoucherKeys = (e: KeyboardEvent) => {
      if (voucherFormRef.current?.closest('[aria-hidden="true"]')) return;
      latestVoucherKeyHandlerRef.current(e);
    };
    window.addEventListener('keydown', handleVoucherKeys);
    return () => window.removeEventListener('keydown', handleVoucherKeys);
  }, [tab, vouchersMode]);

  useEffect(() => {
    if (tab !== 'vouchers' || vouchersMode !== 'create') return;
    if (voucherType !== 'receipt' && voucherType !== 'payment') return;
    if (voucherFormRef.current?.closest('[aria-hidden="true"]')) return;
    if (
      quickPartyOpen ||
      accountModal ||
      Boolean(previewVoucher) ||
      Boolean(pendingDeleteVoucher) ||
      Boolean(statementConfig) ||
      pdfVoucherImportOpen ||
      Boolean(openingModalCashbox) ||
      Boolean(openingModalAccount)
    ) {
      return;
    }
    if (editingVoucher) {
      focusErpSelector('[data-voucher-field="party"]');
      return;
    }
    let cancelled = false;
    const enterCustomerField = () => {
      if (cancelled) return;
      if (partySelectRef.current) {
        partySelectRef.current.openAndFocus();
      } else {
        focusErpSelector('[data-voucher-field="party"]');
      }
    };
    const rafId = window.requestAnimationFrame(enterCustomerField);
    const timerId = window.setTimeout(enterCustomerField, 60);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [
    tab,
    vouchersMode,
    voucherType,
    editingVoucher,
    voucherFocusNonce,
    quickPartyOpen,
    accountModal,
    previewVoucher,
    pendingDeleteVoucher,
    statementConfig,
    pdfVoucherImportOpen,
    openingModalCashbox,
    openingModalAccount,
  ]);

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || voucherSubmitLockRef.current) return;
    const shouldForcePrint = printVoucherAfterSaveRef.current;
    printVoucherAfterSaveRef.current = false;
    const baseCur = settings.baseCurrency || 'YER';
    const { rates } = getEffectiveRatesForDate(settings, vDate);
    const cashCode = getCashboxAccountCode(cashbox);
    const cashName =
      accounts.find((a) => a.code === cashCode)?.name || CASHBOX_LABELS[cashbox];

    let lines: VoucherLine[] = [];
    let topCurrency: CurrencyCode = baseCur;
    let topNativeAmount = 0;
    let topPartyId: string | undefined;
    let topPartyName: string | undefined;
    let finalDescription = description.trim();

    if (voucherType === 'receipt' || voucherType === 'payment') {
      const pendingQuickAmt = Number(qEntryAmount) || 0;
      let effectiveDraftRows = voucherRows;
      if (pendingQuickAmt > 0) {
        const effCbCur: CurrencyCode = cashbox === 'main' ? 'YER' : qEntryCashboxCurrency;
        const autoCbAmt = computeCrossCurrencyConverted(
          pendingQuickAmt,
          qEntryCurrency,
          effCbCur,
          vDate
        );
        const searchClean = qEntrySearch.trim().toLowerCase();
        const resolvedParty =
          (qEntryPartyId ? parties.find((p) => p.id === qEntryPartyId) : undefined) ||
          (searchClean
            ? parties.find((p) => p.name.trim().toLowerCase() === searchClean)
            : undefined);
        const resolvedAccountCode = resolvedParty
          ? resolvedParty.accountCode ||
            (resolvedParty.partyType === 'supplier' ? '2101' : '1201')
          : qEntryAccountCode || (voucherType === 'payment' ? '2101' : '1201');
        const pendingRow: VoucherRowDraft = {
          id: qEntryEditingRowId || makeDraftRowId('vr'),
          partyId: resolvedParty ? resolvedParty.id : qEntryPartyId,
          accountCode: resolvedAccountCode,
          currency: qEntryCurrency,
          amount: Number(pendingQuickAmt.toFixed(2)),
          cashboxCurrency: effCbCur,
          cashboxAmount:
            qEntryCashboxManual && Number(qEntryCashboxAmount) > 0
              ? Number(Number(qEntryCashboxAmount).toFixed(2))
              : autoCbAmt,
          cashboxAmountManual: qEntryCashboxManual,
          memo: qEntryNote.trim() || qEntryMemo.trim() || description.trim(),
          note: qEntryNote.trim(),
        };
        if (qEntryEditingRowId) {
          effectiveDraftRows = voucherRows.map((r) =>
            r.id === qEntryEditingRowId ? pendingRow : r
          );
        } else {
          effectiveDraftRows = [
            ...voucherRows.filter((r) => (Number(r.amount) || 0) > 0 || r.partyId !== ''),
            pendingRow,
          ];
        }
      }
      const validRows = effectiveDraftRows.filter((r) => (Number(r.amount) || 0) > 0);
      if (validRows.length === 0) {
        setOperationFeedback({
          kind: 'warning',
          text: 'يرجى إدخال مبلغ أكبر من صفر في سطر واحد على الأقل قبل ترحيل السند.',
        });
        focusErpSelector('[data-voucher-field="amount"]');
        return;
      }

      const distinctCurrencies = new Set<CurrencyCode>();
      const distinctParties: Party[] = [];
      const seenPartyIds = new Set<string>();
      const autoSummaryParts: string[] = [];
      let totalNativeSum = 0;
      let totalBaseSum = 0;

      for (const row of validRows) {
        const nativeVal = Number((Number(row.amount) || 0).toFixed(2));
        const effectiveCbCur: CurrencyCode = cashbox === 'main' ? 'YER' : row.cashboxCurrency;
        const isCross = effectiveCbCur !== row.currency;
        const cashboxNativeVal = Number(
          (
            (isCross
              ? Number(row.cashboxAmount) ||
                computeCrossCurrencyConverted(nativeVal, row.currency, effectiveCbCur, vDate)
              : nativeVal) || 0
          ).toFixed(2)
        );
        if (cashboxNativeVal <= 0) continue;

        const fx = row.currency === baseCur ? 1 : Number(rates[row.currency]) || 1;
        const baseVal = Number(
          (
            isCross && effectiveCbCur === baseCur
              ? cashboxNativeVal
              : row.currency === baseCur
              ? nativeVal
              : convertToBase(nativeVal, fx)
          ).toFixed(2)
        );

        const selectedParty = row.partyId ? parties.find((p) => p.id === row.partyId) : undefined;
        if (selectedParty && !seenPartyIds.has(selectedParty.id)) {
          seenPartyIds.add(selectedParty.id);
          distinctParties.push(selectedParty);
        }
        distinctCurrencies.add(row.currency);
        totalNativeSum = fromCents(toCents(totalNativeSum) + toCents(nativeVal));
        totalBaseSum = fromCents(toCents(totalBaseSum) + toCents(baseVal));

        const counterAcc = accounts.find((a) => a.code === row.accountCode);
        const counterCashboxKey = (Object.entries(CASHBOX_ACCOUNT_CODES) as [CashboxType, string][]).find(
          ([, code]) => code === row.accountCode
        )?.[0];
        if (row.accountCode === cashCode && !selectedParty) {
          setOperationFeedback({
            kind: 'warning',
            text: `لا يمكن اختيار نفس الصندوق (${CASHBOX_LABELS[cashbox]}) في طرفي السند — اختر صندوقاً أو حساباً آخر.`,
          });
          return;
        }
        const crossTag = isCross
          ? ` [${formatMoney(nativeVal, row.currency)} ⇄ ${formatMoney(cashboxNativeVal, effectiveCbCur)}]`
          : '';
        const counterDisplayName =
          counterAcc?.name ||
          (counterCashboxKey ? CASHBOX_LABELS[counterCashboxKey] : '') ||
          row.accountCode;
        const rowLabel = selectedParty?.name || counterDisplayName;
        const isCashboxTransfer = Boolean(counterCashboxKey && !selectedParty);
        const explicitLineNote = String(row.note || '').trim();
        const trimmedRowMemo = row.memo.trim();
        const rowMemo =
          explicitLineNote && trimmedRowMemo && explicitLineNote !== trimmedRowMemo
            ? `${trimmedRowMemo} — ${explicitLineNote}`
            : explicitLineNote ||
              trimmedRowMemo ||
              (isCashboxTransfer
                ? voucherType === 'receipt'
                  ? `تحويل من ${counterDisplayName} إلى ${cashName}${crossTag}`
                  : `تحويل من ${cashName} إلى ${counterDisplayName}${crossTag}`
                : `${voucherType === 'receipt' ? 'قبض من' : 'صرف إلى'} ${rowLabel}${crossTag}`);
        autoSummaryParts.push(rowLabel);

        const cashLine: VoucherLine = {
          accountCode: cashCode,
          accountName: cashName,
          debit: voucherType === 'receipt' ? baseVal : 0,
          credit: voucherType === 'payment' ? baseVal : 0,
          currency: effectiveCbCur,
          nativeAmount: cashboxNativeVal,
          memo: `${rowMemo}${isCross && !rowMemo.includes('⇄') ? crossTag : ''}`,
          ...(explicitLineNote ? { note: explicitLineNote } : {}),
        };

        const counterLine: VoucherLine = {
          accountCode: row.accountCode,
          accountName:
            counterAcc?.name ||
            (counterCashboxKey ? CASHBOX_LABELS[counterCashboxKey] : '') ||
            (voucherType === 'payment' ? 'مصروف / مورد' : 'حساب مقابل'),
          debit: voucherType === 'payment' ? baseVal : 0,
          credit: voucherType === 'receipt' ? baseVal : 0,
          currency: row.currency,
          nativeAmount: nativeVal,
          ...(selectedParty ? { partyId: selectedParty.id, partyName: selectedParty.name } : {}),
          memo: rowMemo,
          ...(explicitLineNote ? { note: explicitLineNote } : {}),
        };

        if (voucherType === 'receipt') {
          lines.push(cashLine, counterLine);
        } else {
          lines.push(counterLine, cashLine);
        }
      }

      if (lines.length === 0) return;

      if (distinctCurrencies.size === 1) {
        topCurrency = Array.from(distinctCurrencies)[0];
        topNativeAmount = totalNativeSum;
      } else {
        topCurrency = baseCur;
        topNativeAmount = totalBaseSum;
      }

      if (distinctParties.length === 1) {
        topPartyId = distinctParties[0].id;
        topPartyName = distinctParties[0].name;
      } else if (distinctParties.length > 1) {
        const previewNames = distinctParties
          .slice(0, 2)
          .map((p) => p.name)
          .join('، ');
        topPartyName =
          distinctParties.length > 2
            ? `${previewNames} (+${distinctParties.length - 2})`
            : previewNames;
      }

      if (!finalDescription) {
        const prefix = voucherType === 'receipt' ? 'سند قبض' : 'سند صرف';
        finalDescription =
          validRows.length === 1
            ? `${prefix} — ${autoSummaryParts[0]}`
            : `${prefix} متعدد (${validRows.length} حسابات): ${autoSummaryParts.slice(0, 3).join('، ')}${
                autoSummaryParts.length > 3 ? ` (+${autoSummaryParts.length - 3})` : ''
              }`;
      }
    } else {
      // Journal or Opening multi-row balanced entry
      const validJRows = journalRows.filter(
        (r) => (Number(r.debit) || 0) > 0 || (Number(r.credit) || 0) > 0
      );
      if (validJRows.length < 2) {
        setOperationFeedback({
          kind: 'warning',
          text: 'القيد المحاسبي يتطلب سطرين على الأقل (مدين ودائن).',
        });
        return;
      }
      if (!journalSummary.isBalanced) {
        setOperationFeedback({
          kind: 'warning',
          text: `القيد غير متوازن! الفرق بين المدين والدائن: ${formatMoney(journalSummary.diff, baseCur)}`,
        });
        return;
      }

      const distinctCurrencies = new Set<CurrencyCode>();
      const journalDistinctParties: Party[] = [];
      const seenJournalParties = new Set<string>();
      let nativeDebitSum = 0;
      for (const row of validJRows) {
        const dNative = Number((Number(row.debit) || 0).toFixed(2));
        const cNative = Number((Number(row.credit) || 0).toFixed(2));
        const fx = row.currency === baseCur ? 1 : Number(rates[row.currency]) || 1;
        const dBase = dNative > 0 ? (row.currency === baseCur ? dNative : convertToBase(dNative, fx)) : 0;
        const cBase = cNative > 0 ? (row.currency === baseCur ? cNative : convertToBase(cNative, fx)) : 0;
        const acc = accounts.find((a) => a.code === row.accountCode);
        const stdAcc = !acc ? STANDARD_CHART_ACCOUNTS.find((s) => s.code === row.accountCode) : undefined;
        const cbEntry = !acc && !stdAcc
          ? (Object.entries(CASHBOX_ACCOUNT_CODES) as [CashboxType, string][]).find(
              ([, c]) => c === row.accountCode
            )?.[0]
          : undefined;
        const resolvedAccName =
          acc?.name || stdAcc?.name || (cbEntry ? CASHBOX_LABELS[cbEntry] : '') || row.accountCode;
        const selectedParty = row.partyId ? parties.find((p) => p.id === row.partyId) : undefined;
        if (selectedParty && !seenJournalParties.has(selectedParty.id)) {
          seenJournalParties.add(selectedParty.id);
          journalDistinctParties.push(selectedParty);
        }
        distinctCurrencies.add(row.currency);
        if (dNative > 0) nativeDebitSum = Number((nativeDebitSum + dNative).toFixed(2));

        const explicitJNote = String(row.note || row.memo || '').trim();
        lines.push({
          accountCode: row.accountCode,
          accountName: resolvedAccName,
          debit: Number(dBase.toFixed(2)),
          credit: Number(cBase.toFixed(2)),
          currency: row.currency,
          nativeAmount: dNative > 0 ? dNative : cNative,
          ...(selectedParty ? { partyId: selectedParty.id, partyName: selectedParty.name } : {}),
          memo: explicitJNote || finalDescription || VOUCHER_TYPE_LABELS[voucherType],
          ...(explicitJNote ? { note: explicitJNote } : {}),
        });
      }

      if (distinctCurrencies.size === 1) {
        topCurrency = Array.from(distinctCurrencies)[0];
        topNativeAmount = nativeDebitSum;
      } else {
        topCurrency = baseCur;
        topNativeAmount = journalSummary.totalDebitBase;
      }

      if (journalDistinctParties.length === 1) {
        topPartyId = journalDistinctParties[0].id;
        topPartyName = journalDistinctParties[0].name;
      } else if (journalDistinctParties.length > 1) {
        topPartyName = journalDistinctParties
          .slice(0, 2)
          .map((p) => p.name)
          .join(' ← ');
      }

      if (!finalDescription) {
        finalDescription = `${VOUCHER_TYPE_LABELS[voucherType]} (${validJRows.length} أسطر)`;
      }
    }

    const executeVoucherCommit = async () => {
      voucherSubmitLockRef.current = true;
      setSaving(true);
      try {
        const resolvedTopParty = topPartyId
          ? parties.find((p) => p.id === topPartyId)
          : undefined;
        const explicitPhone = cleanPhoneForSave(partyPhone, settings.whatsappCountryCode);
        const partyStoredPhone = cleanPhoneForSave(
          resolvedTopParty?.phone,
          settings.whatsappCountryCode
        );
        const firstPartyPhone =
          explicitPhone || partyStoredPhone || undefined;

        if (editingVoucher && onUpdateVoucher) {
        const updated = await onUpdateVoucher(editingVoucher, {
          date: vDate,
          description: finalDescription,
          cashbox,
          currency: topCurrency,
          nativeAmount: topNativeAmount,
          partyId: topPartyId,
          partyName:
            topPartyName ||
            (voucherType === 'journal'
              ? editingVoucher.partyName
              : voucherRows.length === 1
              ? editingVoucher.partyName
              : undefined),
          partyPhone: firstPartyPhone,
          lines,
        });
        if (updated) {
          resetVoucherBuilder('receipt');
          setVouchersMode('list');
          setOperationFeedback({
            kind: 'success',
            text: `تم تعديل السند رقم ${updated.voucherNo} وتحديث أرصدة الصناديق والحسابات بجميع العملات بنجاح ✓`,
          });
          if (shouldForcePrint || autoPrintOnSave) {
            triggerPrintSavedVoucher(updated, shouldForcePrint);
          }
          if (autoSendWhatsapp) {
            onWhatsAppVoucher(updated, true);
          }
        } else {
          setOperationFeedback({
            kind: 'warning',
            text: 'تعذر حفظ تعديل السند — يرجى التأكد من تسجيل الدخول والاتصال بالسحابة والمحاولة مرة أخرى.',
          });
        }
      } else {
        const created = await onCreateVoucher({
          voucherType,
          date: vDate,
          description: finalDescription,
          cashbox,
          currency: topCurrency,
          nativeAmount: topNativeAmount,
          partyId: topPartyId,
          partyName: topPartyName,
          partyPhone: firstPartyPhone,
          lines,
        });
        if (created) {
          resetVoucherBuilder(voucherType);
          setVouchersMode('list');
          setOperationFeedback({
            kind: 'success',
            text: `تم اعتماد وترحيل السند رقم ${created.voucherNo} (${lines.length / 2 >= 1 ? `${Math.max(1, Math.floor(lines.length / 2))} حساب/سطر` : ''}) بنجاح ✓`,
          });
          if (shouldForcePrint || autoPrintOnSave) {
            triggerPrintSavedVoucher(created, shouldForcePrint);
          }
          if (autoSendWhatsapp) {
            onWhatsAppVoucher(created, true);
          }
        } else {
          setOperationFeedback({
            kind: 'warning',
            text: 'لم يتم حفظ السند — تأكد من تسجيل الدخول والاتصال بالسحابة ثم أعد المحاولة.',
          });
        }
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      console.error('[AccountingView Save Voucher Error]:', err);
      setOperationFeedback({
        kind: 'warning',
        text: rawMsg.includes('permission') || rawMsg.includes('PERMISSION_DENIED')
          ? 'تعذر حفظ السند بسبب صلاحيات السحابة — يرجى إعادة المحاولة أو تحديث الصفحة.'
          : `تعذر حفظ السند: ${rawMsg.slice(0, 140) || 'خطأ غير متوقع في الاتصال بالسحابة'}`,
      });
    } finally {
      voucherSubmitLockRef.current = false;
      setSaving(false);
    }
    };

    if (allowMobileVoucherEdit) {
      setMobileDangerConfirm({
        label: editingVoucher
          ? `تعديل السند #${editingVoucher.voucherNo}`
          : VOUCHER_TYPE_LABELS[voucherType] || 'إضافة سند',
        amountText: formatMoney(topNativeAmount, topCurrency),
        partyText: topPartyName || editingVoucher?.partyName || '—',
        onConfirm: async () => {
          setMobileDangerConfirm(null);
          await executeVoucherCommit();
        },
      });
      return;
    }

    await executeVoucherCommit();
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accCode.trim() || !accName.trim()) return;
    const createdCode = accCode.replace(/[^0-9A-Za-z-]/g, '').trim();
    const createdName = accName.trim();
    if (!createdCode) {
      setAccFormError('يرجى إدخال رقم حساب صحيح (أرقام أو حروف إنجليزية).');
      return;
    }
    setAccFormError('');
    setSaving(true);
    const baseCur = settings.baseCurrency || 'YER';
    const sanitizedAccLimits = !accIsGroup
      ? sanitizeCreditLimits(
          {
            YER: Math.max(0, Number(accCreditLimits.YER) || 0),
            SAR: Math.max(0, Number(accCreditLimits.SAR) || 0),
            USD: Math.max(0, Number(accCreditLimits.USD) || 0),
          },
          undefined,
          baseCur
        )
      : undefined;
    try {
      if (editingAccount && onUpdateAccount) {
        const res = await onUpdateAccount(editingAccount.id, {
          code: createdCode,
          name: createdName,
          parentCode: accParent.trim(),
          type: accType,
          isGroup: accIsGroup,
          currency: accCurrency,
          ...(sanitizedAccLimits ? { creditLimits: sanitizedAccLimits } : {}),
        });
        if (res && !res.ok) {
          setAccFormError(res.error || 'تعذر حفظ التعديلات.');
          return;
        }
        setOperationFeedback({
          kind: 'success',
          text: `تم تعديل الحساب «${createdCode} — ${createdName}» وتحديث موقعه في الشجرة بنجاح ✓`,
        });
      } else {
        const dup = accounts.find((a) => a.code === createdCode);
        if (dup) {
          setAccFormError(`رقم الحساب (${createdCode}) موجود مسبقاً باسم «${dup.name}».`);
          return;
        }
        await onCreateAccount({
          code: createdCode,
          name: createdName,
          parentCode: accParent.trim(),
          type: accType,
          isGroup: accIsGroup,
          balance: isManager && !accIsGroup ? Number(accBalance) || 0 : 0,
          ...(sanitizedAccLimits ? { creditLimits: sanitizedAccLimits } : {}),
        });
        // If created under Customers (1201) or Suppliers (2101) and toggle is on, also register in Parties list
        const isCustomerPreset = !accIsGroup && accType === 'asset' && accParent.trim().startsWith('1201');
        const isSupplierPreset = !accIsGroup && accType === 'liability' && accParent.trim().startsWith('2101');
        if (accAlsoCreateParty && onQuickCreateParty && (isCustomerPreset || isSupplierPreset)) {
          const alreadyExists = parties.some(
            (p) => (p.name || '').trim().toLowerCase() === createdName.toLowerCase()
          );
          if (!alreadyExists) {
            await onQuickCreateParty({
              name: createdName,
              partyType: isSupplierPreset ? 'supplier' : 'customer',
              category: 'عام',
              phone: cleanPhoneForSave(accPartyPhone, settings.whatsappCountryCode) || '',
              accountCode: createdCode,
              priceTier: 'retail',
              creditLimit: sanitizedAccLimits?.[baseCur] || 0,
              ...(sanitizedAccLimits ? { creditLimits: sanitizedAccLimits } : {}),
              loyaltyPoints: 0,
              balance: isManager ? Number(accBalance) || 0 : 0,
              openingBalances: isManager
                ? {
                    YER: settings.baseCurrency === 'YER' ? Number(accBalance) || 0 : 0,
                    SAR: settings.baseCurrency === 'SAR' ? Number(accBalance) || 0 : 0,
                    USD: settings.baseCurrency === 'USD' ? Number(accBalance) || 0 : 0,
                  }
                : { YER: 0, SAR: 0, USD: 0 },
              notes: '',
            });
          }
        }
        if (accountModalTarget && !accIsGroup) {
          if (accountModalTarget.kind === 'voucher') {
            updateVoucherRow(accountModalTarget.rowId, (r) => ({
              ...r,
              accountCode: createdCode,
            }));
          } else {
            updateJournalRow(accountModalTarget.rowId, (r) => ({
              ...r,
              accountCode: createdCode,
            }));
          }
          setOperationFeedback({
            kind: 'success',
            text: `تم إنشاء الحساب «${createdCode} — ${createdName}» واختياره في سطر السند ✓`,
          });
        } else {
          setOperationFeedback({
            kind: 'success',
            text: `تم إنشاء الحساب «${createdCode} — ${createdName}» وإضافته إلى الشجرة بنجاح ✓`,
          });
        }
      }
      setAccountModal(false);
      setEditingAccount(null);
      setAccountModalTarget(null);
      setAccCode('');
      setAccName('');
      setAccPartyPhone('');
      setAccBalance(0);
      setAccCreditLimits({ YER: '0', SAR: '0', USD: '0' });
      setAccFormError('');
    } finally {
      setSaving(false);
    }
  };

  const hideTopChromeForVouchers =
    tab === 'vouchers' && (voucherExpandedView || vouchersMode === 'create');

  const msCurrencyShortLabel = (cur: CurrencyCode): string =>
    cur === 'YER' ? 'محلي' : cur === 'SAR' ? 'سعودي' : 'دولار';

  const msFormatDateDMY = (iso: string): string => {
    const parts = String(iso || '').split('-');
    if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
    return iso || todayISO();
  };

  const nextVoucherDisplayNo = useMemo(() => {
    if (editingVoucher?.voucherNo) return editingVoucher.voucherNo;
    let maxNum = vouchers.length;
    for (const v of vouchers) {
      const m = String(v.voucherNo || '').match(/(\d+)\s*$/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return `رقم#${maxNum + 1}`;
  }, [editingVoucher, vouchers]);

  const qEntryCandidates = useMemo(() => {
    const q = qEntrySearch.trim().toLowerCase();
    const activeCashCode = getCashboxAccountCode(cashbox);

    // 1. Direct Cashbox / Wallet Transfer Targets (exclude currently selected top cashbox)
    const cashboxMatches = (Object.entries(CASHBOX_LABELS) as [CashboxType, string][])
      .filter(([cbKey, cbLabel]) => {
        const code = CASHBOX_ACCOUNT_CODES[cbKey];
        if (code === activeCashCode) return false;
        if (!q) return true;
        return (
          cbLabel.toLowerCase().includes(q) ||
          code.toLowerCase().includes(q) ||
          'صندوق محفظة تحويل بنك صرافة الذيب'.includes(q)
        );
      })
      .map(([cbKey, cbLabel]) => {
        const code = CASHBOX_ACCOUNT_CODES[cbKey];
        return {
          kind: 'account' as const,
          id: `cb:${cbKey}`,
          partyId: '',
          accountCode: code,
          label: cbLabel,
          subLabel: `تحويل صندوق / محفظة #${code}`,
          phone: '',
        };
      });

    const cashboxCodeSet = new Set(Object.values(CASHBOX_ACCOUNT_CODES));

    // 2. Customers & Suppliers
    const partyMatches = parties
      .filter((p) => {
        if (!q) return true;
        return (
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.phone || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 12)
      .map((p) => ({
        kind: 'party' as const,
        id: `p:${p.id}`,
        partyId: p.id,
        accountCode: p.accountCode || (p.partyType === 'supplier' ? '2101' : '1201'),
        label: p.name,
        subLabel:
          p.partyType === 'supplier'
            ? `مورد${p.phone ? ` · ${p.phone}` : ''}`
            : p.partyType === 'both'
            ? `عميل ومورد${p.phone ? ` · ${p.phone}` : ''}`
            : `عميل${p.phone ? ` · ${p.phone}` : ''}`,
        phone: p.phone || '',
      }));

    // 3. Any Other Chart of Accounts Leaf Account (always available even without typing)
    const accMatches = leafAccounts
      .filter((a) => {
        if (cashboxCodeSet.has(a.code)) return false;
        if (!q) return true;
        return (
          String(a.name || '').toLowerCase().includes(q) ||
          String(a.code || '').toLowerCase().includes(q)
        );
      })
      .slice(0, q ? 12 : 6)
      .map((a) => ({
        kind: 'account' as const,
        id: `a:${a.code}`,
        partyId: '',
        accountCode: a.code,
        label: a.name,
        subLabel: `حساب #${a.code}`,
        phone: '',
      }));

    return q
      ? [...partyMatches, ...cashboxMatches, ...accMatches]
      : [...cashboxMatches, ...partyMatches, ...accMatches];
  }, [parties, leafAccounts, qEntrySearch, cashbox]);

  const filledVoucherRows = useMemo(
    () =>
      voucherRows.filter(
        (r) =>
          (Number(r.amount) || 0) > 0 ||
          r.partyId !== '' ||
          r.memo.trim() !== '' ||
          r.note.trim() !== ''
      ),
    [voucherRows]
  );

  const openQuickEntryForNewRow = (presetPartyId = '', presetAccountCode = '', presetLabel = '') => {
    setQEntryEditingRowId(null);
    setQEntryPartyId(presetPartyId);
    setQEntryAccountCode(
      presetAccountCode || (voucherType === 'payment' ? '2101' : '1201')
    );
    if (presetLabel) setQEntrySearch(presetLabel);
    setQEntryCurrency(vCurrency);
    setQEntryAmount('');
    setQEntryCashboxCurrency(cashbox === 'main' ? 'YER' : vCashboxCurrency);
    setQEntryCashboxAmount('');
    setQEntryCashboxManual(false);
    setQEntryMemo('');
    setQEntryNote('');
    setQEntryOpen(true);
    setQEntrySuggestOpen(false);
  };

  const openQuickEntryForEditRow = (row: VoucherRowDraft) => {
    const p = row.partyId ? parties.find((x) => x.id === row.partyId) : undefined;
    const acc = accounts.find((a) => a.code === row.accountCode);
    setQEntryEditingRowId(row.id);
    setQEntryPartyId(row.partyId);
    setQEntryAccountCode(row.accountCode);
    setQEntrySearch(p?.name || acc?.name || row.accountCode);
    setQEntryCurrency(row.currency);
    setQEntryAmount(row.amount > 0 ? String(row.amount) : '');
    setQEntryCashboxCurrency(cashbox === 'main' ? 'YER' : row.cashboxCurrency);
    setQEntryCashboxAmount(row.cashboxAmount > 0 ? String(row.cashboxAmount) : '');
    setQEntryCashboxManual(row.cashboxAmountManual);
    setQEntryMemo(row.memo || '');
    setQEntryNote(row.note || row.memo || '');
    setQEntryOpen(true);
    setQEntrySuggestOpen(false);
  };

  const handleCommitQuickEntryRow = () => {
    const amt = Number(qEntryAmount) || 0;
    if (amt <= 0) {
      setOperationFeedback({
        kind: 'warning',
        text: 'يرجى إدخال مبلغ أكبر من صفر قبل إضافة القيد.',
      });
      return;
    }
    const effCbCur: CurrencyCode = cashbox === 'main' ? 'YER' : qEntryCashboxCurrency;
    const autoCbAmt = computeCrossCurrencyConverted(amt, qEntryCurrency, effCbCur, vDate);
    const finalCbAmt =
      qEntryCashboxManual && Number(qEntryCashboxAmount) > 0
        ? Number(Number(qEntryCashboxAmount).toFixed(2))
        : autoCbAmt;

    const searchClean = qEntrySearch.trim().toLowerCase();
    const resolvedParty =
      (qEntryPartyId ? parties.find((p) => p.id === qEntryPartyId) : undefined) ||
      (searchClean
        ? parties.find((p) => p.name.trim().toLowerCase() === searchClean)
        : undefined);
    const resolvedPartyId = resolvedParty ? resolvedParty.id : qEntryPartyId;
    const resolvedAccountCode = resolvedParty
      ? resolvedParty.accountCode || (resolvedParty.partyType === 'supplier' ? '2101' : '1201')
      : qEntryAccountCode || (voucherType === 'payment' ? '2101' : '1201');

    const rowNoteClean = qEntryNote.trim();
    const committedRow: VoucherRowDraft = {
      id: qEntryEditingRowId || makeDraftRowId('vr'),
      partyId: resolvedPartyId,
      accountCode: resolvedAccountCode,
      currency: qEntryCurrency,
      amount: Number(amt.toFixed(2)),
      cashboxCurrency: effCbCur,
      cashboxAmount: finalCbAmt,
      cashboxAmountManual: qEntryCashboxManual,
      memo: rowNoteClean || qEntryMemo.trim(),
      note: rowNoteClean,
    };

    if (qEntryEditingRowId) {
      setVoucherRows((prev) =>
        prev.map((r) => (r.id === qEntryEditingRowId ? committedRow : r))
      );
    } else {
      setVoucherRows((prev) => {
        const cleaned = prev.filter(
          (r) =>
            (Number(r.amount) || 0) > 0 ||
            r.partyId !== '' ||
            r.memo.trim() !== '' ||
            r.note.trim() !== ''
        );
        return [...cleaned, committedRow];
      });
    }

    if (resolvedPartyId) {
      const p = parties.find((x) => x.id === resolvedPartyId);
      if (p?.phone) setPartyPhone(p.phone);
    }

    setQEntryEditingRowId(null);
    setQEntryPartyId('');
    setQEntryAccountCode(voucherType === 'payment' ? '2101' : '1201');
    setQEntrySearch('');
    setQEntryAmount('');
    setQEntryCashboxAmount('');
    setQEntryCashboxManual(false);
    setQEntryMemo('');
    setQEntryNote('');
    setQEntryOpen(true);
    setQEntrySuggestOpen(false);
  };

  return (
    <div className={hideTopChromeForVouchers ? 'space-y-3' : 'space-y-4'}>
      {!hideTopChromeForVouchers && (
        <>
          <div className="amh-card border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F0CF65]">
                دليل الحسابات والسندات والقيود اليومية
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                شجرة الحسابات المحاسبية · سندات القبض والدفع المتعددة والقيود اليومية والترحيل الآلي المتوازن
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await downloadTableReportPdf(
                    {
                      title: 'سجل السندات والقيود المحاسبية',
                      subtitle: `إجمالي السندات: ${filteredVouchers.length}`,
                      filename: `سجل-السندات-والقيود-${todayISO()}.pdf`,
                      orientation: 'landscape',
                      columns: [
                        { label: 'رقم السند', width: 1.2, align: 'center', mono: true },
                        { label: 'التاريخ', width: 1.0, align: 'center', mono: true },
                        { label: 'النوع', width: 1.0, align: 'center' },
                        { label: 'البيان', width: 2.8, align: 'right', tone: 'bold' },
                        { label: 'العملة', width: 0.7, align: 'center', mono: true },
                        { label: 'المبلغ', width: 1.2, align: 'left', mono: true, tone: 'bold' },
                      ],
                      rows: filteredVouchers.slice(0, 800).map((v) => {
                        const displayAmt =
                          typeof v.nativeAmount === 'number' && v.nativeAmount > 0
                            ? v.nativeAmount
                            : v.totalAmount;
                        const displayCur = v.currency || settings.baseCurrency;
                        return [
                          v.voucherNo,
                          v.date,
                          VOUCHER_TYPE_LABELS[v.voucherType],
                          v.description || '',
                          displayCur,
                          formatMoney(displayAmt, displayCur),
                        ];
                      }),
                    },
                    settings
                  );
                }}
                className="h-9 px-3.5 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-xl flex items-center gap-1.5 whitespace-nowrap"
                title="تحميل سجل السندات والقيود PDF"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>تحميل PDF السندات</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setStatementConfig({
                    scope: 'all_trees',
                    detailMode: 'summary',
                  })
                }
                className="h-9 px-3.5 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5 text-[#D9B23B]" />
                <span>طباعة كشوفات الحسابات</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountModalTarget(null);
                  setEditingAccount(null);
                  applyAccountPreset('expense');
                  setAccName('');
                  setAccPartyPhone('');
                  setAccBalance(0);
                  setAccCreditLimits({ YER: '0', SAR: '0', USD: '0' });
                  setAccountModal(true);
                }}
                className="h-9 px-3.5 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#D9B23B]" />
                <span>إضافة حساب فرعي</span>
              </button>
              {onTransferBetweenAccounts && (
                <button
                  type="button"
                  onClick={() => openTransferModalForCashbox('main')}
                  className="h-9 px-3.5 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-emerald-500" />
                  <span>تحويل بين الحسابات</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPdfVoucherImportOpen(true)}
                className="h-9 px-3.5 text-xs font-bold amh-header-btn border rounded-xl flex items-center gap-1.5 whitespace-nowrap"
                title="قراءة واستيراد سندات قبض وصرف من ملفات PDF أو صور أو إكسل مع إمكانية التعديل قبل الحفظ"
              >
                <FileUp className="w-3.5 h-3.5 text-[#D9B23B]" />
                <span>استيراد من PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resetVoucherBuilder('receipt');
                  setTab('vouchers');
                  setVouchersMode('create');
                  setVoucherFocusNonce((n) => n + 1);
                }}
                className="h-9 px-4 text-xs btn-gold rounded-xl flex items-center gap-1.5 whitespace-nowrap shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>سند قبض / دفع / قيد</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                data-enter-skip="true"
                onClick={() => {
                  const activeRow =
                    voucherRows.find((r) => (Number(r.amount) || 0) <= 0) ||
                    voucherRows[voucherRows.length - 1] ||
                    voucherRows[0];
                  setCalcTarget({
                    label:
                      tab === 'vouchers' && vouchersMode === 'create'
                        ? `تعبئة إجمالي السند (${voucherType === 'payment' ? 'صرف' : 'قبض'})`
                        : 'حساب مبلغ وإدراجه مباشرة في سند جديد',
                    initialValue: activeRow?.amount || 0,
                    currencySymbol: CURRENCY_SYMBOLS[activeRow?.currency || vCurrency],
                    onApply: (val, mode) => {
                      if (tab !== 'vouchers' || vouchersMode !== 'create') {
                        setTab('vouchers');
                        setVouchersMode('create');
                      }
                      if (voucherType === 'journal') {
                        const targetJ = journalRows[0];
                        if (targetJ) {
                          updateJournalRow(targetJ.id, (r) => ({
                            ...r,
                            debit: mode === 'add' ? Number(((r.debit || 0) + val).toFixed(2)) : val,
                            credit: 0,
                          }));
                        }
                      } else if (activeRow) {
                        updateVoucherRow(activeRow.id, (r) => ({
                          ...r,
                          amount: mode === 'add' ? Number(((r.amount || 0) + val).toFixed(2)) : val,
                          cashboxAmountManual: false,
                        }));
                      }
                    },
                  });
                }}
                title="آلة حاسبة سريعة لإدراج الإجمالي في السند"
                aria-label="آلة حاسبة سريعة للسندات"
                className="h-9 w-9 amh-header-btn border rounded-xl inline-flex items-center justify-center shrink-0"
              >
                <Calculator className="w-4 h-4 text-[#D9B23B]" />
              </button>
            </div>
          </div>

          {/* Collapsible Cashboxes & Wallets Bar — Collapsed by default to maximize Vouchers area */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowCashboxesGrid((prev) => !prev)}
                className="flex items-center gap-2 text-right hover:opacity-85 transition-opacity"
              >
                <Wallet className="w-4 h-4 text-sky-700 shrink-0" />
                <span className="font-display text-xs sm:text-sm font-bold text-slate-900">
                  الصناديق والمحافظ والصرافة ({ALL_CASHBOXES.length})
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-xs font-semibold text-sky-700 inline-flex items-center gap-1 whitespace-nowrap">
                  {showCashboxesGrid ? (
                    <>
                      <span>إخفاء الشبكة لتوسيع المساحة</span>
                      <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      <span>عرض الصناديق والأرصدة الافتتاحية</span>
                      <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  )}
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {!isManager && showCashboxesGrid && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                    <Lock className="w-3 h-3" />
                    <span>تعديل الأرصدة للمدير فقط</span>
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-2.5 font-mono-num font-bold" dir="ltr">
                  <span className="text-slate-500 font-sans font-semibold text-xs" dir="rtl">
                    إجمالي السيولة:
                  </span>
                  {ALL_CURRENCIES.map((cur, idx) => {
                    const tot = totalCashboxesByCurrency[cur] || 0;
                    return (
                      <span key={cur} className="inline-flex items-center gap-2">
                        {idx > 0 && <span className="text-slate-300">/</span>}
                        <span
                          className={
                            tot < 0
                              ? 'text-red-600'
                              : cur === 'USD'
                              ? 'text-emerald-700'
                              : cur === 'SAR'
                              ? 'text-sky-700'
                              : 'text-slate-900'
                          }
                        >
                          {formatMoney(tot, cur)}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            {showCashboxesGrid && (
              <div className="px-4 pb-4 pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
                {ALL_CASHBOXES.map((cb) => {
                  const code = CASHBOX_ACCOUNT_CODES[cb];
                  const curMap = cashboxMultiCurrencyMap[cb];
                  return (
                    <div
                      key={cb}
                      className={`rounded-lg border p-2.5 flex flex-col justify-between gap-2 ${
                        cb === 'main'
                          ? 'bg-sky-50/70 border-sky-300'
                          : 'bg-slate-50/70 border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {CASHBOX_LABELS[cb]}
                          </div>
                          <div className="text-[10px] font-mono-num text-slate-500">{code}</div>
                        </div>
                        {cb === 'main' && (
                          <span className="text-[10px] font-bold text-sky-700 shrink-0">
                            افتراضي · يمني
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 bg-white/80 border border-slate-200/70 rounded-md px-2 py-1.5">
                        {(cb === 'main' ? (['YER'] as CurrencyCode[]) : ALL_CURRENCIES).map((cur) => {
                          const val = curMap?.[cur]?.closingBalance ?? 0;
                          const label =
                            cur === 'YER'
                              ? cb === 'main'
                                ? 'ريال يمني فقط'
                                : 'يمني'
                              : cur === 'SAR'
                              ? 'سعودي'
                              : 'دولار';
                          return (
                            <div
                              key={cur}
                              className="flex items-center justify-between gap-1 text-[11px]"
                            >
                              <span className="text-[10px] font-semibold text-slate-500">
                                {label}
                              </span>
                              <span
                                className={`font-mono-num font-bold ${
                                  val < 0
                                    ? 'text-red-700'
                                    : val > 0
                                    ? 'text-slate-900'
                                    : 'text-slate-400'
                                }`}
                                dir="ltr"
                              >
                                {formatMoney(val, cur)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-1 pt-1 border-t border-slate-200/70">
                        {isManager && onSetCashboxOpeningBalance && (
                          <button
                            type="button"
                            onClick={() => openOpeningBalanceModal(cb)}
                            className="flex-1 px-1.5 py-1 text-[10px] font-semibold bg-white border border-slate-300 text-slate-700 rounded hover:bg-sky-50 hover:border-sky-300 hover:text-sky-800 whitespace-nowrap"
                          >
                            رصيد افتتاحي
                          </button>
                        )}
                        {onTransferBetweenAccounts && (
                          <button
                            type="button"
                            onClick={() => openTransferModalForCashbox(cb)}
                            title={`تحويل من ${CASHBOX_LABELS[cb]}`}
                            className={`${
                              isManager && onSetCashboxOpeningBalance ? '' : 'flex-1 justify-center'
                            } px-1.5 py-1 text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 rounded hover:bg-emerald-100 inline-flex items-center gap-0.5 whitespace-nowrap`}
                          >
                            <ArrowLeftRight className="w-2.5 h-2.5" />
                            <span>تحويل</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sub-Tabs */}
          <div className="amh-seg-track amh-seg-scroll w-full lg:w-fit">
            <button
              type="button"
              onClick={() => setTab('vouchers')}
              className={`amh-seg-btn-base transition-colors ${
                tab === 'vouchers' ? 'amh-seg-btn-active' : 'amh-seg-btn'
              }`}
            >
              دفتر السندات والقيود ({vouchers.length})
            </button>
            {onRecordQuickExpense && (
              <button
                type="button"
                onClick={() => setTab('expenses')}
                className={`amh-seg-btn-base transition-colors ${
                  tab === 'expenses' ? 'amh-seg-btn-active' : 'amh-seg-btn'
                }`}
              >
                المصاريف والرواتب
              </button>
            )}
            {onSaveShareholders && (
              <button
                type="button"
                onClick={() => setTab('shareholders')}
                className={`amh-seg-btn-base transition-colors ${
                  tab === 'shareholders' ? 'amh-seg-btn-active' : 'amh-seg-btn'
                }`}
              >
                المساهمون ({(settings.shareholders || []).length})
              </button>
            )}
            {onCloseShift && canManageCashboxes && (
              <button
                type="button"
                onClick={() => setTab('shift')}
                className={`amh-seg-btn-base transition-colors ${
                  tab === 'shift' ? 'amh-seg-btn-active' : 'amh-seg-btn'
                }`}
              >
                إقفال الوردية والجرد ({shiftCloses.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('coa')}
              className={`amh-seg-btn-base transition-colors ${
                tab === 'coa' ? 'amh-seg-btn-active' : 'amh-seg-btn'
              }`}
            >
              شجرة دليل الحسابات ({accounts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('debts')}
              className={`amh-seg-btn-base transition-colors ${
                tab === 'debts' ? 'amh-seg-btn-active' : 'amh-seg-btn'
              }`}
            >
              <BellRing className="w-3.5 h-3.5 shrink-0" />
              <span>الديون المستحقة والمتأخرة ({dueAndOverdueDebts.length})</span>
            </button>
          </div>
        </>
      )}

      {operationFeedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            operationFeedback.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <span>{operationFeedback.text}</span>
          <button
            type="button"
            onClick={() => setOperationFeedback(null)}
            className="p-1 opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {tab === 'expenses' && onRecordQuickExpense && (
        <QuickExpensesPanel
          accounts={accounts}
          vouchers={vouchers}
          settings={settings}
          canDelete={canDelete}
          isSyncingNow={isSyncingNow}
          onRecordQuickExpense={onRecordQuickExpense}
          onEditVoucher={onUpdateVoucher ? openEditVoucherModal : undefined}
          onDeleteVoucher={onDeleteVoucher}
          onSaveDailyAutoExpenses={onSaveDailyAutoExpenses}
          onRunDailyAutoExpensesNow={onRunDailyAutoExpensesNow}
          onTriggerSyncNow={onTriggerSyncNow}
        />
      )}

      {tab === 'shareholders' && onSaveShareholders && (
        <ShareholdersPanel
          accounts={accounts}
          vouchers={vouchers}
          invoices={invoices}
          settings={settings}
          netProfitBase={(() => {
            const exactMap = computeAllAccountsBaseBalanceExactMap(
              accounts,
              vouchers,
              invoices,
              settings
            );
            const rev = exactSum(
              accounts
                .filter((a) => a.type === 'revenue')
                .map((a) => exactMap.get(a.code)?.expectedBaseBalance ?? 0)
            );
            const exp = exactSum(
              accounts
                .filter((a) => a.type === 'expense')
                .map((a) => exactMap.get(a.code)?.expectedBaseBalance ?? 0)
            );
            return fromCents(toCents(rev) - toCents(exp));
          })()}
          onSaveShareholders={onSaveShareholders}
          onCreateAccount={onCreateAccount}
          onOpenAccountStatement={(acc) =>
            setStatementConfig({
              scope: 'single_account',
              accountCode: acc.code,
              detailMode: 'detailed',
            })
          }
        />
      )}

      {tab === 'shift' && onCloseShift && canManageCashboxes && (
        <ShiftClosePanel
          accounts={accounts}
          vouchers={vouchers}
          invoices={invoices}
          shiftCloses={shiftCloses}
          settings={settings}
          onCloseShift={onCloseShift}
        />
      )}

      {tab === 'vouchers' && (
        <div className="space-y-4">
          {/* Unified Spacious Vouchers Workspace Toolbar (shown in Archive List mode) */}
          {vouchersMode === 'list' && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setVouchersMode('list')}
                    className="px-4 py-2 text-xs sm:text-sm font-bold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap bg-slate-900 text-white shadow-xs"
                  >
                    <FileText className="w-4 h-4" />
                    <span>سجل السندات والقيود ({vouchers.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetVoucherBuilder(voucherType === 'payment' ? 'payment' : 'receipt');
                      setVouchersMode('create');
                      setVoucherFocusNonce((n) => n + 1);
                    }}
                    className="px-4 py-2 text-xs sm:text-sm font-bold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap text-slate-600 hover:text-slate-900"
                  >
                    <Plus className="w-4 h-4" />
                    <span>إنشاء سند جديد</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      resetVoucherBuilder('receipt');
                      setVouchersMode('create');
                      setVoucherFocusNonce((n) => n + 1);
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-[#0E6BB3] text-white rounded-lg hover:bg-[#0B518C] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ArrowDownLeft className="w-3.5 h-3.5" />
                    <span>+ سند قبض</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetVoucherBuilder('payment');
                      setVouchersMode('create');
                      setVoucherFocusNonce((n) => n + 1);
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-rose-700 text-white rounded-lg hover:bg-rose-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>+ سند صرف</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetVoucherBuilder('journal');
                      setVouchersMode('create');
                      setVoucherFocusNonce((n) => n + 1);
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>+ قيد يومية</span>
                  </button>
                  {onTransferBetweenAccounts && (
                    <button
                      type="button"
                      onClick={() => openTransferModalForCashbox('main')}
                      className="px-3.5 py-2 text-xs font-bold bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg hover:bg-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>تحويل حسابات / صناديق</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPdfVoucherImportOpen(true)}
                  className="px-3.5 py-2 text-xs font-bold bg-rose-50 border border-rose-300 text-rose-800 rounded-lg hover:bg-rose-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>استيراد PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVoucherExpandedView((prev) => !prev)}
                  className="px-3.5 py-2 text-xs font-bold bg-slate-50 border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {voucherExpandedView ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>إظهار الترويسة</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>توسيع المساحة</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {vouchersMode === 'create' && (
            <form
              ref={voucherFormRef}
              onSubmit={handleCreateVoucher}
              className="amh-voucher-sheet w-full max-w-4xl mx-auto rounded-2xl overflow-hidden shadow-xl flex flex-col min-h-[calc(100dvh-145px)] sm:min-h-[calc(100dvh-130px)] relative"
            >
              {/* 1. EXECUTIVE GRAPHITE & GOLD TOP BAR */}
              <div className="amh-voucher-topbar px-3 sm:px-5 py-3 flex items-center justify-between gap-2 shrink-0 select-none relative z-30">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    tabIndex={-1}
                    data-enter-skip="true"
                    onClick={() => {
                      resetVoucherBuilder('receipt');
                      setVouchersMode('list');
                    }}
                    title="العودة إلى سجل السندات"
                    className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 active:scale-95 text-[#F4D87B] flex items-center justify-center shrink-0 transition-all"
                  >
                    <ArrowLeft className="w-5 h-5 rotate-180" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
                        {editingVoucher
                          ? `تعديل ${VOUCHER_TYPE_LABELS[voucherType]}`
                          : VOUCHER_TYPE_LABELS[voucherType]}
                      </h3>
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded-md bg-[#D9B23B]/20 border border-[#D9B23B]/45 text-[#F4D87B] font-mono-num text-xs font-extrabold shrink-0"
                      >
                        {nextVoucherDisplayNo}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#B8BEC9] truncate">
                      {CASHBOX_LABELS[cashbox]} ·{' '}
                      {msCurrencyShortLabel(cashbox === 'main' ? 'YER' : qEntryCashboxCurrency)} ·{' '}
                      {msFormatDateDMY(vDate)}
                    </p>
                  </div>
                </div>

                {/* Top Bar Actions: PDF + Gold Save + Options Menu */}
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <button
                    type="button"
                    tabIndex={-1}
                    data-enter-skip="true"
                    onClick={() => {
                      if (editingVoucher) {
                        setPreviewVoucher(editingVoucher);
                        setPreviewVoucherAutoPrint(false);
                      } else {
                        setPdfVoucherImportOpen(true);
                      }
                    }}
                    title={
                      editingVoucher
                        ? 'معاينة وطباعة السند PDF'
                        : voucherType === 'receipt'
                        ? 'استيراد سندات القبض (خانة الدائن) من PDF بالتحليل الذكي'
                        : voucherType === 'payment'
                        ? 'استيراد سندات الصرف (خانة المدين) من PDF بالتحليل الذكي'
                        : 'استيراد سندات من ملف PDF بالتحليل الذكي'
                    }
                    className="h-10 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <FileUp className="w-4 h-4 text-[#F4D87B] shrink-0" />
                    <span className="hidden sm:inline">
                      {editingVoucher
                        ? 'PDF'
                        : voucherType === 'receipt'
                        ? 'استيراد قبض PDF'
                        : voucherType === 'payment'
                        ? 'استيراد صرف PDF'
                        : 'استيراد PDF'}
                    </span>
                  </button>

                  <button
                    type="submit"
                    tabIndex={-1}
                    data-enter-skip="true"
                    disabled={
                      saving ||
                      (voucherType === 'receipt' || voucherType === 'payment'
                        ? voucherRowSummary.validCount === 0 &&
                          !(qEntryOpen && (Number(qEntryAmount) || 0) > 0)
                        : !journalSummary.isBalanced)
                    }
                    title="حفظ وترحيل السند"
                    className="h-10 px-3 sm:px-4 rounded-xl btn-gold text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 disabled:opacity-45 transition-all whitespace-nowrap"
                  >
                    <Save className="w-4 h-4 shrink-0" />
                    <span>{saving ? 'جارٍ الحفظ...' : editingVoucher ? 'تحديث' : 'حفظ'}</span>
                  </button>

                  <button
                    type="button"
                    tabIndex={-1}
                    data-enter-skip="true"
                    onClick={triggerSavePostAndPrintVoucher}
                    disabled={
                      saving ||
                      (voucherType === 'receipt' || voucherType === 'payment'
                        ? voucherRowSummary.validCount === 0 &&
                          !(qEntryOpen && (Number(qEntryAmount) || 0) > 0)
                        : !journalSummary.isBalanced)
                    }
                    title="حفظ وترحيل السند وطباعته مباشرة (اختصار F11)"
                    className="h-10 px-2.5 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-45 transition-all whitespace-nowrap"
                  >
                    <Printer className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">
                      {saving ? 'جارٍ...' : 'ترحيل وطباعة (F11)'}
                    </span>
                    <span className="sm:hidden">F11</span>
                  </button>

                  <button
                    type="button"
                    tabIndex={-1}
                    data-enter-skip="true"
                    onClick={() =>
                      setMsActivePicker((prev) => (prev === 'menu' ? 'none' : 'menu'))
                    }
                    title="خيارات إضافية للسند"
                    className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 text-white flex items-center justify-center transition-colors"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>
                </div>

                {/* 3-Dots Options Popover */}
                {msActivePicker === 'menu' && (
                  <div
                    dir="rtl"
                    className="amh-voucher-popover absolute top-16 left-3 w-72 max-w-[90vw] rounded-2xl p-3 z-50 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                      <span className="font-extrabold text-slate-900">خيارات السند والإعدادات</span>
                      <button
                        type="button"
                        onClick={() => setMsActivePicker('none')}
                        className="p-1 text-slate-500 hover:text-slate-900 rounded-lg"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMsActivePicker('none');
                          setPdfVoucherImportOpen(true);
                        }}
                        className="w-full px-3 py-2 rounded-xl text-right font-bold text-slate-800 hover:bg-slate-100 flex items-center gap-2 transition-colors"
                      >
                        <FileUp className="w-4 h-4 text-[#D9B23B]" />
                        <span>استيراد سندات من PDF / صورة</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMsActivePicker('none');
                          if (voucherType === 'journal') {
                            const targetJ = journalRows[0];
                            if (!targetJ) return;
                            setCalcTarget({
                              label: 'قيد محاسبي — السطر #1',
                              initialValue: targetJ.debit || targetJ.credit || 0,
                              currencySymbol: CURRENCY_SYMBOLS[targetJ.currency],
                              onApply: (val, mode) =>
                                updateJournalRow(targetJ.id, (r) => ({
                                  ...r,
                                  debit: mode === 'add' ? Number(((r.debit || 0) + val).toFixed(2)) : val,
                                  credit: 0,
                                })),
                            });
                          } else {
                            setQEntryOpen(true);
                            setCalcTarget({
                              label: `${voucherType === 'payment' ? 'سند صرف' : 'سند قبض'} — مبلغ القيد`,
                              initialValue: Number(qEntryAmount) || 0,
                              currencySymbol: CURRENCY_SYMBOLS[qEntryCurrency],
                              onApply: (val, mode) => {
                                const nextVal =
                                  mode === 'add'
                                    ? Number(((Number(qEntryAmount) || 0) + val).toFixed(2))
                                    : val;
                                setQEntryAmount(String(nextVal));
                                setQEntryCashboxManual(false);
                              },
                            });
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl text-right font-bold text-slate-800 hover:bg-slate-100 flex items-center gap-2 transition-colors"
                      >
                        <Calculator className="w-4 h-4 text-[#D9B23B]" />
                        <span>فتح الآلة الحاسبة</span>
                      </button>
                      {onQuickCreateParty && (
                        <button
                          type="button"
                          onClick={() => {
                            setMsActivePicker('none');
                            openQuickPartyModalForRow('voucher', voucherRows[0]?.id || 'new');
                          }}
                          className="w-full px-3 py-2 rounded-xl text-right font-bold text-slate-800 hover:bg-slate-100 flex items-center gap-2 transition-colors"
                        >
                          <UserPlus className="w-4 h-4 text-emerald-600" />
                          <span>إضافة عميل / مورد جديد</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setMsActivePicker('none');
                          openAccountModalForRow('voucher', voucherRows[0]?.id || 'new');
                        }}
                        className="w-full px-3 py-2 rounded-xl text-right font-bold text-slate-800 hover:bg-slate-100 flex items-center gap-2 transition-colors"
                      >
                        <Plus className="w-4 h-4 text-[#D9B23B]" />
                        <span>إضافة حساب جديد في الشجرة</span>
                      </button>
                    </div>

                    <div className="border-t border-slate-200 pt-2.5 space-y-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-500 mb-1">
                          رقم واتساب الإشعار ({getCountryPrefix(settings.whatsappCountryCode)})
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={partyPhone}
                          onChange={(e) => setPartyPhone(e.target.value)}
                          placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                          className="w-full h-9 px-2.5 font-mono-num text-xs border rounded-lg"
                        />
                      </div>
                      <label className="flex items-center gap-2 cursor-pointer text-slate-800 font-bold">
                        <input
                          type="checkbox"
                          checked={autoSendWhatsapp}
                          onChange={(e) => setAutoSendWhatsapp(e.target.checked)}
                          className="w-4 h-4"
                        />
                        <span>إرسال واتساب تلقائياً فور الحفظ</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer text-slate-800 font-bold">
                        <input
                          type="checkbox"
                          checked={autoPrintOnSave}
                          onChange={(e) => setAutoPrintOnSave(e.target.checked)}
                          className="w-4 h-4"
                        />
                        <span>طباعة حرارية تلقائية بعد الحفظ</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Backdrop click-catcher for open header popovers */}
              {msActivePicker !== 'none' && (
                <div
                  onClick={() => setMsActivePicker('none')}
                  className="fixed inset-0 z-20"
                />
              )}

              {allowMobileVoucherEdit && (
                <div
                  role="alert"
                  className="mx-3 sm:mx-4 mt-3 rounded-xl border-2 border-red-500 bg-gradient-to-l from-red-50 via-amber-50 to-red-50 px-3.5 py-2.5 text-red-950 shadow-sm flex items-start gap-2.5 relative z-25"
                >
                  <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div className="text-[11.5px] leading-relaxed font-bold">
                    {MOBILE_VOUCHER_DANGER_MESSAGE}
                  </div>
                </div>
              )}

              {/* 2. STRUCTURED METADATA CARD */}
              <div className="amh-voucher-card mx-3 sm:mx-4 mt-3 rounded-2xl p-3.5 sm:p-4 space-y-3 relative z-25">
                {/* Segmented Voucher Type Bar */}
                <div className="amh-seg-track grid grid-cols-3 gap-1.5 p-1 rounded-xl">
                  {(
                    [
                      { id: 'receipt' as VoucherType, label: 'سند قبض', activeClass: 'bg-emerald-600 text-white shadow-sm' },
                      { id: 'payment' as VoucherType, label: 'سند صرف', activeClass: 'bg-rose-600 text-white shadow-sm' },
                      { id: 'journal' as VoucherType, label: 'قيد يومية', activeClass: 'amh-seg-btn-active' },
                    ] as const
                  ).map((tabItem) => {
                    const isActive = voucherType === tabItem.id;
                    const disabled = Boolean(editingVoucher && editingVoucher.voucherType !== tabItem.id);
                    return (
                      <button
                        key={tabItem.id}
                        type="button"
                        tabIndex={-1}
                        data-enter-skip="true"
                        disabled={disabled}
                        onClick={() => {
                          if (editingVoucher || tabItem.id === voucherType) return;
                          if (voucherType === 'receipt' || voucherType === 'payment') {
                            voucherDraftsByTypeRef.current[voucherType] = {
                              rows: voucherRows,
                              description,
                            };
                          }
                          setVoucherType(tabItem.id);
                          if (tabItem.id === 'receipt' || tabItem.id === 'payment') {
                            const savedDraft = voucherDraftsByTypeRef.current[tabItem.id];
                            if (savedDraft && savedDraft.rows.length > 0) {
                              setVoucherRows(savedDraft.rows);
                              setDescription(savedDraft.description);
                            } else {
                              setVoucherRows([
                                makeEmptyVoucherRow(tabItem.id, vCurrency, vCashboxCurrency),
                              ]);
                              setDescription('');
                            }
                            setQEntryOpen(true);
                            setQEntryEditingRowId(null);
                            setQEntryPartyId('');
                            setQEntryAccountCode(tabItem.id === 'payment' ? '2101' : '1201');
                            setQEntryAmount('');
                            setQEntryCashboxAmount('');
                            setQEntryMemo('');
                            setQEntryNote('');
                            setVoucherFocusNonce((n) => n + 1);
                          }
                        }}
                        className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-extrabold transition-all disabled:opacity-40 whitespace-nowrap ${
                          isActive ? tabItem.activeClass : 'amh-seg-btn'
                        }`}
                      >
                        {tabItem.label}
                      </button>
                    );
                  })}
                </div>

                {/* Date & Optional General Memo Strip (Excluded from Enter sequence so Steps 1..6 stay unbroken) */}
                {voucherType === 'receipt' || voucherType === 'payment' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        تاريخ السند
                      </label>
                      <div className="amh-voucher-input h-11 rounded-xl border hover:border-[#D9B23B] flex items-stretch overflow-hidden transition-colors">
                        <label className="relative flex-1 min-w-0 px-3 flex items-center justify-between gap-2 cursor-pointer">
                          <span className="font-mono-num text-sm font-extrabold" dir="ltr">
                            {msFormatDateDMY(vDate)}
                          </span>
                          <Pin className="w-4 h-4 text-[#D9B23B] -rotate-45 shrink-0" />
                          <input
                            type="date"
                            tabIndex={-1}
                            data-enter-skip="true"
                            value={vDate}
                            onChange={(e) => setVDate(e.target.value)}
                            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                            aria-label="تاريخ السند"
                          />
                        </label>
                        <div className="amh-voucher-date-arrows flex flex-col border-r shrink-0 w-7">
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => setVDate(addDaysISO(vDate || todayISO(), 1))}
                            title="تقديم التاريخ يوماً (+1)"
                            aria-label="تقديم تاريخ السند يوماً"
                            className="flex-1 flex items-center justify-center hover:bg-amber-500/20 border-b transition-colors"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => setVDate(addDaysISO(vDate || todayISO(), -1))}
                            title="ترجيع التاريخ يوماً (-1)"
                            aria-label="ترجيع تاريخ السند يوماً"
                            className="flex-1 flex items-center justify-center hover:bg-amber-500/20 transition-colors"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="sm:col-span-7">
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        البيان العام للسند (اختياري)
                      </label>
                      <input
                        type="text"
                        data-enter-skip="true"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="اكتب البيان العام للسند (اختياري)..."
                        className="amh-voucher-input w-full h-11 px-3.5 rounded-xl border text-sm font-bold text-right"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        تاريخ القيد
                      </label>
                      <div className="amh-voucher-input h-11 rounded-xl border hover:border-[#D9B23B] flex items-stretch overflow-hidden transition-colors">
                        <label className="relative flex-1 min-w-0 px-3 flex items-center justify-between gap-2 cursor-pointer">
                          <span className="font-mono-num text-sm font-extrabold" dir="ltr">
                            {msFormatDateDMY(vDate)}
                          </span>
                          <Pin className="w-4 h-4 text-[#D9B23B] -rotate-45 shrink-0" />
                          <input
                            type="date"
                            value={vDate}
                            onChange={(e) => setVDate(e.target.value)}
                            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                            aria-label="تاريخ القيد"
                          />
                        </label>
                        <div className="amh-voucher-date-arrows flex flex-col border-r shrink-0 w-7">
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => setVDate(addDaysISO(vDate || todayISO(), 1))}
                            title="تقديم التاريخ يوماً (+1)"
                            aria-label="تقديم تاريخ القيد يوماً"
                            className="flex-1 flex items-center justify-center hover:bg-amber-500/20 border-b transition-colors"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => setVDate(addDaysISO(vDate || todayISO(), -1))}
                            title="ترجيع التاريخ يوماً (-1)"
                            aria-label="ترجيع تاريخ القيد يوماً"
                            className="flex-1 flex items-center justify-center hover:bg-amber-500/20 transition-colors"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        العملة الافتراضية للقيد
                      </label>
                      <select
                        value={vCurrency}
                        onChange={(e) => {
                          const cur = e.target.value as CurrencyCode;
                          setVCurrency(cur);
                          setQEntryCurrency(cur);
                        }}
                        className="amh-voucher-input w-full h-11 px-3 rounded-xl border text-sm font-extrabold"
                      >
                        {ALL_CURRENCIES.map((cur) => (
                          <option key={cur} value={cur}>
                            {msCurrencyShortLabel(cur)} ({CURRENCY_SYMBOLS[cur]})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        البيان العام للقيد
                      </label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="اكتب البيان العام..."
                        className="amh-voucher-input w-full h-11 px-3.5 rounded-xl border text-sm font-bold text-right"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 3. EXACT 6-STEP ENTER VOUCHER COMPOSER:
                   1. العميل -> 2. المبلغ -> 3. عملة العميل -> 4. عملة الصندوق -> 5. ملاحظات -> 6. حفظ */}
              {voucherType === 'receipt' || voucherType === 'payment' ? (
                <>
                  <div className="amh-voucher-composer mx-3 sm:mx-4 mt-3 rounded-2xl p-3.5 sm:p-4 relative z-20 space-y-3.5 text-xs">
                    {/* Crisp Sequence Hint */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                      <span className="text-[11px] font-extrabold text-[#D9B23B]">
                        مسار الإدخال السريع بمفتاح Enter
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        1. العميل ⟵ 2. المبلغ ⟵ 3. عملة العميل ⟵ 4. عملة الصندوق ⟵ 5. ملاحظات ⟵ 6. حفظ
                      </span>
                    </div>

                    {/* STEP 1: اسم العميل / المورد / الحساب */}
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                        1. اسم العميل / الطرف ({voucherType === 'receipt' ? 'الذي يُخصم منه' : 'الذي يُضاف إليه'}) *
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          {(() => {
                            const unifiedOptions = [
                              ...parties.map((p) => ({
                                value: `party:${p.id}`,
                                label: p.name,
                                subLabel: p.phone || undefined,
                                meta:
                                  p.partyType === 'supplier'
                                    ? 'مورد'
                                    : p.partyType === 'both'
                                    ? 'عميل ومورد'
                                    : 'عميل',
                                keywords: `${p.name} ${p.phone || ''} عميل مورد`,
                              })),
                              ...(Object.entries(CASHBOX_LABELS) as [CashboxType, string][])
                                .filter(([cbKey]) => cbKey !== cashbox)
                                .map(([cbKey, cbLabel]) => {
                                  const code = CASHBOX_ACCOUNT_CODES[cbKey];
                                  const dispCur: CurrencyCode =
                                    cbKey === 'main' ? 'YER' : qEntryCurrency;
                                  const bal =
                                    cashboxMultiCurrencyMap[cbKey]?.[dispCur]?.closingBalance ?? 0;
                                  return {
                                    value: `cb:${cbKey}`,
                                    label: cbLabel,
                                    subLabel: 'صندوق / محفظة (تحويل)',
                                    meta: formatMoney(bal, dispCur),
                                    keywords: `${cbLabel} ${code} صندوق محفظة تحويل جيب جوالي كريمي فلوسك صرافة الذيب`,
                                  };
                                }),
                              ...leafAccounts
                                .filter(
                                  (a) =>
                                    !Object.values(CASHBOX_ACCOUNT_CODES).includes(a.code) &&
                                    a.code !== '1201' &&
                                    a.code !== '2101'
                                )
                                .map((a) => ({
                                  value: `acc:${a.code}`,
                                  label: a.name,
                                  subLabel: `حساب (${a.code})`,
                                  meta: 'حساب',
                                  keywords: `${a.name} ${a.code}`,
                                })),
                            ];

                            const matchedCbEntry = !qEntryPartyId
                              ? (
                                  Object.entries(CASHBOX_ACCOUNT_CODES) as [
                                    CashboxType,
                                    string
                                  ][]
                                ).find(([, code]) => code === qEntryAccountCode)
                              : undefined;

                            const unifiedValue = qEntryPartyId
                              ? `party:${qEntryPartyId}`
                              : matchedCbEntry
                              ? `cb:${matchedCbEntry[0]}`
                              : qEntryAccountCode &&
                                qEntryAccountCode !== '1201' &&
                                qEntryAccountCode !== '2101'
                              ? `acc:${qEntryAccountCode}`
                              : '';

                            return (
                              <SearchableSelect
                                ref={partySelectRef}
                                options={unifiedOptions}
                                value={unifiedValue}
                                triggerDataAttr={{ 'data-voucher-field': 'party' }}
                                triggerClassName="amh-voucher-input h-11 px-3.5 rounded-xl text-sm font-bold hover:border-[#D9B23B] focus:border-[#D9B23B] focus:ring-[#D9B23B]/25"
                                onSelectAdvance={() =>
                                  focusErpSelector('[data-voucher-field="amount"]')
                                }
                                onCreateNew={
                                  onQuickCreateParty
                                    ? (q) =>
                                        openQuickPartyModalForRow(
                                          'voucher',
                                          qEntryEditingRowId || voucherRows[0]?.id || 'new',
                                          q
                                        )
                                    : undefined
                                }
                                createNewLabel={(q) =>
                                  q.trim() ? `إضافة عميل جديد: «${q.trim()}»` : 'إضافة عميل جديد'
                                }
                                onChange={(encoded) => {
                                  if (!encoded) {
                                    setQEntryPartyId('');
                                    setQEntrySearch('');
                                    setQEntryAccountCode(
                                      voucherType === 'payment' ? '2101' : '1201'
                                    );
                                    setPartyPhone(
                                      getDefaultPhonePrefix(settings.whatsappCountryCode)
                                    );
                                    return;
                                  }
                                  if (encoded.startsWith('party:')) {
                                    const pid = encoded.slice(6);
                                    const p = parties.find((x) => x.id === pid);
                                    if (!p) return;
                                    setQEntryPartyId(p.id);
                                    setQEntrySearch(p.name);
                                    setQEntryAccountCode(
                                      p.accountCode ||
                                        (p.partyType === 'supplier' ? '2101' : '1201')
                                    );
                                    setPartyPhone(
                                      p.phone ||
                                        getDefaultPhonePrefix(settings.whatsappCountryCode)
                                    );
                                    const remSummary =
                                      formatPartyMultiCurrencyRemainingSummary(
                                        p,
                                        invoices,
                                        vouchers,
                                        settings
                                      );
                                    triggerBalanceToast(
                                      p.name,
                                      remSummary?.text ||
                                        formatMoney(p.balance || 0, settings.baseCurrency),
                                      'party'
                                    );
                                    return;
                                  }
                                  if (encoded.startsWith('cb:')) {
                                    const cbKey = encoded.slice(3) as CashboxType;
                                    const cbCode = CASHBOX_ACCOUNT_CODES[cbKey];
                                    setQEntryPartyId('');
                                    setQEntryAccountCode(cbCode);
                                    setQEntrySearch(CASHBOX_LABELS[cbKey]);
                                    setPartyPhone(
                                      getDefaultPhonePrefix(settings.whatsappCountryCode)
                                    );
                                    const cbAcc = accounts.find((a) => a.code === cbCode);
                                    const cbMap = computeAccountMultiCurrencyBalances(
                                      cbAcc,
                                      vouchers,
                                      invoices,
                                      settings,
                                      cbCode
                                    );
                                    const nonZero = ALL_CURRENCIES.map((c) => {
                                      const val = cbMap[c]?.closingBalance || 0;
                                      return Math.abs(val) >= 0.01 ? formatMoney(val, c) : null;
                                    }).filter(Boolean);
                                    triggerBalanceToast(
                                      CASHBOX_LABELS[cbKey],
                                      nonZero.length > 0
                                        ? nonZero.join(' | ')
                                        : formatMoney(0, settings.baseCurrency),
                                      'account'
                                    );
                                    return;
                                  }
                                  if (encoded.startsWith('acc:')) {
                                    const code = encoded.slice(4);
                                    const acc = leafAccounts.find((a) => a.code === code);
                                    setQEntryPartyId('');
                                    setQEntryAccountCode(code);
                                    setPartyPhone(
                                      getDefaultPhonePrefix(settings.whatsappCountryCode)
                                    );
                                    if (acc) {
                                      setQEntrySearch(acc.name);
                                      const accMap = computeAccountMultiCurrencyBalances(
                                        acc,
                                        vouchers,
                                        invoices,
                                        settings,
                                        acc.code
                                      );
                                      const nonZero = ALL_CURRENCIES.map((c) => {
                                        const val = accMap[c]?.closingBalance || 0;
                                        return Math.abs(val) >= 0.01 ? formatMoney(val, c) : null;
                                      }).filter(Boolean);
                                      triggerBalanceToast(
                                        acc.name,
                                        nonZero.length > 0
                                          ? nonZero.join(' | ')
                                          : formatMoney(acc.balance || 0, acc.currency || settings.baseCurrency),
                                        'account'
                                      );
                                    }
                                  }
                                }}
                                placeholder="ابحث واختر اسم العميل أو المورد أو الحساب..."
                                emptyOptionLabel="اختر اسم العميل أو الحساب..."
                                searchPlaceholder="اكتب اسم العميل أو رقم الهاتف..."
                              />
                            );
                          })()}
                          {(() => {
                            if (qEntryPartyId) {
                              const p = parties.find((x) => x.id === qEntryPartyId);
                              if (!p) return null;
                              const remSummary = formatPartyMultiCurrencyRemainingSummary(
                                p,
                                invoices,
                                vouchers,
                                settings
                              );
                              return (
                                <div className="mt-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-[11px] font-bold flex items-center justify-between gap-2">
                                  <span>باقي حساب «{p.name}»:</span>
                                  <span className="font-mono-num" dir="ltr">
                                    {remSummary?.text || formatMoney(p.balance || 0, settings.baseCurrency)}
                                  </span>
                                </div>
                              );
                            }
                            if (qEntryAccountCode && qEntryAccountCode !== '1201' && qEntryAccountCode !== '2101') {
                              const acc = accounts.find((a) => a.code === qEntryAccountCode);
                              if (!acc) return null;
                              const accMap = computeAccountMultiCurrencyBalances(
                                acc,
                                vouchers,
                                invoices,
                                settings,
                                acc.code
                              );
                              const nonZero = ALL_CURRENCIES.map((c) => {
                                const val = accMap[c]?.closingBalance || 0;
                                return Math.abs(val) >= 0.01 ? formatMoney(val, c) : null;
                              }).filter(Boolean);
                              return (
                                <div className="mt-1 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-950 text-[11px] font-bold flex items-center justify-between gap-2">
                                  <span>رصيد حساب «{acc.name}»:</span>
                                  <span className="font-mono-num" dir="ltr">
                                    {nonZero.length > 0
                                      ? nonZero.join(' | ')
                                      : formatMoney(acc.balance || 0, acc.currency || settings.baseCurrency)}
                                  </span>
                                </div>
                              );
                            }
                            return null;
                          })()}
                        </div>
                        {onQuickCreateParty && (
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() =>
                              openQuickPartyModalForRow(
                                'voucher',
                                qEntryEditingRowId || voucherRows[0]?.id || 'new',
                                qEntryPartyId ? '' : qEntrySearch
                              )
                            }
                            title="إضافة عميل جديد"
                            aria-label="إضافة عميل جديد"
                            className="h-11 px-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-700 hover:bg-emerald-100 inline-flex items-center justify-center gap-1 shrink-0 font-extrabold text-xs whitespace-nowrap"
                          >
                            <Plus className="w-4 h-4 shrink-0" />
                            <UserPlus className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* ROW 2: STEP 2 (المبلغ) + STEP 3 (عملة العميل) */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                          2. المبلغ ({msCurrencyShortLabel(qEntryCurrency)}) *
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            data-voucher-field="amount"
                            data-enter-next='[data-voucher-field="customer-currency"]'
                            value={qEntryAmount}
                            onChange={(e) => {
                              setQEntryAmount(e.target.value);
                              setQEntryCashboxManual(false);
                              if (!qEntryOpen) setQEntryOpen(true);
                            }}
                            placeholder="0.00"
                            dir="ltr"
                            className="amh-voucher-input flex-1 h-11 px-3.5 font-mono-num text-base font-extrabold border rounded-xl focus:border-[#D9B23B]"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() =>
                              setCalcTarget({
                                label: `حاسبة مبلغ القيد (${CURRENCY_SYMBOLS[qEntryCurrency]})`,
                                initialValue: Number(qEntryAmount) || 0,
                                currencySymbol: CURRENCY_SYMBOLS[qEntryCurrency],
                                onApply: (val, mode) => {
                                  const nextVal =
                                    mode === 'add'
                                      ? Number(((Number(qEntryAmount) || 0) + val).toFixed(2))
                                      : val;
                                  setQEntryAmount(String(nextVal));
                                  setQEntryCashboxManual(false);
                                },
                              })
                            }
                            title="آلة حاسبة"
                            className="h-11 w-11 rounded-xl bg-amber-50 border border-amber-300 text-amber-700 hover:bg-amber-100 flex items-center justify-center shrink-0"
                          >
                            <Calculator className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                          3. عملة العميل
                        </label>
                        <select
                          data-voucher-field="customer-currency"
                          data-enter-next='[data-voucher-field="cashbox-currency"]'
                          value={qEntryCurrency}
                          onChange={(e) => {
                            const cur = e.target.value as CurrencyCode;
                            setQEntryCurrency(cur);
                            setVCurrency(cur);
                            setQEntryCashboxManual(false);
                            if (cashbox !== 'main') {
                              setVCashboxCurrency(cur);
                              setQEntryCashboxCurrency(cur);
                            }
                          }}
                          className="amh-voucher-input w-full h-11 px-3.5 rounded-xl border text-sm font-extrabold focus:border-[#D9B23B]"
                        >
                          {ALL_CURRENCIES.map((cur) => (
                            <option key={cur} value={cur}>
                              {msCurrencyShortLabel(cur)} ({CURRENCY_SYMBOLS[cur]})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* ROW 3: STEP 4 (عملة الصندوق) + STEP 5 (الصندوق) */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                          4. عملة الصندوق
                        </label>
                        <select
                          data-voucher-field="cashbox-currency"
                          data-enter-next='[data-voucher-field="note"]'
                          value={qEntryCashboxCurrency}
                          onChange={(e) => {
                            const cur = e.target.value as CurrencyCode;
                            setVCashboxCurrency(cur);
                            setQEntryCashboxCurrency(cur);
                            setQEntryCashboxManual(false);
                            setVoucherRows((prev) =>
                              prev.map((r) => ({
                                ...r,
                                cashboxCurrency: cur,
                                cashboxAmountManual: false,
                                cashboxAmount: computeCrossCurrencyConverted(
                                  r.amount,
                                  r.currency,
                                  cur,
                                  vDate
                                ),
                              }))
                            );
                          }}
                          className="amh-voucher-input w-full h-11 px-3.5 rounded-xl border text-sm font-extrabold focus:border-[#D9B23B]"
                        >
                          {ALL_CURRENCIES.map((cur) => (
                            <option key={cur} value={cur}>
                              {msCurrencyShortLabel(cur)} ({CURRENCY_SYMBOLS[cur]})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-extrabold text-slate-600 mb-1.5">
                          {voucherType === 'receipt'
                            ? 'الصندوق المستلم للفلوس (اختياري)'
                            : 'الصندوق الصارف للفلوس (اختياري)'}
                        </label>
                        <select
                          data-voucher-field="cashbox"
                          data-enter-skip="true"
                          data-enter-next='[data-voucher-field="note"]'
                          value={cashbox}
                          onChange={(e) => {
                            const cbKey = e.target.value as CashboxType;
                            setCashbox(cbKey);
                            const nextCbCur: CurrencyCode =
                              cbKey === 'main' ? 'YER' : qEntryCashboxCurrency || vCashboxCurrency;
                            if (cbKey === 'main') {
                              setVCashboxCurrency('YER');
                            } else {
                              setVCashboxCurrency(nextCbCur);
                              setQEntryCashboxCurrency(nextCbCur);
                            }
                            setQEntryCashboxManual(false);
                            setVoucherRows((prev) =>
                              prev.map((r) => ({
                                ...r,
                                cashboxCurrency: nextCbCur,
                                cashboxAmountManual: false,
                                cashboxAmount: computeCrossCurrencyConverted(
                                  r.amount,
                                  r.currency,
                                  nextCbCur,
                                  vDate
                                ),
                              }))
                            );
                          }}
                          className="amh-voucher-input w-full h-11 px-3.5 rounded-xl border text-sm font-extrabold focus:border-[#D9B23B]"
                        >
                          {(Object.entries(CASHBOX_LABELS) as [CashboxType, string][]).map(
                            ([cbKey, cbLabel]) => {
                              const dispCur: CurrencyCode =
                                cbKey === 'main' ? 'YER' : qEntryCashboxCurrency;
                              const bal =
                                cashboxMultiCurrencyMap[cbKey]?.[dispCur]?.closingBalance ?? 0;
                              return (
                                <option key={cbKey} value={cbKey}>
                                  {cbLabel} ({formatMoney(bal, dispCur)})
                                </option>
                              );
                            }
                          )}
                        </select>
                      </div>
                    </div>

                    {cashbox === 'main' && qEntryCashboxCurrency !== 'YER' && (
                      <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900">
                        ملاحظة: الصندوق الرئيسي يقيّد بالعملة المحلية (YER)؛ للترحيل بعملة{' '}
                        {msCurrencyShortLabel(qEntryCashboxCurrency)} اختر محفظة أو بنكاً آخر في خانة الصندوق.
                      </div>
                    )}

                    {/* Cross-Currency Automatic Cashbox Conversion Strip */}
                    {((cashbox === 'main' && qEntryCurrency !== 'YER') ||
                      (cashbox !== 'main' && qEntryCashboxCurrency !== qEntryCurrency)) &&
                      (Number(qEntryAmount) || 0) > 0 && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-amber-800">
                            المعادل في {CASHBOX_LABELS[cashbox]} (
                            {msCurrencyShortLabel(
                              cashbox === 'main' ? 'YER' : qEntryCashboxCurrency
                            )}
                            ):
                          </span>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.01"
                              dir="ltr"
                              data-enter-skip="true"
                              value={
                                qEntryCashboxManual
                                  ? qEntryCashboxAmount
                                  : String(
                                      computeCrossCurrencyConverted(
                                        Number(qEntryAmount) || 0,
                                        qEntryCurrency,
                                        cashbox === 'main' ? 'YER' : qEntryCashboxCurrency,
                                        vDate
                                      )
                                    )
                              }
                              onChange={(e) => {
                                setQEntryCashboxAmount(e.target.value);
                                setQEntryCashboxManual(true);
                              }}
                              className="w-32 h-9 px-2.5 font-mono-num font-bold text-xs border rounded-lg"
                            />
                            {qEntryCashboxManual && (
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() => setQEntryCashboxManual(false)}
                                className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-100 border border-slate-300 text-slate-800 rounded-lg"
                              >
                                تلقائي
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                    {/* STEP 5: ملاحظات */}
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                        5. ملاحظات (اختياري — تظهر في الجدول والطباعة)
                      </label>
                      <input
                        type="text"
                        data-voucher-field="note"
                        data-enter-next='[data-voucher-field="save-voucher"]'
                        value={qEntryNote}
                        onChange={(e) => setQEntryNote(e.target.value)}
                        placeholder="اكتب ملاحظة خاصة بهذا البند / العميل (اختياري)..."
                        className="amh-voucher-input w-full h-10 px-3.5 rounded-xl border text-xs sm:text-sm font-semibold text-right focus:border-[#D9B23B]"
                      />
                    </div>

                    {/* STEP 6: حفظ (+ إضافة قيد آخر / ترحيل وطباعة F11) */}
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={handleCommitQuickEntryRow}
                          disabled={!(Number(qEntryAmount) > 0)}
                          className="amh-voucher-input h-11 px-3.5 rounded-xl border font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                        >
                          <Plus className="w-4 h-4 text-[#D9B23B]" />
                          <span>
                            {qEntryEditingRowId ? 'تحديث السطر في الجدول' : '+ إضافة قيد للجدول'}
                          </span>
                        </button>

                        <button
                          type="submit"
                          data-voucher-field="save-voucher"
                          disabled={saving}
                          className="h-11 px-5 rounded-xl btn-gold font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 shadow-sm disabled:opacity-45 focus:ring-2 focus:ring-amber-400 focus:ring-offset-1 whitespace-nowrap"
                        >
                          <Save className="w-4 h-4 shrink-0" />
                          <span>
                            {saving
                              ? 'جارٍ الحفظ...'
                              : editingVoucher
                              ? '6. تحديث وحفظ'
                              : '6. حفظ'}
                          </span>
                        </button>
                      </div>

                      <button
                        type="button"
                        tabIndex={-1}
                        data-enter-skip="true"
                        data-voucher-field="post-print"
                        onClick={triggerSavePostAndPrintVoucher}
                        disabled={saving}
                        className="amh-voucher-input h-11 px-5 rounded-xl border font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 disabled:opacity-45 active:scale-98 transition-transform whitespace-nowrap"
                      >
                        <Printer className="w-4 h-4 text-[#D9B23B] shrink-0" />
                        <span>
                          {saving
                            ? 'جارٍ الترحيل والطباعة...'
                            : editingVoucher
                            ? 'تحديث وترحيل وطباعة (F11)'
                            : 'ترحيل وطباعة (F11)'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* 4. CRISP 3-COLUMN LEDGER CANVAS (الحساب | المبلغ | ملاحظة) */}
                  <div className="amh-voucher-ledger mx-3 sm:mx-4 my-3 flex-1 flex flex-col rounded-2xl border overflow-hidden">
                    <div className="amh-voucher-ledger-head grid grid-cols-[1.3fr_0.85fr_1.35fr] items-center px-3 sm:px-4 py-2.5 border-b text-xs sm:text-sm font-extrabold">
                      <div className="text-right">الحساب / الطرف</div>
                      <div className="text-center">المبلغ</div>
                      <div className="text-right pr-2">ملاحظة</div>
                    </div>

                    <div className="flex-1 min-h-[210px] sm:min-h-[270px] divide-y divide-slate-200">
                      {filledVoucherRows.length === 0 ? (
                        <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center px-6 py-8 gap-2 text-slate-500">
                          <div className="w-11 h-11 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-[#D9B23B]">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="text-sm font-bold text-slate-700">
                            لا توجد أسطر مضافة بعد في هذا السند
                          </div>
                          <p className="text-xs text-slate-500 max-w-sm">
                            ابحث عن اسم العميل أو الحساب في الشريط أعلاه أو اضغط زر «إضافة قيد» لإدخال المبلغ.
                          </p>
                        </div>
                      ) : (
                        filledVoucherRows.map((row) => {
                          const rowParty = row.partyId
                            ? parties.find((p) => p.id === row.partyId)
                            : undefined;
                          const rowAcc = accounts.find((a) => a.code === row.accountCode);
                          const displayName = rowParty?.name || rowAcc?.name || row.accountCode;
                          const effCbCur: CurrencyCode =
                            cashbox === 'main' ? 'YER' : row.cashboxCurrency;
                          const isCross = effCbCur !== row.currency;
                          return (
                            <div
                              key={row.id}
                              onClick={() => openQuickEntryForEditRow(row)}
                              className="grid grid-cols-[1.3fr_0.85fr_1.35fr] items-center gap-2 px-3 sm:px-4 py-2.5 cursor-pointer hover:bg-slate-50 transition-colors"
                            >
                              {/* الحساب */}
                              <div className="min-w-0 text-right">
                                <div className="text-sm font-extrabold text-slate-900 truncate">
                                  {displayName}
                                </div>
                                {isCross && (
                                  <div className="text-[11px] font-bold text-[#D9B23B] truncate">
                                    الصندوق: {formatMoney(row.cashboxAmount, effCbCur)}
                                  </div>
                                )}
                              </div>

                              {/* المبلغ */}
                              <div className="text-center">
                                <div
                                  dir="ltr"
                                  className="font-mono-num text-sm sm:text-base font-extrabold text-slate-900"
                                >
                                  {Number(row.amount || 0).toLocaleString('en-US', {
                                    maximumFractionDigits: 2,
                                  })}
                                </div>
                                <div className="text-[10px] font-bold text-slate-500">
                                  {msCurrencyShortLabel(row.currency)}
                                </div>
                              </div>

                              {/* ملاحظة (تحرير مباشر) + Delete */}
                              <div className="flex items-center gap-1.5 min-w-0">
                                <input
                                  type="text"
                                  value={row.note || row.memo || ''}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateVoucherRow(row.id, (r) => ({
                                      ...r,
                                      note: val,
                                      memo: val,
                                    }));
                                  }}
                                  placeholder="ملاحظة..."
                                  className="amh-voucher-input flex-1 min-w-0 h-8 px-2 text-xs font-medium border rounded-lg text-right"
                                />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setVoucherRows((prev) => {
                                      const remaining = prev.filter((x) => x.id !== row.id);
                                      return remaining.length > 0
                                        ? remaining
                                        : [makeEmptyVoucherRow(voucherType, vCurrency, vCashboxCurrency)];
                                    });
                                  }}
                                  title="حذف السطر"
                                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 shrink-0"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              ) : (
                /* Balanced Multi-Row Professional Journal Mode */
                <div className="flex-1 p-3 sm:p-4 space-y-3 flex flex-col">
                  {/* Top Journal Controls & Quick Presets */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-extrabold text-slate-900">
                        أسطر القيد المحاسبي المتوازن ({journalRows.length})
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                          journalSummary.isBalanced
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {journalSummary.isBalanced
                          ? 'متوازن ✓'
                          : journalSummary.diff > 0.005
                          ? `الفرق: ${formatMoney(journalSummary.diff, settings.baseCurrency)}`
                          : 'أدخل طرفي القيد (مدين ودائن)'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {journalSummary.diff > 0.005 && (
                        <button
                          type="button"
                          onClick={() => {
                            const baseCur = settings.baseCurrency || 'YER';
                            const { rates } = getEffectiveRatesForDate(settings, vDate);
                            const debitTotal = journalSummary.totalDebitBase;
                            const creditTotal = journalSummary.totalCreditBase;
                            const needCredit = debitTotal > creditTotal;
                            const diffBase = Math.abs(debitTotal - creditTotal);
                            setJournalRows((prev) => {
                              const emptyIdx = prev.findIndex(
                                (r) => (Number(r.debit) || 0) === 0 && (Number(r.credit) || 0) === 0
                              );
                              const targetIdx = emptyIdx >= 0 ? emptyIdx : prev.length - 1;
                              return prev.map((r, idx) => {
                                if (idx !== targetIdx) return r;
                                const fx = r.currency === baseCur ? 1 : Number(rates[r.currency]) || 1;
                                const inRowCur =
                                  r.currency === baseCur
                                    ? Number(diffBase.toFixed(2))
                                    : convertBaseToForeign(diffBase, fx);
                                return needCredit
                                  ? { ...r, debit: 0, credit: inRowCur }
                                  : { ...r, debit: inRowCur, credit: 0 };
                              });
                            });
                          }}
                          className="px-3 py-1.5 text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>موازنة الفرق تلقائياً</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setJournalRows((prev) =>
                            prev.map((r) => ({ ...r, debit: r.credit, credit: r.debit }))
                          )
                        }
                        title="تبديل عمودي المدين والدائن لكل الأسطر"
                        className="px-3 py-1.5 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl inline-flex items-center gap-1"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>عكس مدين/دائن</span>
                      </button>
                      {onTransferBetweenAccounts && (
                        <button
                          type="button"
                          onClick={() => openTransferModalForCashbox('main')}
                          className="px-3 py-1.5 text-xs font-bold bg-sky-50 border border-sky-300 text-sky-900 hover:bg-sky-100 rounded-xl inline-flex items-center gap-1"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span>تحويل سريع</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={journalRows.length >= 30}
                        onClick={() =>
                          setJournalRows((prev) => [
                            ...prev,
                            makeEmptyJournalRow(vCurrency, '1201'),
                          ])
                        }
                        className="px-3.5 py-1.5 text-xs font-extrabold btn-gold rounded-xl disabled:opacity-40 inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>إضافة سطر</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick Journal Presets */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-bold text-slate-500">قوالب سريعة:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setDescription('تحويل نقدي بين الصندوق والذيب للصرافة');
                          setJournalRows([
                            { ...makeEmptyJournalRow(vCurrency, '1103'), memo: 'وارد تحويل', note: 'وارد تحويل' },
                            { ...makeEmptyJournalRow('YER', '1101'), memo: 'صادر تحويل', note: 'صادر تحويل' },
                          ]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                      >
                        تحويل بين صندوقين
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDescription('سداد مصروف تشغيلي من الصندوق');
                          setJournalRows([
                            { ...makeEmptyJournalRow(vCurrency, '5202'), memo: 'قيد مصروف', note: 'قيد مصروف' },
                            { ...makeEmptyJournalRow('YER', '1101'), memo: 'صرف نقدي', note: 'صرف نقدي' },
                          ]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                      >
                        قيد مصروف
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDescription('قيد تسوية بين حساب عميل ومورد / طرفين');
                          setJournalRows([
                            { ...makeEmptyJournalRow(vCurrency, '2101'), memo: 'تسوية مدين (وارد/إلى)', note: 'تسوية مدين' },
                            { ...makeEmptyJournalRow(vCurrency, '1201'), memo: 'تسوية دائن (صادر/من)', note: 'تسوية دائن' },
                          ]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                      >
                        تسوية طرف ⇄ طرف
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDescription('قيد تسوية بين طرف وصندوق / حساب');
                          setJournalRows([
                            { ...makeEmptyJournalRow(vCurrency, '1201'), memo: 'مدين — الطرف/الحساب', note: 'مدين' },
                            { ...makeEmptyJournalRow('YER', '1101'), memo: 'دائن — الصندوق/الحساب', note: 'دائن' },
                          ]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                      >
                        طرف ⇄ صندوق
                      </button>
                    </div>

                  <div className="flex-1 border border-slate-200 rounded-2xl overflow-x-auto min-h-[260px] bg-white">
                    <table className="w-full text-xs sm:text-sm min-w-[820px]">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/70">
                          <th className="py-2.5 px-2.5 text-right font-extrabold min-w-[270px]">
                            الحساب المحاسبي (كل الحسابات والصناديق) / الطرف
                          </th>
                          <th className="py-2.5 px-2 text-center font-extrabold w-24">العملة</th>
                          <th className="py-2.5 px-2 text-center font-extrabold w-36">مدين (له / وارد)</th>
                          <th className="py-2.5 px-2 text-center font-extrabold w-36">دائن (عليه / صادر)</th>
                          <th className="py-2.5 px-2.5 text-right font-extrabold">البيان / ملاحظة</th>
                          <th className="py-2.5 px-2 text-center w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {journalRows.map((row) => {
                          const baseCur = settings.baseCurrency || 'YER';
                          const { rates } = getEffectiveRatesForDate(settings, vDate);
                          const fx = row.currency === baseCur ? 1 : Number(rates[row.currency]) || 1;
                          const rowBaseAmt =
                            row.debit > 0
                              ? row.currency === baseCur
                                ? row.debit
                                : convertToBase(row.debit, fx)
                              : row.credit > 0
                              ? row.currency === baseCur
                                ? row.credit
                                : convertToBase(row.credit, fx)
                              : 0;
                          const isMainCashRow = row.accountCode === '1101' || row.accountCode === '1102';

                          return (
                            <tr key={row.id} className="align-top">
                              <td className="p-2 space-y-1.5">
                                <div className="flex items-center gap-1">
                                  <div className="flex-1 min-w-0">
                                    <SearchableSelect
                                      options={allAccountsSearchOptions}
                                      value={row.accountCode}
                                      onChange={(nextCode) =>
                                        updateJournalRow(row.id, (r) => ({
                                          ...r,
                                          accountCode: nextCode || '1201',
                                        }))
                                      }
                                      onCreateNew={() => openAccountModalForRow('journal', row.id)}
                                      createNewLabel={(q) =>
                                        q.trim() ? `إضافة حساب جديد: «${q.trim()}»` : 'إضافة حساب جديد في الشجرة'
                                      }
                                      placeholder="اختر أي حساب أو صندوق..."
                                      searchPlaceholder="ابحث برقم الحساب أو الاسم..."
                                      advanceOnEnterSelect={false}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => openAccountModalForRow('journal', row.id)}
                                    title="إضافة حساب جديد في شجرة الحسابات"
                                    aria-label="إضافة حساب جديد"
                                    className="h-9 w-9 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 hover:bg-sky-100 flex items-center justify-center shrink-0"
                                  >
                                    <Plus className="w-4 h-4" />
                                  </button>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <div className="flex-1 min-w-0">
                                    <SearchableSelect
                                      options={parties.map((p) => ({
                                        value: p.id,
                                        label: p.name,
                                        subLabel:
                                          p.partyType === 'supplier'
                                            ? 'مورد'
                                            : p.partyType === 'both'
                                            ? 'عميل ومورد'
                                            : 'عميل',
                                        meta: formatMoney(p.balance, settings.baseCurrency),
                                        keywords: `${p.name} ${p.phone || ''}`,
                                      }))}
                                      value={row.partyId}
                                      onCreateNew={
                                        onQuickCreateParty
                                          ? (q) => openQuickPartyModalForRow('journal', row.id, q)
                                          : undefined
                                      }
                                      createNewLabel={(q) =>
                                        q.trim() ? `إضافة عميل جديد: «${q.trim()}»` : 'إضافة عميل جديد'
                                      }
                                      onChange={(nextId) => {
                                        const p = parties.find((x) => x.id === nextId);
                                        setPartyPhone(
                                          p?.phone ||
                                            getDefaultPhonePrefix(settings.whatsappCountryCode)
                                        );
                                        updateJournalRow(row.id, (r) => ({
                                          ...r,
                                          partyId: nextId,
                                          accountCode: p
                                            ? p.accountCode || (p.partyType === 'supplier' ? '2101' : '1201')
                                            : r.accountCode,
                                        }));
                                      }}
                                      emptyOptionLabel="ربط بطرف (عميل/مورد اختياري)..."
                                      searchPlaceholder="بحث طرف..."
                                      advanceOnEnterSelect={false}
                                    />
                                  </div>
                                  {onQuickCreateParty && (
                                    <button
                                      type="button"
                                      onClick={() => openQuickPartyModalForRow('journal', row.id)}
                                      title="إضافة عميل/مورد جديد"
                                      aria-label="إضافة عميل جديد"
                                      className="h-9 w-9 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center shrink-0"
                                    >
                                      <UserPlus className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                                {isMainCashRow && row.currency !== 'YER' && (
                                  <div className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                                    الصندوق الرئيسي بالريال اليمني — سيُحفظ بالمعادل ({formatMoney(rowBaseAmt, 'YER')})
                                  </div>
                                )}
                              </td>
                              <td className="p-2">
                                <select
                                  value={row.currency}
                                  onChange={(e) =>
                                    updateJournalRow(row.id, (r) => ({
                                      ...r,
                                      currency: e.target.value as CurrencyCode,
                                    }))
                                  }
                                  className="w-full h-9 px-1.5 border rounded-lg text-xs font-bold bg-white"
                                >
                                  {ALL_CURRENCIES.map((c) => (
                                    <option key={c} value={c}>
                                      {msCurrencyShortLabel(c)}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  dir="ltr"
                                  value={row.debit || ''}
                                  onChange={(e) =>
                                    updateJournalRow(row.id, (r) => ({
                                      ...r,
                                      debit: Number(e.target.value) || 0,
                                      credit: Number(e.target.value) > 0 ? 0 : r.credit,
                                    }))
                                  }
                                  placeholder="0"
                                  className="w-full h-9 px-2 font-mono-num font-bold border rounded-lg text-center text-emerald-700"
                                />
                                {row.debit > 0 && row.currency !== baseCur && (
                                  <div className="text-[10px] font-mono-num text-slate-500 text-center mt-1" dir="ltr">
                                    ≈ {formatMoney(rowBaseAmt, baseCur)}
                                  </div>
                                )}
                              </td>
                              <td className="p-2">
                                <input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  dir="ltr"
                                  value={row.credit || ''}
                                  onChange={(e) =>
                                    updateJournalRow(row.id, (r) => ({
                                      ...r,
                                      credit: Number(e.target.value) || 0,
                                      debit: Number(e.target.value) > 0 ? 0 : r.debit,
                                    }))
                                  }
                                  placeholder="0"
                                  className="w-full h-9 px-2 font-mono-num font-bold border rounded-lg text-center text-slate-900"
                                />
                                {row.credit > 0 && row.currency !== baseCur && (
                                  <div className="text-[10px] font-mono-num text-slate-500 text-center mt-1" dir="ltr">
                                    ≈ {formatMoney(rowBaseAmt, baseCur)}
                                  </div>
                                )}
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  value={row.note || row.memo}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateJournalRow(row.id, (r) => ({
                                      ...r,
                                      note: val,
                                      memo: val,
                                    }));
                                  }}
                                  placeholder="ملاحظة السطر..."
                                  className="w-full h-9 px-2 border rounded-lg text-xs"
                                />
                              </td>
                              <td className="p-2 text-center">
                                <button
                                  type="button"
                                  disabled={journalRows.length <= 2}
                                  onClick={() =>
                                    setJournalRows((prev) =>
                                      prev.length <= 2 ? prev : prev.filter((x) => x.id !== row.id)
                                    )
                                  }
                                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg disabled:opacity-30"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 5. PINNED EXECUTIVE BOTTOM TOTAL BAR */}
              <div className="amh-voucher-totalbar px-4 pt-3 pb-24 lg:pb-3 mt-auto shrink-0 space-y-2">
                {preSaveVoucherGuard &&
                  (preSaveVoucherGuard.isFuture ||
                    preSaveVoucherGuard.duplicate ||
                    preSaveVoucherGuard.impact) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      {preSaveVoucherGuard.impact && (
                        <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10">
                          <span className="text-slate-400 font-bold truncate max-w-[140px]">
                            {preSaveVoucherGuard.impact.partyName}:
                          </span>
                          <span className="font-mono-num font-bold text-slate-300" dir="ltr">
                            {formatMoney(
                              Math.abs(preSaveVoucherGuard.impact.before),
                              preSaveVoucherGuard.impact.currency
                            )}
                            {preSaveVoucherGuard.impact.before > 0.009
                              ? ' عليه'
                              : preSaveVoucherGuard.impact.before < -0.009
                              ? ' له'
                              : ''}
                          </span>
                          <span className="text-[#D9B23B] font-bold">←</span>
                          <span
                            className={`font-mono-num font-extrabold ${
                              preSaveVoucherGuard.impact.after > 0.009
                                ? 'text-rose-400'
                                : preSaveVoucherGuard.impact.after < -0.009
                                ? 'text-emerald-400'
                                : 'text-slate-300'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(
                              Math.abs(preSaveVoucherGuard.impact.after),
                              preSaveVoucherGuard.impact.currency
                            )}
                            {preSaveVoucherGuard.impact.after > 0.009
                              ? ' عليه'
                              : preSaveVoucherGuard.impact.after < -0.009
                              ? ' له'
                              : ' مسدد'}
                          </span>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {preSaveVoucherGuard.duplicate && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/45 text-amber-200 font-bold">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              تنبيه تكرار: يوجد سند بنفس المبلغ اليوم ({preSaveVoucherGuard.duplicate.voucherNo})
                            </span>
                          </span>
                        )}
                        {preSaveVoucherGuard.overLimit && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/50 text-rose-200 font-bold">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              تنبيه: سيتجاوز سقف {preSaveVoucherGuard.overLimit.currency} (
                              {formatMoney(
                                preSaveVoucherGuard.overLimit.limit,
                                preSaveVoucherGuard.overLimit.currency
                              )}
                              )
                            </span>
                          </span>
                        )}
                        {preSaveVoucherGuard.isFuture && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/45 text-amber-200 font-bold">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>تاريخ السند مستقبلي ({vDate})</span>
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                {voucherType === 'receipt' || voucherType === 'payment' ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-extrabold text-slate-500">المجموع:</span>
                      <div className="font-mono-num text-lg sm:text-xl font-extrabold text-[#D9B23B]">
                        {ALL_CURRENCIES.filter((c) => voucherRowSummary.partyTotals[c] > 0).length ===
                        0 ? (
                          <span>0</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2" dir="ltr">
                            {ALL_CURRENCIES.filter((c) => voucherRowSummary.partyTotals[c] > 0).map(
                              (c, idx) => (
                                <span key={c} className="inline-flex items-center gap-1">
                                  {idx > 0 && <span className="text-slate-400">+</span>}
                                  <span>
                                    {voucherRowSummary.partyTotals[c].toLocaleString('en-US', {
                                      maximumFractionDigits: 2,
                                    })}{' '}
                                    {CURRENCY_SYMBOLS[c]}
                                  </span>
                                </span>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        disabled={
                          saving ||
                          (voucherRowSummary.validCount === 0 &&
                            !(qEntryOpen && (Number(qEntryAmount) || 0) > 0))
                        }
                        className="h-10 px-5 rounded-xl btn-gold text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 disabled:opacity-45"
                      >
                        <Save className="w-4 h-4" />
                        <span>
                          {saving ? 'جارٍ الحفظ...' : editingVoucher ? 'تحديث السند' : 'حفظ وترحيل السند'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={triggerSavePostAndPrintVoucher}
                        disabled={
                          saving ||
                          (voucherRowSummary.validCount === 0 &&
                            !(qEntryOpen && (Number(qEntryAmount) || 0) > 0))
                        }
                        title="حفظ وترحيل السند وطباعته مباشرة (اختصار F11)"
                        className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 disabled:opacity-45 transition-colors"
                      >
                        <Printer className="w-4 h-4" />
                        <span>
                          {saving
                            ? 'جارٍ...'
                            : editingVoucher
                            ? 'تحديث وطباعة (F11)'
                            : 'حفظ وترحيل وطباعة (F11)'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                    <div className="flex items-center gap-4 font-bold text-slate-700">
                      <span>
                        مدين:{' '}
                        <strong className="font-mono-num text-emerald-600" dir="ltr">
                          {formatMoney(journalSummary.totalDebitBase, settings.baseCurrency)}
                        </strong>
                      </span>
                      <span>
                        دائن:{' '}
                        <strong className="font-mono-num text-slate-900" dir="ltr">
                          {formatMoney(journalSummary.totalCreditBase, settings.baseCurrency)}
                        </strong>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-extrabold ${
                          journalSummary.isBalanced ? 'text-emerald-600' : 'text-[#D9B23B]'
                        }`}
                      >
                        {journalSummary.isBalanced
                          ? 'متوازن ✓'
                          : `فرق: ${formatMoney(journalSummary.diff, settings.baseCurrency)}`}
                      </span>
                      <button
                        type="submit"
                        disabled={saving || !journalSummary.isBalanced}
                        className="h-10 px-4 rounded-xl btn-gold text-xs font-extrabold disabled:opacity-45"
                      >
                        {saving ? 'جارٍ الحفظ...' : 'ترحيل القيد'}
                      </button>
                      <button
                        type="button"
                        onClick={triggerSavePostAndPrintVoucher}
                        disabled={saving || !journalSummary.isBalanced}
                        title="حفظ وترحيل القيد وطباعته مباشرة (اختصار F11)"
                        className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-45 transition-colors"
                      >
                        <Printer className="w-4 h-4" />
                        <span>{saving ? 'جارٍ...' : 'ترحيل وطباعة (F11)'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </form>
          )}

          {vouchersMode === 'list' && (
            <div className="space-y-4">
              {/* Clean Executive KPI Strip + Search & Filters */}
              <div className="amh-card border rounded-2xl overflow-hidden">
                <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 border-b border-slate-200">
                  <div className="px-5 py-3.5">
                    <div className="text-xs text-slate-500 font-semibold">
                      إجمالي سندات القبض ({voucherListStats.receiptCount})
                    </div>
                    <div
                      className="font-mono-num text-lg sm:text-xl font-extrabold text-emerald-700 mt-1"
                      dir="ltr"
                    >
                      {formatMoney(voucherListStats.receiptTotalBase, settings.baseCurrency)}
                    </div>
                  </div>
                  <div className="px-5 py-3.5">
                    <div className="text-xs text-slate-500 font-semibold">
                      إجمالي سندات الصرف ({voucherListStats.paymentCount})
                    </div>
                    <div
                      className="font-mono-num text-lg sm:text-xl font-extrabold text-rose-700 mt-1"
                      dir="ltr"
                    >
                      {formatMoney(voucherListStats.paymentTotalBase, settings.baseCurrency)}
                    </div>
                  </div>
                  <div className="px-5 py-3.5">
                    <div className="text-xs text-slate-500 font-semibold">
                      صافي حركة السندات
                    </div>
                    <div
                      className={`font-mono-num text-lg sm:text-xl font-extrabold mt-1 ${
                        voucherListStats.netBase < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                      dir="ltr"
                    >
                      {formatMoney(voucherListStats.netBase, settings.baseCurrency)}
                    </div>
                  </div>
                  <div className="px-5 py-3.5">
                    <div className="text-xs text-slate-500 font-semibold">
                      السندات المعروضة
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="font-mono-num text-lg sm:text-xl font-extrabold text-sky-700">
                        {filteredVouchers.length}
                      </span>
                      <span className="text-xs text-slate-500">
                        من أصل {vouchers.length}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Live Sticky Search & Filter Bar */}
                <div className="sticky top-[56px] lg:top-[52px] z-20 amh-card-sub px-3 sm:px-4 py-2.5 sm:py-3 shadow-sm flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                  <div className="relative flex-1 min-w-[230px] max-w-md">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={voucherSearch}
                      onChange={(e) => setVoucherSearch(e.target.value)}
                      placeholder="ابحث برقم السند أو اسم العميل أو البيان أو المسجِّل..."
                      className="amh-voucher-input w-full h-10 pr-9 pl-8 border rounded-lg text-sm"
                    />
                    {voucherSearch && (
                      <button
                        type="button"
                        onClick={() => setVoucherSearch('')}
                        aria-label="مسح البحث"
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 max-w-full">
                    <div className="amh-seg-track amh-seg-scroll">
                      {(
                        [
                          ['all', 'الكل'],
                          ['receipt', 'قبض'],
                          ['payment', 'صرف'],
                          ['journal', 'قيد'],
                          ['transfer', 'تحويل'],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setVoucherTypeFilter(k)}
                          className={`amh-seg-btn-base transition-colors ${
                            voucherTypeFilter === k
                              ? 'amh-seg-btn-active'
                              : 'amh-seg-btn'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    <select
                      value={voucherCashboxFilter}
                      onChange={(e) => setVoucherCashboxFilter(e.target.value as 'all' | CashboxType)}
                      className="h-9 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="all">كل الصناديق والمحافظ</option>
                      {ALL_CASHBOXES.map((cb) => (
                        <option key={cb} value={cb}>
                          {CASHBOX_LABELS[cb]}
                        </option>
                      ))}
                    </select>

                    <select
                      value={voucherDateFilter}
                      onChange={(e) =>
                        setVoucherDateFilter(e.target.value as 'all' | 'today' | 'month' | 'custom')
                      }
                      className="h-9 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="all">كل التواريخ</option>
                      <option value="today">اليوم فقط</option>
                      <option value="month">هذا الشهر</option>
                      <option value="custom">تاريخ محدد</option>
                    </select>

                    {voucherDateFilter === 'custom' && (
                      <div className="inline-flex items-stretch h-9 bg-white border border-slate-300 rounded-lg overflow-hidden">
                        <input
                          type="date"
                          value={voucherCustomDate}
                          onChange={(e) => setVoucherCustomDate(e.target.value)}
                          className="px-2 text-xs font-mono-num bg-transparent border-0"
                        />
                        <div className="flex flex-col border-r border-slate-200 bg-slate-50 w-6 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setVoucherCustomDate(addDaysISO(voucherCustomDate || todayISO(), 1))
                            }
                            title="تقديم التاريخ يوماً (+1)"
                            aria-label="تقديم تاريخ التصفية يوماً"
                            className="flex-1 flex items-center justify-center text-slate-700 hover:bg-amber-100 border-b border-slate-200"
                          >
                            <ChevronUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setVoucherCustomDate(addDaysISO(voucherCustomDate || todayISO(), -1))
                            }
                            title="ترجيع التاريخ يوماً (-1)"
                            aria-label="ترجيع تاريخ التصفية يوماً"
                            className="flex-1 flex items-center justify-center text-slate-600 hover:bg-amber-100"
                          >
                            <ChevronDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Spacious Vouchers Ledger Feed */}
              <div className="amh-card border rounded-2xl overflow-hidden min-h-[520px]">
                {vouchers.length === 0 ? (
                  <div className="py-16 px-6 text-center space-y-4">
                    <div className="text-sm font-semibold text-slate-600">
                      لا توجد سندات أو قيود يومية مرحلة حتى الآن.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        resetVoucherBuilder('receipt');
                        setVouchersMode('create');
                        setVoucherFocusNonce((n) => n + 1);
                      }}
                      className="px-5 py-2.5 text-sm font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 inline-flex items-center gap-2"
                    >
                      <Plus className="w-4 h-4" />
                      <span>إنشاء أول سند قبض أو صرف</span>
                    </button>
                  </div>
                ) : filteredVouchers.length === 0 ? (
                  <div className="py-16 px-6 text-center space-y-3">
                    <div className="text-sm font-semibold text-slate-600">
                      لا توجد سندات مطابقة للبحث أو الفلاتر المحددة.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVoucherSearch('');
                        setVoucherTypeFilter('all');
                        setVoucherCashboxFilter('all');
                        setVoucherDateFilter('all');
                      }}
                      className="px-4 py-2 text-xs font-bold bg-slate-100 border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-200"
                    >
                      إعادة ضبط الفلاتر وعرض كل السندات
                    </button>
                  </div>
                ) : (
                  <div
                    ref={vouchersScrollRef}
                    className="divide-y divide-slate-200 overflow-y-auto max-h-[72dvh]"
                  >
                    {virtualVouchers.topSpacerPx > 0 && (
                      <div aria-hidden="true" style={{ height: `${Math.round(virtualVouchers.topSpacerPx)}px` }} />
                    )}
                    {filteredVouchers.slice(virtualVouchers.startIndex, virtualVouchers.endIndex).map((v) => {
                      const isTransfer = v.sourceRef === 'TRANSFER';
                      const typeLabel = isTransfer
                        ? 'تحويل بين الحسابات'
                        : VOUCHER_TYPE_LABELS[v.voucherType];
                      const typeToneClass = isTransfer
                        ? 'text-sky-700'
                        : v.voucherType === 'receipt'
                        ? 'text-emerald-700'
                        : v.voucherType === 'payment'
                        ? 'text-rose-700'
                        : 'text-slate-700';
                      const displayVoucherAmount =
                        typeof v.nativeAmount === 'number' && v.nativeAmount > 0
                          ? v.nativeAmount
                          : v.totalAmount;

                      return (
                        <article
                          key={v.id}
                          className="p-5 sm:p-6 space-y-4 hover:bg-slate-50/40 transition-colors"
                        >
                          {/* Top Row: Voucher Identity, Clean Unboxed Metadata, Prominent Amount */}
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="space-y-1.5 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="font-mono-num text-base sm:text-lg font-extrabold text-sky-700">
                                  {v.voucherNo}
                                </span>
                                {getPhoneOperationLabel(v) && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold whitespace-nowrap">
                                    {getPhoneOperationLabel(v)}
                                  </span>
                                )}
                                <span className="text-slate-300">/</span>
                                <span
                                  className={`inline-flex items-center gap-1 text-sm font-bold ${typeToneClass}`}
                                >
                                  {isTransfer ? (
                                    <ArrowLeftRight className="w-4 h-4" />
                                  ) : v.voucherType === 'receipt' ? (
                                    <ArrowDownLeft className="w-4 h-4" />
                                  ) : v.voucherType === 'payment' ? (
                                    <ArrowUpRight className="w-4 h-4" />
                                  ) : (
                                    <BookOpen className="w-4 h-4" />
                                  )}
                                  <span>{typeLabel}</span>
                                </span>
                                {v.partyName && (
                                  <>
                                    <span className="text-slate-300">·</span>
                                    <span className="text-sm sm:text-base font-extrabold text-slate-900">
                                      {v.partyName}
                                    </span>
                                  </>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span className="font-mono-num font-semibold text-slate-700">
                                  {v.date}
                                </span>
                                <OperationTimeBadge
                                  createdAt={v.createdAt}
                                  updatedAt={v.updatedAt}
                                  referenceDate={v.date}
                                />
                                <span aria-hidden="true">·</span>
                                <span>{CASHBOX_LABELS[v.cashbox] || 'الصندوق'}</span>
                                <span aria-hidden="true">·</span>
                                <span>المسجِّل: {v.recordedBy || 'المدير'}</span>
                                {v.whatsappSentAt && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-emerald-700 font-semibold">
                                      أُرسل واتساب ✓
                                    </span>
                                  </>
                                )}
                                {v.originalNo && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-amber-700">
                                      رُقّم تلقائياً (كان{' '}
                                      <span className="font-mono-num" dir="ltr">
                                        {v.originalNo}
                                      </span>
                                      )
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Dominant Financial Value Anchor */}
                            <div className="text-left shrink-0">
                              <div className="text-[11px] font-semibold text-slate-500">
                                قيمة السند
                              </div>
                              <div
                                className={`font-mono-num text-xl sm:text-2xl font-extrabold ${
                                  v.voucherType === 'receipt'
                                    ? 'text-emerald-700'
                                    : v.voucherType === 'payment'
                                    ? 'text-rose-700'
                                    : 'text-slate-900'
                                }`}
                                dir="ltr"
                              >
                                {formatMoney(displayVoucherAmount, v.currency)}
                              </div>
                            </div>
                          </div>

                          {/* Description */}
                          {v.description && (
                            <p className="text-sm text-slate-800 leading-relaxed">
                              {v.description}
                            </p>
                          )}

                          {/* Spacious Double-Entry Accounting Lines Table with Dedicated ملاحظة Column */}
                          <div className="border border-slate-200 rounded-xl overflow-x-auto">
                            <table className="w-full text-xs sm:text-sm min-w-[700px]">
                              <thead>
                                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                                  <th className="py-2.5 px-4 text-right font-bold w-24">رقم الحساب</th>
                                  <th className="py-2.5 px-4 text-right font-bold">
                                    الحساب المحاسبي / الطرف
                                  </th>
                                  <th className="py-2.5 px-4 text-right font-bold">ملاحظة</th>
                                  <th className="py-2.5 px-4 text-left font-bold w-36">مدين</th>
                                  <th className="py-2.5 px-4 text-left font-bold w-36">دائن</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {v.lines.map((l, idx) => {
                                  const lineCur = l.currency || v.currency || settings.baseCurrency;
                                  const displayDebit =
                                    l.debit > 0
                                      ? typeof l.nativeAmount === 'number' && l.nativeAmount > 0
                                        ? l.nativeAmount
                                        : l.debit
                                      : 0;
                                  const displayCredit =
                                    l.credit > 0
                                      ? typeof l.nativeAmount === 'number' && l.nativeAmount > 0
                                        ? l.nativeAmount
                                        : l.credit
                                      : 0;
                                  const lineNote =
                                    String(l.note || '').trim() ||
                                    (l.memo && l.memo !== l.partyName ? l.memo : '') ||
                                    '—';
                                  return (
                                    <tr key={idx}>
                                      <td className="py-2.5 px-4 font-mono-num text-slate-500">
                                        {l.accountCode}
                                      </td>
                                      <td className="py-2.5 px-4 text-slate-900">
                                        <span className="font-semibold">{l.accountName}</span>
                                        {l.partyName && (
                                          <span className="text-sky-700 font-bold">
                                            {' '}
                                            · {l.partyName}
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-4 text-xs text-slate-600 font-medium">
                                        {lineNote}
                                      </td>
                                      <td
                                        className="py-2.5 px-4 text-left font-mono-num font-bold text-emerald-700"
                                        dir="ltr"
                                      >
                                        {displayDebit > 0 ? formatMoney(displayDebit, lineCur) : '—'}
                                      </td>
                                      <td
                                        className="py-2.5 px-4 text-left font-mono-num font-bold text-slate-800"
                                        dir="ltr"
                                      >
                                        {displayCredit > 0 ? formatMoney(displayCredit, lineCur) : '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          {/* Clean Tactile Action Row */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewVoucherAutoPrint(false);
                                  setPreviewVoucher(v);
                                }}
                                title="معاينة السند بالشعار الصوري أو تحميل PDF"
                                className="px-3.5 py-2 text-xs font-bold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة / PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const matchedP =
                                    parties.find((p) => p.id === v.partyId) ||
                                    (v.partyName
                                      ? parties.find(
                                          (p) =>
                                            String(p.name || '').trim().toLowerCase() ===
                                            String(v.partyName || '').trim().toLowerCase()
                                        )
                                      : undefined);
                                  const remSummary = matchedP
                                    ? formatPartyMultiCurrencyRemainingSummary(
                                        matchedP,
                                        invoices,
                                        vouchers,
                                        settings,
                                        v
                                      )
                                    : null;
                                  const remLabel = remSummary
                                    ? `إجمالي باقي الحساب (${remSummary.direction === 'for_you' ? 'لكم' : 'عليكم'}): ${remSummary.text}`
                                    : undefined;
                                  void printVoucherThermalBixolon(v, settings, remLabel).then((res) => {
                                    setOperationFeedback({
                                      kind: res.ok ? 'success' : 'warning',
                                      text: res.message,
                                    });
                                  });
                                }}
                                title="طباعة حرارية مباشرة على طابعة BIXOLON 80mm / 58mm"
                                className="px-3.5 py-2 text-xs font-bold text-white bg-amber-600 border border-amber-700 rounded-lg hover:bg-amber-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>طباعة بكسولون</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewVoucherAutoPrint(true);
                                  setPreviewVoucher(v);
                                }}
                                title="طباعة السند A4"
                                className="px-3.5 py-2 text-xs font-bold text-white bg-sky-700 border border-[#D9B23B]/50 rounded-lg hover:bg-sky-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>طباعة A4</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onWhatsAppVoucher(v, false)}
                                title="إرسال السند عبر واتساب (نصي + ملف PDF)"
                                className="px-3.5 py-2 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>واتساب</span>
                              </button>
                            </div>

                            <div className="flex items-center gap-2">
                              {canEditPosted &&
                                onUpdateVoucher &&
                                v.status !== 'reversed' &&
                                v.sourceModule === 'manual' && (
                                  <button
                                    type="button"
                                    onClick={() => openEditVoucherModal(v)}
                                    title="تعديل الصندوق أو المبلغ أو تفاصيل السند"
                                    className="px-3.5 py-2 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    <span>تعديل</span>
                                  </button>
                                )}
                              {canDelete && onDeleteVoucher && v.sourceModule === 'manual' && (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteVoucher(v)}
                                  title="حذف السند وعكس القيد المحاسبي"
                                  className="px-3.5 py-2 text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                    {virtualVouchers.bottomSpacerPx > 0 && (
                      <div aria-hidden="true" style={{ height: `${Math.round(virtualVouchers.bottomSpacerPx)}px` }} />
                    )}
                    {filteredVouchers.length > 80 && (
                      <div className="px-4 py-2 flex items-center justify-between bg-slate-50/70 text-[11px] text-slate-600">
                        <span>إجمالي السندات المطابقة: <strong className="tabular-nums text-slate-900">{filteredVouchers.length}</strong></span>
                        <span className="text-slate-500">تمرير افتراضي فوري نشط</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'coa' && (
        /* Chart of Accounts Hierarchical Tree with Completeness Verification & Location Editing */
        <div className="space-y-4">
          {/* Health, Verification & Print Header */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FolderTree className="w-5 h-5 text-sky-700 shrink-0" />
                <div>
                  <div className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                    <span>دليل شجرة الحسابات الكامل ({accounts.length} حساب)</span>
                    {coaHealth.missing.length === 0 &&
                    coaHealth.orphanParentCount === 0 &&
                    coaHealth.circularParentCount === 0 ? (
                      <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-100 text-emerald-800 rounded-md inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>الشجرة مكتملة ومؤكدة ✓</span>
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-900 rounded-md inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>
                          {coaHealth.missing.length > 0
                            ? `${coaHealth.missing.length} حساب ناقص`
                            : ''}
                          {coaHealth.orphanParentCount > 0
                            ? ` · ${coaHealth.orphanParentCount} حساب بأب غير موجود`
                            : ''}
                        </span>
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    يمكنك تعديل مكان أي حساب داخل الشجرة أو تعديل اسمه ورقمه وعملته دون التأثير على أي حركة سابقة
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onVerifyChartOfAccounts && (
                  <button
                    type="button"
                    disabled={coaVerifyLoading}
                    onClick={async () => {
                      setCoaVerifyLoading(true);
                      try {
                        const res = await onVerifyChartOfAccounts();
                        if (res.ok) {
                          setCoaVerifyBanner({
                            kind: 'success',
                            text:
                              res.addedCount > 0
                                ? `تم التحقق وإضافة (${res.addedCount}) حساب ناقص إلى الشجرة: ${res.addedNames.slice(0, 5).join('، ')}${res.addedNames.length > 5 ? ` (+${res.addedNames.length - 5})` : ''} ✓`
                                : `تم فحص الشجرة بالكامل (${res.totalAccounts} حساب) — جميع الحسابات النظامية والمرتبطة بالحركات موجودة ومؤكدة ✓`,
                          });
                        } else {
                          setCoaVerifyBanner({
                            kind: 'warning',
                            text: res.error || 'تعذر إتمام التحقق من الشجرة.',
                          });
                        }
                      } finally {
                        setCoaVerifyLoading(false);
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${coaVerifyLoading ? 'animate-spin' : ''}`} />
                    <span>
                      {coaVerifyLoading
                        ? 'جارٍ الفحص...'
                        : coaHealth.missing.length > 0
                        ? `إضافة الحسابات الناقصة وتأكيد الشجرة (${coaHealth.missing.length})`
                        : 'التحقق من الشجرة وتأكيد الحسابات'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAccountModalTarget(null);
                    setEditingAccount(null);
                    applyAccountPreset('expense');
                    setAccName('');
                    setAccPartyPhone('');
                    setAccBalance(0);
                    setAccCreditLimits({ YER: '0', SAR: '0', USD: '0' });
                    setAccountModal(true);
                  }}
                  className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة حساب / مجموعة</span>
                </button>
              </div>
            </div>

            {coaVerifyBanner && (
              <div
                className={`p-3 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
                  coaVerifyBanner.kind === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <span>{coaVerifyBanner.text}</span>
                <button
                  type="button"
                  onClick={() => setCoaVerifyBanner(null)}
                  className="p-1 opacity-70 hover:opacity-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={coaSearch}
                  onChange={(e) => setCoaSearch(e.target.value)}
                  placeholder="ابحث في الشجرة برقم الحساب أو الاسم..."
                  className="w-full h-9 pr-8 pl-7 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:border-[#D9B23B]"
                />
                {coaSearch && (
                  <button
                    type="button"
                    onClick={() => setCoaSearch('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setStatementConfig({ scope: 'all_trees', detailMode: 'summary' })
                  }
                  className="px-3 py-1.5 text-[11px] font-semibold bg-white border border-sky-300 text-sky-900 rounded-lg hover:bg-sky-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>كشف جماعي إجمالي</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStatementConfig({ scope: 'all_trees', detailMode: 'detailed' })
                  }
                  className="px-3 py-1.5 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>كشف جماعي تفصيلي</span>
                </button>
              </div>
            </div>
          </div>

          {coaDeleteBlockedNotice && (
            <div className="fixed inset-0 z-[80] bg-slate-900/60 flex items-center justify-center p-4">
              <div className="bg-white border-2 border-red-300 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
                <div className="px-4 py-3.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-extrabold text-red-900">
                    حماية شجرة الحسابات — لا يمكن حذف الحساب
                  </div>
                  <button
                    type="button"
                    onClick={() => setCoaDeleteBlockedNotice(null)}
                    className="p-1 text-red-700 hover:bg-red-100 rounded-lg"
                    title="إغلاق"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-4 space-y-3 text-xs">
                  <p className="text-red-900 font-semibold leading-relaxed">
                    {coaDeleteBlockedNotice.message}
                  </p>
                </div>
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCoaDeleteBlockedNotice(null)}
                    className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                  >
                    إغلاق
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStatementConfig({
                        scope: 'single_account',
                        accountCode: coaDeleteBlockedNotice.account.code,
                        treeType: coaDeleteBlockedNotice.account.type,
                        detailMode: 'detailed',
                      });
                      setCoaDeleteBlockedNotice(null);
                    }}
                    className="px-3.5 py-1.5 text-xs font-bold bg-red-600 text-white rounded-lg hover:bg-red-700 flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>عرض كشف الحساب والقيود</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {(Object.keys(hierarchicalAccountsByType) as AccountType[]).map((typeKey) => {
              const allNodes = hierarchicalAccountsByType[typeKey];
              const qCoa = coaSearch.trim().toLowerCase();
              const visibleNodes = qCoa
                ? allNodes.filter(
                    (n) =>
                      n.account.code.toLowerCase().includes(qCoa) ||
                      n.account.name.toLowerCase().includes(qCoa)
                  )
                : allNodes;
              const sectionTotal = allNodes
                .filter((n) => !n.account.isGroup)
                .reduce((s, n) => {
                  const live = coaAccountLiveBalancesMap.get(n.account.code);
                  const val = live
                    ? computeEstimatedBaseEquivalent(
                        {
                          YER: live.YER?.closingBalance || 0,
                          SAR: live.SAR?.closingBalance || 0,
                          USD: live.USD?.closingBalance || 0,
                        },
                        settings
                      )
                    : Number(n.account.balance) || 0;
                  return s + val;
                }, 0);

              return (
                <div
                  key={typeKey}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        {ACCOUNT_TYPE_LABELS[typeKey]} ({allNodes.length})
                      </h3>
                      <span className="font-mono-num text-xs font-bold text-sky-800" dir="ltr">
                        {formatMoney(sectionTotal, settings.baseCurrency)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setStatementConfig({
                            scope: 'single_tree',
                            treeType: typeKey,
                            detailMode: 'summary',
                          })
                        }
                        className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Printer className="w-3 h-3" />
                        <span>إجمالي</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setStatementConfig({
                            scope: 'single_tree',
                            treeType: typeKey,
                            detailMode: 'detailed',
                          })
                        }
                        className="px-2 py-1 text-[10px] font-semibold bg-sky-50 border border-sky-200 text-sky-800 rounded hover:bg-sky-100 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <FileText className="w-3 h-3" />
                        <span>تفصيلي</span>
                      </button>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {visibleNodes.length === 0 ? (
                      <div className="p-4 text-slate-500">
                        {qCoa ? 'لا توجد حسابات مطابقة للبحث.' : 'لا توجد حسابات في هذه المجموعة.'}
                      </div>
                    ) : (
                      visibleNodes.map((node) => {
                        const acc = node.account;
                        const liveCurMap = !acc.isGroup
                          ? coaAccountLiveBalancesMap.get(acc.code) ?? null
                          : null;
                        const activeLiveSummaries = liveCurMap
                          ? ALL_CURRENCIES.map((c) => liveCurMap[c]).filter(
                              (s) => Math.abs(s.closingBalance) > 0.009
                            )
                          : [];
                        const displayLiveSummaries =
                          activeLiveSummaries.length > 0
                            ? activeLiveSummaries
                            : liveCurMap
                            ? [liveCurMap[acc.currency || settings.baseCurrency || 'YER']]
                            : [];
                        const indentPx = 14 + Math.min(node.depth, 4) * 18;

                        return (
                          <div
                            key={acc.id}
                            style={{ paddingRight: `${indentPx}px` }}
                            className={`pl-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                              acc.isGroup
                                ? 'bg-slate-50/85 font-semibold text-slate-900'
                                : 'text-slate-700 hover:bg-slate-50/60'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {node.depth > 0 && (
                                <span className="text-slate-300 select-none font-mono" aria-hidden="true">
                                  └
                                </span>
                              )}
                              <span className="font-mono-num text-slate-500 shrink-0">
                                {acc.code}
                              </span>
                              <span className="truncate">{acc.name}</span>
                              {acc.isGroup && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-200/80 text-slate-700 rounded shrink-0">
                                  مجموعة ({node.childCount})
                                </span>
                              )}
                              {node.hasMissingParent && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 rounded shrink-0">
                                  أب غير موجود: {acc.parentCode}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {acc.isGroup ? (
                                <span className="font-mono-num text-[11px] font-bold text-slate-600 px-1.5" dir="ltr">
                                  {formatMoney(node.rolledUpBalance, settings.baseCurrency)}
                                </span>
                              ) : (
                                <div className="flex flex-col items-end pl-1">
                                  {displayLiveSummaries.map((s) => (
                                    <span
                                      key={s.currency}
                                      className={`font-mono-num font-semibold ${
                                        s.closingBalance < -0.009
                                          ? 'text-red-700'
                                          : 'text-slate-900'
                                      }`}
                                      dir="ltr"
                                    >
                                      {formatMoney(s.closingBalance, s.currency)}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {!acc.isGroup && isManager && onSetAccountOpeningBalances && (
                                <button
                                  type="button"
                                  onClick={() => openAccountOpeningBalanceModal(acc)}
                                  title="تعديل الرصيد الافتتاحي بالعملات الثلاث (للمدير فقط)"
                                  className="px-2 py-0.5 text-[10px] font-medium bg-amber-50 border border-amber-200 text-amber-900 rounded hover:bg-amber-100 whitespace-nowrap"
                                >
                                  افتتاحي
                                </button>
                              )}
                              {!acc.isGroup && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setStatementConfig({
                                      scope: 'single_account',
                                      accountCode: acc.code,
                                      treeType: acc.type,
                                      detailMode: 'detailed',
                                    })
                                  }
                                  title="طباعة كشف حساب فردي (إجمالي / تفصيلي)"
                                  className="px-2 py-0.5 text-[10px] font-medium bg-white border border-slate-200 text-sky-700 rounded hover:bg-sky-50 hover:border-sky-300 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Printer className="w-3 h-3" />
                                  <span>كشف</span>
                                </button>
                              )}
                              {onUpdateAccount && (
                                <button
                                  type="button"
                                  onClick={() => openEditAccountModal(acc)}
                                  title="تعديل مكان الحساب في الشجرة أو تفاصيله (الاسم، الرقم، الأب، التصنيف، العملة)"
                                  className="px-2 py-0.5 text-[10px] font-medium bg-white border border-slate-200 text-slate-700 rounded hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>تعديل</span>
                                </button>
                              )}
                              {onDeleteAccount && !acc.isGroup && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await onDeleteAccount(acc.id);
                                    if (res && !res.ok && res.error) {
                                      setCoaDeleteBlockedNotice({
                                        account: acc,
                                        message: res.error,
                                      });
                                    } else {
                                      setCoaDeleteBlockedNotice(null);
                                    }
                                  }}
                                  title="حذف الحساب (يُمنع الحذف إذا كان مرتبطاً بأسناد أو فواتير)"
                                  className="p-1 text-slate-400 hover:text-red-600 border border-slate-200 rounded"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'debts' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي الديون المستحقة (مفصولة حسب العملة)</div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-display font-mono-num font-bold text-red-700" dir="ltr">
                {(['YER', 'SAR', 'USD'] as CurrencyCode[])
                  .filter((c) => receivableDebtByCurrency[c] > 0.01)
                  .map((c) => (
                    <span key={c} className="text-base sm:text-lg whitespace-nowrap">
                      {formatMoney(receivableDebtByCurrency[c], c)}
                    </span>
                  ))}
                {(['YER', 'SAR', 'USD'] as CurrencyCode[]).every(
                  (c) => receivableDebtByCurrency[c] <= 0.01
                ) && (
                  <span className="text-lg">{formatMoney(0, settings.baseCurrency)}</span>
                )}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">عدد العملاء المدينين</div>
              <div className="font-display font-mono-num text-xl font-bold text-slate-900 mt-1">
                {dueAndOverdueDebts.length}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500">تذكيرات مستحقة ومتأخرة</div>
                <div className="font-display font-mono-num text-xl font-bold text-amber-700 mt-1">
                  {overdueDebtsCount}
                </div>
              </div>
              {onOpenCollections && (
                <button
                  type="button"
                  onClick={onOpenCollections}
                  className="px-3 py-1.5 text-xs font-semibold bg-sky-50 text-sky-800 border border-sky-200 rounded-lg hover:bg-sky-100 whitespace-nowrap"
                >
                  إدارة تحصيل الديون الكاملة
                </button>
              )}
            </div>
          </div>

          {debtWaFeedback && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 font-medium flex items-center justify-between gap-2">
              <span>{debtWaFeedback}</span>
              <button
                type="button"
                onClick={() => setDebtWaFeedback(null)}
                className="text-emerald-700 hover:text-emerald-950 p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {dueAndOverdueDebts.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                لا توجد ديون مستحقة أو متأخرة على العملاء حالياً.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="text-right py-3 px-4 font-semibold">العميل</th>
                      <th className="text-left py-3 px-3 font-semibold">الرصيد المستحق</th>
                      <th className="text-right py-3 px-3 font-semibold">جدول التذكير التلقائي</th>
                      <th className="text-right py-3 px-3 font-semibold">الموعد القادم</th>
                      <th className="text-center py-3 px-4 font-semibold">التذكير والتحصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dueAndOverdueDebts.map((p) => {
                      const isOverdue = Boolean(
                        p.debtReminderEnabled && p.nextReminderDate && p.nextReminderDate < today
                      );
                      const isDueToday = Boolean(
                        p.debtReminderEnabled && p.nextReminderDate && p.nextReminderDate === today
                      );
                      const freq: DebtReminderFrequency = p.debtReminderEnabled
                        ? p.debtReminderFrequency || 'daily'
                        : 'none';
                      const msg = buildCustomerDebtReminderMessage(p, settings, undefined, {
                        invoices,
                        vouchers,
                        parties,
                        currencySummaries: partyDebtStatementMap.get(p.id)?.currencySummaries,
                      });
                      const waUrl = buildWhatsAppUrl(p.phone || '', msg, countryCode);
                      const smsUrl = buildSmsUrl(p.phone || '', msg, countryCode);

                      return (
                        <tr
                          key={p.id}
                          className={`hover:bg-slate-50/70 ${isOverdue ? 'bg-red-50/35' : isDueToday ? 'bg-amber-50/35' : ''}`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                              <span>{p.name}</span>
                              {isOverdue && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-red-100 text-red-800 rounded">
                                  <AlertTriangle className="w-3 h-3" />
                                  متأخر
                                </span>
                              )}
                              {isDueToday && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">
                                  <Clock className="w-3 h-3" />
                                  مستحق اليوم
                                </span>
                              )}
                            </div>
                            <div className="font-mono-num text-[11px] text-slate-500 mt-0.5" dir="ltr">
                              {p.phone || 'بدون رقم هاتف'}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-left font-mono-num font-bold text-red-700" dir="ltr">
                            {(() => {
                              const stmt = partyDebtStatementMap.get(p.id);
                              const positives = stmt
                                ? stmt.currencySummaries.filter((s) => Number(s.closingBalance) > 0.01)
                                : [];
                              if (positives.length > 0) {
                                return (
                                  <div className="flex flex-col items-end gap-0.5">
                                    {positives.map((s) => (
                                      <span key={s.currency} className="whitespace-nowrap">
                                        {formatMoney(s.closingBalance, s.currency)}
                                      </span>
                                    ))}
                                  </div>
                                );
                              }
                              if (stmt) {
                                return formatMoney(0, settings.baseCurrency);
                              }
                              return formatMoney(p.balance, settings.baseCurrency);
                            })()}
                          </td>
                          <td className="py-3 px-3">
                            {onUpdateParty ? (
                              <select
                                value={freq}
                                onChange={(e) => {
                                  const nextFreq = e.target.value as DebtReminderFrequency;
                                  const enabled = nextFreq !== 'none';
                                  void onUpdateParty(p.id, {
                                    debtReminderEnabled: enabled,
                                    debtReminderFrequency: nextFreq,
                                    debtReminderChannel: p.debtReminderChannel || 'whatsapp',
                                    debtNotifyStaff: p.debtNotifyStaff ?? true,
                                    nextReminderDate: enabled
                                      ? computeNextReminderDate(today, nextFreq)
                                      : '',
                                  });
                                }}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                              >
                                {Object.entries(DEBT_FREQUENCY_LABELS).map(([k, v]) => (
                                  <option key={k} value={k}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span>{DEBT_FREQUENCY_LABELS[freq]}</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono-num text-slate-700" dir="ltr">
                            {p.nextReminderDate || '—'}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-center gap-1.5">
                              <a
                                href={waUrl}
                                onClick={(e) => {
                                  e.preventDefault();
                                  if (isPhoneDevice()) {
                                    openInstalledWhatsAppApp(p.phone || '', msg, countryCode);
                                    return;
                                  }
                                  void (async () => {
                                    let bg = getCachedBackgroundWaStatus();
                                    if (!bg.connected) {
                                      bg = await fetchBackgroundWaStatus();
                                    }
                                    if (bg.connected || bg.hasSavedSession) {
                                      const res = await sendBackgroundWaMessage(
                                        p.phone || '',
                                        msg,
                                        countryCode
                                      );
                                      if (res.ok) {
                                        setDebtWaFeedback(
                                          `تم إرسال تذكير واتساب تلقائياً بالخلفية إلى ${p.name} بدون فتح واتساب ✓`
                                        );
                                        if (onUpdateParty) {
                                          await onUpdateParty(p.id, {
                                            lastReminderSentAt: new Date()
                                              .toISOString()
                                              .slice(0, 16)
                                              .replace('T', ' '),
                                            nextReminderDate:
                                              p.debtReminderEnabled && freq !== 'none'
                                                ? computeNextReminderDate(today, freq)
                                                : p.nextReminderDate || '',
                                          });
                                        }
                                      } else {
                                        setDebtWaFeedback(
                                          `تعذر الإرسال الصامت إلى ${p.name}: ${res.error || 'تحقق من الرقم'}`
                                        );
                                      }
                                      return;
                                    }
                                    if (getStrictBackgroundWaOnly()) {
                                      setDebtWaFeedback(
                                        'تم منع فتح تطبيق واتساب لأن وضع الإرسال الصامت بالخلفية مفعّل — افتح قسم «تحصيل الديون» واربط رقم واتسابك مرة واحدة (برمز 8 أرقام أو QR).'
                                      );
                                      return;
                                    }
                                    openInstalledWhatsAppApp(p.phone || '', msg, countryCode);
                                    if (onUpdateParty) {
                                      void onUpdateParty(p.id, {
                                        lastReminderSentAt: new Date()
                                          .toISOString()
                                          .slice(0, 16)
                                          .replace('T', ' '),
                                        nextReminderDate:
                                          p.debtReminderEnabled && freq !== 'none'
                                            ? computeNextReminderDate(today, freq)
                                            : p.nextReminderDate || '',
                                      });
                                    }
                                  })();
                                }}
                                className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>واتساب</span>
                              </a>
                              {isPhoneDevice() && (
                                <a
                                  href={smsUrl}
                                  className="px-2 py-1 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md hover:bg-sky-800 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  <span>SMS</span>
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => openQuickReceiptForDebtor(p)}
                                className="px-2.5 py-1 text-[11px] font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                <span>تحصيل دفعة</span>
                              </button>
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
        </div>
      )}

      {/* Quick Add Customer / Supplier Modal (triggered beside Customer selector in Vouchers) */}
      {quickPartyOpen && onQuickCreateParty && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleQuickCreatePartySubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-emerald-700" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  إضافة عميل جديد سريع
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQuickPartyOpen(false);
                  setQuickPartyTarget(null);
                  setQpError('');
                }}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs flex-1 overflow-y-auto">
              {qpError && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-bold">
                  {qpError}
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  اسم العميل / المورد *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={qpName}
                  onChange={(e) => setQpName(e.target.value)}
                  placeholder="مثال: شركة الأمل للاتصالات أو محمد صالح"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">نوع الحساب *</label>
                  <select
                    value={qpType}
                    onChange={(e) => setQpType(e.target.value as PartyType)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-semibold"
                  >
                    <option value="customer">عميل (1201)</option>
                    <option value="supplier">مورد / تاجر (2101)</option>
                    <option value="both">عميل ومورد (1201)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">التصنيف</label>
                  <select
                    value={qpCategory}
                    onChange={(e) => setQpCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  >
                    {(qpType === 'supplier'
                      ? settings.supplierCategories?.length
                        ? settings.supplierCategories
                        : DEFAULT_SUPPLIER_CATEGORIES
                      : settings.customerCategories?.length
                      ? settings.customerCategories
                      : DEFAULT_CUSTOMER_CATEGORIES
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  رقم الجوال / واتساب
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={qpPhone}
                  onChange={(e) => setQpPhone(e.target.value)}
                  placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              {isManager && (
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-semibold text-slate-700">
                      الرصيد الافتتاحي (اختياري)
                    </label>
                    <div className="inline-flex rounded-md overflow-hidden border border-slate-300 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setQpOpeningDir('debit')}
                        className={`px-2 py-0.5 ${
                          qpOpeningDir === 'debit'
                            ? 'bg-rose-600 text-white'
                            : 'bg-white text-slate-600'
                        }`}
                      >
                        عليه
                      </button>
                      <button
                        type="button"
                        onClick={() => setQpOpeningDir('credit')}
                        className={`px-2 py-0.5 ${
                          qpOpeningDir === 'credit'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white text-slate-600'
                        }`}
                      >
                        له
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      dir="ltr"
                      value={qpOpeningAmount}
                      onChange={(e) => setQpOpeningAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-lg bg-white"
                    />
                    <select
                      value={qpOpeningCurrency}
                      onChange={(e) => setQpOpeningCurrency(e.target.value as CurrencyCode)}
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold"
                    >
                      {ALL_CURRENCIES.map((cur) => (
                        <option key={cur} value={cur}>
                          {CURRENCY_NAMES[cur]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={qpNotes}
                  onChange={(e) => setQpNotes(e.target.value)}
                  placeholder="ملاحظة اختيارية..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setQuickPartyOpen(false);
                  setQuickPartyTarget(null);
                  setQpError('');
                }}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={qpSaving || !qpName.trim()}
                className="px-4 py-2 text-xs font-bold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
              >
                {qpSaving ? 'جارٍ الحفظ...' : 'حفظ وربط بالسند'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Account Modal (Supports Moving Tree Location & Editing Details) */}
      {accountModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateAccount}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {editingAccount
                    ? `تعديل الحساب ومكانه في الشجرة — ${editingAccount.code}`
                    : 'إضافة حساب أو مجموعة جديدة في الدليل'}
                </h3>
                {editingAccount && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    تغيير مكان الحساب أو اسمه يحافظ على جميع القيود والفواتير السابقة تلقائياً
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAccountModal(false);
                  setEditingAccount(null);
                  setAccFormError('');
                }}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs flex-1 overflow-y-auto">
              {accFormError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-bold">
                  {accFormError}
                </div>
              )}

              {/* Quick 1-Click Section Selector */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-700">
                  نقل سريع أو تحديد البند الرئيسي في الشجرة:
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAccount) {
                        setAccType('asset');
                        setAccParent('1201');
                      } else {
                        applyAccountPreset('customer');
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg border text-right transition-colors ${
                      accParent.startsWith('1201')
                        ? 'bg-sky-50 border-sky-400 text-sky-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>عملاء</div>
                    <div className="text-[10px] text-slate-500 font-mono-num">الأصول · 1201</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAccount) {
                        setAccType('liability');
                        setAccParent('2101');
                      } else {
                        applyAccountPreset('supplier');
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg border text-right transition-colors ${
                      accParent.startsWith('2101')
                        ? 'bg-amber-50 border-amber-400 text-amber-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>موردين</div>
                    <div className="text-[10px] text-slate-500 font-mono-num">الخصوم · 2101</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAccount) {
                        setAccType('expense');
                        setAccParent('52');
                      } else {
                        applyAccountPreset('expense');
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg border text-right transition-colors ${
                      accType === 'expense'
                        ? 'bg-red-50 border-red-300 text-red-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>مصاريف</div>
                    <div className="text-[10px] text-slate-500 font-mono-num">المصروفات · 52</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAccount) {
                        setAccType('asset');
                        setAccParent('11');
                      } else {
                        applyAccountPreset('cashbox');
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg border text-right transition-colors ${
                      accParent === '11'
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>صندوق / بنك</div>
                    <div className="text-[10px] text-slate-500 font-mono-num">الأصول · 11</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAccount) {
                        setAccType('revenue');
                        setAccParent('41');
                      } else {
                        applyAccountPreset('revenue');
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg border text-right transition-colors ${
                      accType === 'revenue'
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>إيراد</div>
                    <div className="text-[10px] text-slate-500 font-mono-num">الإيرادات · 41</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAccount) {
                        setAccType('equity');
                        setAccParent('3');
                      } else {
                        applyAccountPreset('equity');
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg border text-right transition-colors ${
                      accType === 'equity'
                        ? 'bg-purple-50 border-purple-300 text-purple-900 font-bold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>حقوق ملكية</div>
                    <div className="text-[10px] text-slate-500 font-mono-num">رأس المال · 3</div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    رقم الحساب *
                    {editingAccount && PROTECTED_SYSTEM_ACCOUNT_CODES.has(editingAccount.code) && (
                      <span className="text-[10px] text-amber-700 mr-1">(رمز نظامي محمي)</span>
                    )}
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(
                      editingAccount && PROTECTED_SYSTEM_ACCOUNT_CODES.has(editingAccount.code)
                    )}
                    dir="ltr"
                    value={accCode}
                    onChange={(e) => setAccCode(e.target.value)}
                    placeholder="5212"
                    className={`w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg ${
                      editingAccount && PROTECTED_SYSTEM_ACCOUNT_CODES.has(editingAccount.code)
                        ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
                        : ''
                    }`}
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    مكان الحساب — الحساب الأب في الشجرة
                  </label>
                  {(() => {
                    const excludedCodes = new Set<string>();
                    if (editingAccount) {
                      excludedCodes.add(editingAccount.code);
                      // Exclude all descendants to prevent circular tree
                      const queue = [editingAccount.code];
                      while (queue.length > 0) {
                        const cur = queue.shift()!;
                        for (const a of accounts) {
                          if (a.parentCode === cur && !excludedCodes.has(a.code)) {
                            excludedCodes.add(a.code);
                            queue.push(a.code);
                          }
                        }
                      }
                    }
                    const parentCandidates = accounts
                      .filter((a) => !excludedCodes.has(a.code))
                      .slice()
                      .sort((a, b) => compareAccountCodesNatural(a.code, b.code))
                      .map((a) => ({
                        value: a.code,
                        label: `${a.code} — ${a.name}`,
                        subLabel: `${ACCOUNT_TYPE_LABELS[a.type]}${a.isGroup ? ' · مجموعة' : ''}`,
                        keywords: `${a.code} ${a.name} ${ACCOUNT_TYPE_LABELS[a.type]}`,
                      }));

                    return (
                      <SearchableSelect
                        options={parentCandidates}
                        value={accParent}
                        emptyOptionLabel="جذر رئيسي (بدون حساب أب)"
                        onChange={(nextParentCode) => {
                          setAccParent(nextParentCode);
                          if (nextParentCode) {
                            const pAcc = accounts.find((a) => a.code === nextParentCode);
                            if (pAcc) setAccType(pAcc.type);
                          }
                        }}
                        placeholder="اختر الحساب الأب..."
                        searchPlaceholder="ابحث برقم أو اسم الأب..."
                        advanceOnEnterSelect={false}
                      />
                    );
                  })()}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">اسم الحساب *</label>
                <input
                  type="text"
                  required
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="مثال: مصروف البيت أو عميل أو مورد..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              {/* Node Kind (Leaf vs Group) */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(
                    editingAccount &&
                      accounts.some((a) => a.id !== editingAccount.id && a.parentCode === editingAccount.code)
                  )}
                  onClick={() => setAccIsGroup(false)}
                  className={`py-2 px-3 rounded-lg border text-right font-semibold disabled:opacity-50 ${
                    !accIsGroup
                      ? 'bg-sky-50 border-sky-400 text-sky-900'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <div>حساب فرعي حركي</div>
                  <div className="text-[10px] font-normal text-slate-500">يقبل السندات والقيود</div>
                </button>
                <button
                  type="button"
                  disabled={Boolean(
                    editingAccount && PROTECTED_SYSTEM_ACCOUNT_CODES.has(editingAccount.code) && !editingAccount.isGroup
                  )}
                  onClick={() => setAccIsGroup(true)}
                  className={`py-2 px-3 rounded-lg border text-right font-semibold disabled:opacity-50 ${
                    accIsGroup
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <div>مجموعة / حساب تجميعي</div>
                  <div className="text-[10px] font-normal opacity-80">تندرج تحته حسابات فرعية</div>
                </button>
              </div>

              {!editingAccount &&
                !accIsGroup &&
                (accParent.startsWith('1201') || accParent.startsWith('2101')) &&
                onQuickCreateParty && (
                  <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-sky-900">
                      <input
                        type="checkbox"
                        checked={accAlsoCreateParty}
                        onChange={(e) => setAccAlsoCreateParty(e.target.checked)}
                        className="w-4 h-4 accent-sky-700"
                      />
                      <span>
                        إظهار الحساب تلقائياً أيضاً في قائمة{' '}
                        {accParent.startsWith('2101') ? 'الموردين' : 'العملاء'} والهاتف
                      </span>
                    </label>
                    {accAlsoCreateParty && (
                      <input
                        type="text"
                        dir="ltr"
                        value={accPartyPhone}
                        onChange={(e) => setAccPartyPhone(e.target.value)}
                        placeholder="رقم الهاتف (اختياري): +96777..."
                        className="w-full px-3 py-1.5 font-mono-num bg-white border border-sky-200 rounded-lg text-xs"
                      />
                    )}
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">القسم الرئيسي في الشجرة</label>
                  <select
                    value={accType}
                    onChange={(e) => {
                      const t = e.target.value as AccountType;
                      setAccType(t);
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                {editingAccount ? (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">عملة الحساب</label>
                    <select
                      disabled={editingAccount.code === '1101'}
                      value={editingAccount.code === '1101' ? 'YER' : accCurrency}
                      onChange={(e) => setAccCurrency(e.target.value as CurrencyCode)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                    >
                      {ALL_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {CURRENCY_NAMES[c]}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isManager
                        ? 'الرصيد الافتتاحي (موجب أو سالب)'
                        : 'الرصيد الافتتاحي (للمدير فقط)'}
                    </label>
                    <input
                      type="number"
                      step="any"
                      disabled={!isManager || accIsGroup}
                      value={isManager && !accIsGroup ? accBalance : 0}
                      onChange={(e) => setAccBalance(Number(e.target.value) || 0)}
                      className={`w-full px-3 py-2 font-mono-num border rounded-lg ${
                        isManager && !accIsGroup
                          ? 'border-slate-300 bg-white'
                          : 'border-amber-200 bg-amber-50/60 text-slate-500 cursor-not-allowed'
                      }`}
                    />
                  </div>
                )}
              </div>

              {!accIsGroup && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="text-[11px] font-bold text-slate-800">
                      سقف الحساب لكل عملة (0 = بدون سقف)
                    </label>
                    <span className="text-[10px] text-slate-500">
                      حد منفصل لكل عملة بدون خلط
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
                            value={accCreditLimits[cur]}
                            onChange={(e) =>
                              setAccCreditLimits((prev) => ({ ...prev, [cur]: e.target.value }))
                            }
                            placeholder="0"
                            className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-md text-xs"
                          />
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                            {CURRENCY_SYMBOLS[cur]}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {editingAccount && !editingAccount.isGroup && isManager && onSetAccountOpeningBalances && (
                <div className="pt-1 flex justify-start">
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingAccount;
                      setAccountModal(false);
                      setEditingAccount(null);
                      openAccountOpeningBalanceModal(target);
                    }}
                    className="px-3 py-1.5 text-[11px] font-bold bg-amber-50 border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100"
                  >
                    تعديل الأرصدة الافتتاحية بالعملات الثلاث لهذا الحساب
                  </button>
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAccountModal(false);
                  setEditingAccount(null);
                  setAccFormError('');
                }}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg disabled:opacity-50"
              >
                {saving
                  ? 'جارٍ الحفظ...'
                  : editingAccount
                  ? 'حفظ التعديلات'
                  : 'إضافة الحساب'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Voucher Preview with Visual Logo Modal */}
      {previewVoucher && (
        <VoucherPreviewModal
          voucher={previewVoucher}
          parties={parties}
          invoices={invoices}
          vouchers={vouchers}
          settings={settings}
          autoPrint={previewVoucherAutoPrint}
          onClose={() => {
            setPreviewVoucher(null);
            setPreviewVoucherAutoPrint(false);
          }}
          onOpenWhatsApp={(v) => {
            setPreviewVoucher(null);
            setPreviewVoucherAutoPrint(false);
            onWhatsAppVoucher(v, false);
          }}
        />
      )}

      {/* Summary & Detailed Printable Account Statements Modal */}
      {statementConfig && (
        <AccountStatementPrintModal
          accounts={accounts}
          vouchers={vouchers}
          invoices={invoices}
          parties={parties}
          settings={settings}
          initialConfig={statementConfig}
          onClose={() => setStatementConfig(null)}
        />
      )}

      {/* Cashbox / Account Multi-Currency Opening Balance Modal (Manager Only, Positive OR Negative) */}
      {isManager &&
        ((openingModalCashbox && onSetCashboxOpeningBalance) ||
          (openingModalAccount && onSetAccountOpeningBalances)) && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <form
              onSubmit={handleSubmitOpeningBalance}
              className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    الرصيد الافتتاحي —{' '}
                    {openingModalCashbox
                      ? CASHBOX_LABELS[openingModalCashbox]
                      : openingModalAccount?.name}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    صلاحية المدير فقط · يدعم القيم الموجبة (+) والسالبة (-) بجميع العملات بدون خلط
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpeningModalCashbox(null);
                    setOpeningModalAccount(null);
                  }}
                  aria-label="إغلاق"
                  className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
                {openingModalCashbox && (
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setOpeningMode('multi_currency_opening')}
                      className={`py-1.5 px-2 rounded-md font-semibold transition-colors ${
                        openingMode === 'multi_currency_opening'
                          ? 'bg-white text-sky-800 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      الأرصدة الافتتاحية بالعملات الثلاث (+/-)
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpeningMode('opening_voucher')}
                      className={`py-1.5 px-2 rounded-md font-semibold transition-colors ${
                        openingMode === 'opening_voucher'
                          ? 'bg-white text-sky-800 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      ترحيل قيد افتتاحي إضافي (+/-)
                    </button>
                  </div>
                )}

                {openingMode === 'multi_currency_opening' || openingModalAccount ? (
                  <div className="space-y-3">
                    <div className="p-2.5 bg-sky-50/70 border border-sky-200 rounded-lg text-[11px] text-sky-900 leading-relaxed">
                      {openingModalCashbox === 'main' || openingModalAccount?.code === '1101'
                        ? 'الصندوق الافتراضي يعمل بالريال اليمني فقط — عدّل الرصيد الافتتاحي بالريال اليمني (+ موجب أو - سالب) وستُضاف فوقه جميع الحركات المرحلة تلقائياً.'
                        : 'عدّل الرصيد الافتتاحي لكل عملة على حدة (موجب + أو سالب -)؛ تُحفظ كل الحركات والسندات المرحّلة السابقة تلقائياً وتُضاف فوق الرصيد الافتتاحي الجديد.'}
                    </div>
                    {(openingModalCashbox === 'main' || openingModalAccount?.code === '1101'
                      ? (['YER'] as CurrencyCode[])
                      : ALL_CURRENCIES
                    ).map((cur) => {
                      const rawStr = openingMultiValues[cur] ?? '0';
                      const parsed = Number(rawStr);
                      const validNum = Number.isFinite(parsed) ? parsed : 0;
                      const isNeg = validNum < 0;
                      const currentSummary = openingModalCashbox
                        ? cashboxMultiCurrencyMap[openingModalCashbox]?.[cur]
                        : openingModalAccountBalances?.[cur];
                      const movementsNet = currentSummary
                        ? Number(
                            ((Number(currentSummary.closingBalance) || 0) - (Number(currentSummary.openingBalance) || 0)).toFixed(2)
                          )
                        : 0;
                      const projectedClosing = Number((validNum + movementsNet).toFixed(2));
                      return (
                        <div
                          key={cur}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">
                              {CURRENCY_NAMES[cur]} ({CURRENCY_SYMBOLS[cur]})
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setOpeningMultiValues((prev) => ({
                                    ...prev,
                                    [cur]: String(Math.abs(Number(prev[cur]) || 0)),
                                  }))
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                  !isNeg
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white text-slate-600 border-slate-300'
                                }`}
                              >
                                + موجب
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setOpeningMultiValues((prev) => {
                                    const absV = Math.abs(Number(prev[cur]) || 0);
                                    return {
                                      ...prev,
                                      [cur]: absV > 0 ? String(-absV) : '-',
                                    };
                                  })
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                  isNeg
                                    ? 'bg-red-600 text-white border-red-600'
                                    : 'bg-white text-slate-600 border-slate-300'
                                }`}
                              >
                                - سالب
                              </button>
                            </div>
                          </div>
                          <input
                            type="number"
                            step="any"
                            dir="ltr"
                            value={rawStr}
                            onChange={(e) =>
                              setOpeningMultiValues((prev) => ({
                                ...prev,
                                [cur]: e.target.value,
                              }))
                            }
                            placeholder="0 (موجب أو سالب)"
                            className={`w-full px-3 py-2 font-mono-num font-bold bg-white border rounded-lg ${
                              isNeg
                                ? 'border-red-300 text-red-700'
                                : 'border-slate-300 text-slate-900'
                            }`}
                          />
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-600">
                            <span>
                              صافي الحركات المرحلة:{' '}
                              <strong className="font-mono-num" dir="ltr">
                                {formatMoney(movementsNet, cur)}
                              </strong>
                            </span>
                            <span>
                              الرصيد النهائي المتوقع:{' '}
                              <strong
                                className={`font-mono-num ${
                                  projectedClosing < 0 ? 'text-red-700' : 'text-emerald-700'
                                }`}
                                dir="ltr"
                              >
                                {formatMoney(projectedClosing, cur)}
                              </strong>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        ملاحظة التدقيق (اختياري)
                      </label>
                      <input
                        type="text"
                        value={openingNote}
                        onChange={(e) => setOpeningNote(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="p-2.5 bg-sky-50/70 border border-sky-200 rounded-lg text-[11px] text-sky-900">
                      يُنشئ قيداً افتتاحياً محاسبياً متوازناً بين الصندوق وحساب رأس المال (3101) —
                      موجب (مدين للصندوق) أو سالب (دائن على الصندوق).
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setOpeningVoucherSign('positive')}
                        className={`py-2 px-3 rounded-lg font-bold border ${
                          openingVoucherSign === 'positive'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        + موجب (مدين للصندوق)
                      </button>
                      <button
                        type="button"
                        onClick={() => setOpeningVoucherSign('negative')}
                        className={`py-2 px-3 rounded-lg font-bold border ${
                          openingVoucherSign === 'negative'
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        - سالب (دائن على الصندوق)
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">العملة</label>
                        {openingModalCashbox === 'main' ? (
                          <div className="w-full px-3 py-2 border border-emerald-300 bg-emerald-50 text-emerald-900 rounded-lg font-bold text-xs flex items-center justify-between">
                            <span>ريال يمني فقط (ر.ي)</span>
                            <span className="text-[10px] font-semibold text-emerald-700">افتراضي</span>
                          </div>
                        ) : (
                          <select
                            value={openingCurrency}
                            onChange={(e) => setOpeningCurrency(e.target.value as CurrencyCode)}
                            className="w-full px-3 py-2 border border-slate-300 bg-white rounded-lg"
                          >
                            {ALL_CURRENCIES.map((cur) => (
                              <option key={cur} value={cur}>
                                {CURRENCY_NAMES[cur]}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">المبلغ *</label>
                        <input
                          type="number"
                          min={0.01}
                          step="0.01"
                          required
                          value={openingAmount}
                          onChange={(e) => setOpeningAmount(Math.abs(Number(e.target.value) || 0))}
                          className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">تاريخ القيد</label>
                      <input
                        type="date"
                        value={openingDate}
                        onChange={(e) => setOpeningDate(e.target.value)}
                        className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">البيان / الملاحظة</label>
                      <input
                        type="text"
                        value={openingNote}
                        onChange={(e) => setOpeningNote(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                )}
              </div>
              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpeningModalCashbox(null);
                    setOpeningModalAccount(null);
                  }}
                  className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={openingSaving}
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50"
                >
                  {openingSaving ? 'جارٍ الحفظ...' : 'اعتماد الرصيد الافتتاحي'}
                </button>
              </div>
            </form>
          </div>
        )}

      {/* Unified Simple Transfer Modal — Supports ANY Two Accounts, Cashboxes, Customers, or Suppliers */}
      {transferModal && onTransferBetweenAccounts && (() => {
        const fromParty = transferFromKey.startsWith('party:')
          ? parties.find((p) => p.id === transferFromKey.slice(6))
          : undefined;
        const toParty = transferToKey.startsWith('party:')
          ? parties.find((p) => p.id === transferToKey.slice(6))
          : undefined;
        const fromCode = !fromParty && transferFromKey.startsWith('acc:') ? transferFromKey.slice(4) : '';
        const toCode = !toParty && transferToKey.startsWith('acc:') ? transferToKey.slice(4) : '';
        const fromOpt = universalTransferOptions.find((o) => o.value === transferFromKey);
        const toOpt = universalTransferOptions.find((o) => o.value === transferToKey);
        const bothParties = Boolean(fromParty && toParty);
        const mainCashWarning =
          (!fromParty && (fromCode === '1101' || fromCode === '1102') && transferCurrency !== 'YER') ||
          (!toParty && (toCode === '1101' || toCode === '1102') && transferCurrency !== 'YER');

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <form
              onSubmit={handleSubmitTransfer}
              className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-[#111214] text-white shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#D9B23B]/15 border border-[#D9B23B]/40 flex items-center justify-center shrink-0">
                    <ArrowLeftRight className="w-4 h-4 text-[#F4D87B]" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold text-white">
                      تحويل بسيط بين أي حسابين أو طرفين
                    </h3>
                    <p className="text-[11px] text-slate-300">
                      يدعم الصناديق والمحافظ، العملاء والموردين، وحسابات الشجرة بأي اتجاه
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTransferModal(false)}
                  aria-label="إغلاق"
                  className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
                {/* Quick Scope Filter (keeps dropdown short & fast, or choose All) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <span className="text-[11px] font-bold text-slate-600">تصفية القائمة:</span>
                  <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['all', 'الكل (النظام كامل)'],
                        ['cashboxes', 'صناديق ومحافظ'],
                        ['parties', 'عملاء وموردون'],
                        ['accounts', 'حسابات الشجرة'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setTransferScopeFilter(k)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                          transferScopeFilter === k
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Unified Two-Entity Selection (Supports ANY pair in the system) */}
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-800 mb-1">
                        من (الصادر / الدائن) *
                      </label>
                      <SearchableSelect
                        options={filteredUniversalTransferOptions}
                        value={transferFromKey}
                        onChange={(k) => handleSelectTransferSide('from', k || '')}
                        placeholder="ابحث عن أي صندوق، عميل، مورد، أو حساب..."
                        searchPlaceholder="اكتب الاسم أو رقم الحساب أو الهاتف..."
                        advanceOnEnterSelect={false}
                      />
                      {fromOpt && (
                        <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between gap-2 px-1">
                          <span>{fromOpt.subLabel}</span>
                          {fromOpt.meta && (
                            <span className="font-mono-num font-bold text-slate-700" dir="ltr">
                              {fromOpt.meta}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block font-bold text-slate-800 mb-1">
                        إلى (الوارد / المدين) *
                      </label>
                      <SearchableSelect
                        options={filteredUniversalTransferOptions}
                        value={transferToKey}
                        onChange={(k) => handleSelectTransferSide('to', k || '')}
                        placeholder="ابحث عن أي صندوق، عميل، مورد، أو حساب..."
                        searchPlaceholder="اكتب الاسم أو رقم الحساب أو الهاتف..."
                        advanceOnEnterSelect={false}
                      />
                      {toOpt && (
                        <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between gap-2 px-1">
                          <span>{toOpt.subLabel}</span>
                          {toOpt.meta && (
                            <span className="font-mono-num font-bold text-slate-700" dir="ltr">
                              {toOpt.meta}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        const tmp = transferFromKey;
                        setTransferFromKey(transferToKey);
                        setTransferToKey(tmp);
                      }}
                      className="px-3.5 py-1.5 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg inline-flex items-center gap-1.5 border border-slate-200"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>عكس الاتجاه</span>
                    </button>
                  </div>
                </div>

                {/* Live Accounting Preview Banner */}
                {fromOpt && toOpt && Number(transferAmount) > 0 && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-800">
                      <span>
                        مدين (+): <span className="text-emerald-700">{toOpt.label}</span>
                      </span>
                      <span className="text-slate-400">⇄</span>
                      <span>
                        دائن (-): <span className="text-amber-800">{fromOpt.label}</span>
                      </span>
                    </div>
                    {mainCashWarning && (
                      <div className="text-[10px] font-semibold text-amber-800">
                        ملاحظة: الصندوق الرئيسي بالريال اليمني — سيتم تحويل حركته تلقائياً إلى معادل YER حسب سعر الصرف.
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">التاريخ</label>
                    <div className="flex items-stretch border border-slate-300 rounded-lg overflow-hidden bg-white">
                      <input
                        type="date"
                        value={transferDate}
                        onChange={(e) => setTransferDate(e.target.value)}
                        className="flex-1 min-w-0 px-2 py-2 font-mono-num border-0"
                      />
                      <div className="flex flex-col border-r border-slate-200 bg-slate-50 w-6 shrink-0">
                        <button
                          type="button"
                          onClick={() => setTransferDate(addDaysISO(transferDate || todayISO(), 1))}
                          title="تقديم التاريخ يوماً (+1)"
                          aria-label="تقديم تاريخ التحويل يوماً"
                          className="flex-1 flex items-center justify-center text-slate-700 hover:bg-amber-100 border-b border-slate-200"
                        >
                          <ChevronUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setTransferDate(addDaysISO(transferDate || todayISO(), -1))}
                          title="ترجيع التاريخ يوماً (-1)"
                          aria-label="ترجيع تاريخ التحويل يوماً"
                          className="flex-1 flex items-center justify-center text-slate-600 hover:bg-amber-100"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">العملة</label>
                    <select
                      value={transferCurrency}
                      onChange={(e) => setTransferCurrency(e.target.value as CurrencyCode)}
                      className="w-full px-2.5 py-2 border border-slate-300 bg-white rounded-lg font-medium"
                    >
                      {ALL_CURRENCIES.map((cur) => (
                        <option key={cur} value={cur}>
                          {CURRENCY_NAMES[cur]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">المبلغ المحوَّل *</label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        required
                        value={transferAmount || ''}
                        placeholder="0"
                        onChange={(e) => setTransferAmount(Number(e.target.value) || 0)}
                        className="flex-1 min-w-0 px-2.5 py-2 font-mono-num font-bold border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        tabIndex={-1}
                        data-enter-skip="true"
                        onClick={() =>
                          setCalcTarget({
                            label: 'حساب المبلغ المحوَّل',
                            initialValue: transferAmount || 0,
                            currencySymbol: CURRENCY_SYMBOLS[transferCurrency],
                            onApply: (val, mode) =>
                              setTransferAmount((prev) =>
                                mode === 'add' ? Number(((prev || 0) + val).toFixed(2)) : val
                              ),
                          })
                        }
                        title="آلة حاسبة للمبلغ المحوَّل"
                        className="p-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg shrink-0"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">عمولة تحويل (اختياري)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={transferFee || ''}
                      placeholder="0"
                      onChange={(e) => setTransferFee(Number(e.target.value) || 0)}
                      className="w-full px-2.5 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">البيان / رقم الحوالة / ملاحظة</label>
                  <input
                    type="text"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    placeholder="مثال: تحويل رصيد أو تغذية حساب أو رقم الحوالة المرجعي"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transferSendWa}
                      onChange={(e) => setTransferSendWa(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 shrink-0"
                    />
                    <span className="font-bold text-emerald-950 inline-flex items-center gap-1.5">
                      <MessageCircle className="w-4 h-4 text-emerald-700" />
                      <span>إرسال رسالة واتساب بتفاصيل عملية التحويل تلقائياً</span>
                    </span>
                  </label>

                  {transferSendWa && (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-emerald-900 mb-1">
                            {fromParty
                              ? `رقم واتساب (${fromParty.name})`
                              : toParty
                              ? `رقم واتساب (${toParty.name})`
                              : 'رقم واتساب المستلم / الإدارة'}
                          </label>
                          <input
                            type="text"
                            dir="ltr"
                            value={transferWaPhone}
                            onChange={(e) => setTransferWaPhone(e.target.value)}
                            placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                            className="w-full px-3 py-1.5 font-mono-num bg-white border border-emerald-300 rounded-lg"
                          />
                        </div>
                        {(bothParties || transferWaPhone2.trim() !== '') && (
                          <div>
                            <label className="block text-[11px] font-medium text-emerald-900 mb-1">
                              {toParty ? `رقم واتساب (${toParty.name})` : 'رقم واتساب إضافي'}
                            </label>
                            <input
                              type="text"
                              dir="ltr"
                              value={transferWaPhone2}
                              onChange={(e) => setTransferWaPhone2(e.target.value)}
                              placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                              className="w-full px-3 py-1.5 font-mono-num bg-white border border-emerald-300 rounded-lg"
                            />
                          </div>
                        )}
                      </div>
                      {(settings.whatsappFallbackPhone || settings.companyPhone) && (
                        <label className="flex items-center gap-2 text-[11px] text-emerald-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={transferSendCopyOwner}
                            onChange={(e) => setTransferSendCopyOwner(e.target.checked)}
                            className="w-3.5 h-3.5 accent-emerald-600"
                          />
                          <span>
                            إرسال نسخة أيضاً لرقم الإدارة ({settings.whatsappFallbackPhone || settings.companyPhone})
                          </span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransferModal(false)}
                  className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={transferSaving}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>
                    {transferSaving
                      ? 'جارٍ تنفيذ التحويل...'
                      : transferSendWa
                      ? 'تنفيذ التحويل وإرسال واتساب'
                      : 'تنفيذ التحويل وترحيل القيد'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Delete Voucher Warning Confirmation Modal */}
      {pendingDeleteVoucher && onDeleteVoucher && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-red-300 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 bg-red-50 border-b border-red-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
              <h3 className="font-display text-base font-bold text-red-900">
                تحذير قبل حذف السند المحاسبي
              </h3>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">
                هل أنت متأكد من حذف السند رقم{' '}
                <span className="font-mono-num text-red-700">{pendingDeleteVoucher.voucherNo}</span>{' '}
                بمبلغ{' '}
                <span className="font-mono-num text-red-700" dir="ltr">
                  {formatMoney(pendingDeleteVoucher.totalAmount, pendingDeleteVoucher.currency)}
                </span>
                ؟
              </p>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 leading-relaxed">
                سيتم حذف السند نهائياً وعكس أثره المحاسبي على أرصدة الصناديق والحسابات والطرف المرتبط. لا يمكن التراجع عن هذه العملية بعد تأكيدها.
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteVoucher(null)}
                disabled={deletingVoucher}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteVoucher()}
                disabled={deletingVoucher}
                className="px-4 py-2 text-xs font-bold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingVoucher ? 'جارٍ الحذف...' : 'نعم، احذف السند نهائياً'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Popup Accounting Calculator Modal (Transfers Computed Total Directly Into Voucher) */}
      <VoucherCalculatorModal target={calcTarget} onClose={() => setCalcTarget(null)} />

      {/* AI PDF / Image / Excel Voucher Import & Inline Editor Modal */}
      {pdfVoucherImportOpen && (
        <PdfVoucherImportModal
          accounts={accounts}
          parties={parties}
          vouchers={vouchers}
          settings={settings}
          defaultCashbox={cashbox}
          defaultCurrency={vCurrency}
          defaultVoucherTypeFilter={
            vouchersMode === 'create' && (voucherType === 'receipt' || voucherType === 'payment')
              ? voucherType
              : 'all'
          }
          onCreateVoucher={onCreateVoucher}
          onQuickCreateParty={onQuickCreateParty}
          onWhatsAppVoucher={onWhatsAppVoucher}
          onInsertIntoBuilder={(importedRows: ParsedVoucherRow[], mode) => {
            if (!importedRows.length) return;
            const targetType: 'receipt' | 'payment' =
              mode === 'receipt'
                ? 'receipt'
                : mode === 'payment'
                ? 'payment'
                : importedRows[0].voucherType;
            const strictRows = importedRows.filter((r) => r.voucherType === targetType);
            if (!strictRows.length) return;

            if (
              (voucherType === 'receipt' || voucherType === 'payment') &&
              voucherType !== targetType
            ) {
              voucherDraftsByTypeRef.current[voucherType] = {
                rows: voucherRows,
                description,
              };
            }

            const first = strictRows[0];
            const effectiveCashbox: CashboxType =
              first.cashbox === 'main' && first.currency !== 'YER' && first.cashboxCurrency !== 'YER'
                ? 'kuraimi'
                : first.cashbox;
            const effectiveCashboxCurrency: CurrencyCode =
              effectiveCashbox === 'main' ? 'YER' : first.cashboxCurrency || first.currency;
            const nextDesc =
              String(first.note || '').trim() ||
              first.description ||
              (targetType === 'receipt'
                ? 'سند قبض مستورد من خانة الدائن (PDF)'
                : 'سند صرف مستورد من خانة المدين (PDF)');
            const firstDate = first.date || todayISO();
            const nextRows: VoucherRowDraft[] = strictRows.map((row) => {
              const rowCashCur: CurrencyCode =
                effectiveCashbox === 'main' ? 'YER' : row.cashboxCurrency || row.currency;
              const rowDate = row.date || firstDate;
              const matchedParty =
                (row.partyId ? parties.find((p) => p.id === row.partyId) : undefined) ||
                (row.partyName
                  ? parties.find(
                      (p) =>
                        String(p.name || '').trim().toLowerCase() ===
                        String(row.partyName || '').trim().toLowerCase()
                    )
                  : undefined);
              const explicitRowNote = String(row.note || '').trim();
              const baseMemo =
                explicitRowNote || row.description || (row.partyName ? `طرف: ${row.partyName}` : '');
              const memoWithDate =
                rowDate && rowDate !== firstDate && !baseMemo.includes(rowDate)
                  ? `${baseMemo ? `${baseMemo} ` : ''}[تاريخ: ${rowDate}]`
                  : baseMemo;
              return {
                id: makeDraftRowId('vr'),
                partyId: matchedParty?.id || row.partyId || '',
                accountCode:
                  row.accountCode ||
                  matchedParty?.accountCode ||
                  (targetType === 'receipt' ? '1201' : '5201'),
                currency: row.currency,
                amount: row.amount,
                cashboxCurrency: rowCashCur,
                cashboxAmount:
                  row.currency === rowCashCur
                    ? row.amount
                    : computeCrossCurrencyConverted(row.amount, row.currency, rowCashCur, rowDate),
                cashboxAmountManual: false,
                memo: memoWithDate,
                note: explicitRowNote || memoWithDate,
              };
            });

            voucherDraftsByTypeRef.current[targetType] = {
              rows: nextRows,
              description: nextDesc,
            };

            const firstLinkedParty = nextRows[0]?.partyId
              ? parties.find((p) => p.id === nextRows[0].partyId)
              : undefined;

            setEditingVoucher(null);
            setVoucherType(targetType);
            setVDate(first.date || todayISO());
            setCashbox(effectiveCashbox);
            setVCurrency(first.currency);
            setVCashboxCurrency(effectiveCashboxCurrency);
            setDescription(nextDesc);
            setVoucherRows(nextRows);
            if (firstLinkedParty?.phone) {
              setPartyPhone(firstLinkedParty.phone);
            }
            setQEntryEditingRowId(null);
            setQEntryAmount('');
            setQEntryPartyId('');
            setQEntrySearch('');
            setQEntryMemo('');
            setQEntryNote('');
            setAutoSendWhatsapp(true);
            setTab('vouchers');
            setVouchersMode('create');
            setPdfVoucherImportOpen(false);
            const linkedRowsCount = strictRows.filter((r) => Boolean(r.partyId) || r.matchConfidence !== 'unmatched').length;
            setOperationFeedback({
              kind: 'success',
              text: `تم إدراج ${strictRows.length} سطر في وضع ${
                targetType === 'receipt' ? 'القبض (خانة الدائن)' : 'الصرف (خانة المدين)'
              } لحاله وربط ${linkedRowsCount} منها بحسابات موجودة — عند الضغط على «إضافة وترحيل» سيتم إرسال واتساب تلقائياً.`,
            });
          }}
          onClose={() => setPdfVoucherImportOpen(false)}
        />
      )}

      {/* Floating 2-second Balance Toast on Receipt / Payment Voucher Selection */}
      {balanceToast && (
        <div
          className="fixed top-5 left-1/2 -translate-x-1/2 z-[9999] pointer-events-none"
          dir="rtl"
          role="status"
          aria-live="polite"
        >
          <div className="bg-slate-900/95 text-white border border-amber-400/60 shadow-2xl rounded-xl px-4 py-2.5 flex items-center gap-3 backdrop-blur-xs">
            <div className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
            <div className="text-xs leading-tight">
              <div className="font-bold text-amber-200">{balanceToast.name}</div>
              <div className="mt-0.5 text-slate-200">
                الرصيد المتبقي:{' '}
                <strong className="font-mono-num text-white font-extrabold" dir="ltr">
                  {balanceToast.balanceText}
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Danger Warning Confirmation Dialog on Mobile (v2.46.0) */}
      {mobileDangerConfirm && (
        <div
          className="fixed inset-0 z-[9999] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          dir="rtl"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl border-2 border-red-500 shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-l from-red-600 via-red-700 to-amber-700 px-4 py-3 text-white flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="font-display font-extrabold text-sm">{MOBILE_VOUCHER_DANGER_TITLE}</h3>
            </div>
            <div className="p-4 space-y-3 text-right">
              <p className="text-xs font-bold leading-relaxed text-red-950 bg-red-50 border border-red-200 rounded-xl p-3">
                {MOBILE_VOUCHER_DANGER_MESSAGE}
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-semibold">العملية:</span>
                  <span className="font-extrabold text-slate-900">{mobileDangerConfirm.label}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-semibold">الحساب / الطرف:</span>
                  <span className="font-extrabold text-slate-900 truncate">{mobileDangerConfirm.partyText}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-semibold">المبلغ والعملة:</span>
                  <span className="font-mono-num font-extrabold text-red-700" dir="ltr">
                    {mobileDangerConfirm.amountText}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void mobileDangerConfirm.onConfirm()}
                  className="py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>تأكيد الحفظ والمزامنة</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setMobileDangerConfirm(null)}
                  className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold"
                >
                  إلغاء ومراجعة
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
