import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualWindow } from '../ui/VirtualRows';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  DollarSign,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  FileUp,
  Loader2,
  MessageCircle,
  MessageSquare,
  Pencil,
  PhoneCall,
  Plus,
  Printer,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  AutoTextChannel,
  AutoTextLogEntry,
  AutoTextRecipient,
  AutoTextSimSlot,
  AutoTextTask,
  DEBT_REMINDER_NO_AMOUNT_TEMPLATE,
  DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
  DEFAULT_SIM_SMS_DEBT_TEMPLATE,
  formatLocalDateTimeInput,
  isAndroidDevice,
  isValidAutoTextPhone,
  renderUnmixedAutoTextMessage,
} from '../../lib/autoTextEngine';
import {
  buildSmsUrl,
  buildStaffDebtAlertMessage,
  buildWhatsAppDirectChatUrl,
  buildWhatsAppUrl,
  cleanPhoneForSave,
  DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE,
  getCountryPrefix,
  getDefaultPhonePrefix,
  isLegacyNoAmountDebtTemplate,
  normalizeWhatsAppPhone,
  openInstalledWhatsAppApp,
  openWhatsAppDirectChat,
} from '../../lib/whatsapp';
import { suppressBeforeUnloadTemporarily } from '../../lib/navigationSafety';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { SequentialQueueBar } from '../SequentialQueueBar';
import {
  SequentialContactItem,
  SequentialContactMode,
  useSequentialContactQueue,
} from '../../hooks/useSequentialContactQueue';
import {
  dispatchSystemBarNotification,
  requestSystemNotificationPermission,
} from '../../lib/systemNotifications';
import {
  buildDetailedStatementWhatsAppMessage,
  dispatchStatementPdfToWhatsApp,
  generateAccountStatementPdfFile,
  PdfStatementPayload,
  printAccountStatementPdf,
  savePdfDocumentToDevice,
} from '../../lib/statementPdf';
import {
  computeAllPartiesMultiCurrencyMap,
  computePartyMultiCurrencyStatement,
  computePartySortMetrics,
  CurrencyBalanceSummary,
  MultiCurrencyStatementResult,
  PartySortMetrics,
  SUPPORTED_CURRENCIES,
} from '../../lib/multiCurrencyStatement';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';
import { pushAutoSendSettingsToRelay } from '../../lib/realtimeSyncRelay';
import {
  Account,
  AccountType,
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CashboxType,
  computeNextReminderDate,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CURRENCY_SYMBOLS,
  CurrencyCode,
  DEBT_CHANNEL_LABELS,
  DEBT_FREQUENCY_LABELS,
  DebtReminderChannel,
  DebtReminderFrequency,
  formatMoney,
  getCashboxAccountCode,
  getEffectiveRates,
  getEffectiveRatesForDate,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  Party,
  Product,
  realTodayISO,
  RepairCard,
  resolveCurrencyCreditLimit,
  sanitizeCreditLimits,
  subscribePinnedTransactionDate,
  todayISO,
  Voucher,
  VoucherLine,
  VoucherType,
  WorkspaceSettings,
} from '../../types/amh';
import { ContactPickerButton } from '../ContactPickerButton';
import { InstantCustomSendModal } from '../InstantCustomSendModal';
import { SmartPdfAccountsImportModal } from '../SmartPdfAccountsImportModal';
import { BackgroundWhatsAppPanel } from '../BackgroundWhatsAppPanel';
import {
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  requestExpandBackgroundWaPanel,
  sendBackgroundWaBatch,
  sendBackgroundWaDocument,
  sendBackgroundWaMessage,
} from '../../lib/whatsappBackgroundClient';
import { requestSendConfirmation } from '../../lib/preSendConfirmBus';
import { AutoTextWorkspace } from './AutoTextWorkspace';
import {
  MobileSyncStatusInfo,
  MuhasibBottomTab,
  MuhasibSoftMobileView,
} from './MuhasibSoftMobileView';
import { isPhoneDevice, isPhoneReadOnlyMode, notifyPhoneReadOnlyBlocked } from '../../lib/appMode';
import type { GlobalAutoTextSchedulerController } from '../../hooks/useGlobalAutoTextScheduler';
import type { DailyBackupController } from '../../hooks/useDailyBackup';

interface Props {
  parties: Party[];
  accounts: Account[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  repairs?: RepairCard[];
  installments?: InstallmentContract[];
  imeis?: ImeiRecord[];
  products?: Product[];
  dailyBackup?: DailyBackupController;
  settings: WorkspaceSettings;
  isStandaloneApp?: boolean;
  onCreateParty?: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onSaveSettings: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
  onCollectVoucher: (input: {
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
  onWhatsAppVoucher: (voucher: Voucher, autoTriggered?: boolean) => void;
  onOpenAutoQueue?: () => void;
  scheduler: GlobalAutoTextSchedulerController;
  syncState?: MobileSyncStatusInfo;
  onTriggerSyncNow?: () => Promise<void> | void;
  onWipePhoneAndPullFromPc?: () => Promise<{
    ok: boolean;
    counts?: Record<string, number>;
    localBalanceChecksum?: string;
    remoteBalanceChecksum?: string;
    checksumMatched?: boolean;
    error?: string;
  }>;
  onDismissSyncToast?: () => void;
  onCreateAccount?: (input: {
    code: string;
    name: string;
    parentCode?: string;
    type: AccountType;
    isGroup: boolean;
    balance: number;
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
    }
  ) => Promise<{ ok: boolean; error?: string } | void>;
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
}

type MainWorkspaceTab = 'customers' | 'autotext' | 'settings';
type FilterKey = 'all' | 'debtors' | 'due_overdue' | 'scheduled' | 'settled' | 'all_parties';
type SortKey =
  | 'due_first'
  | 'highest_debt'
  | 'oldest'
  | 'last_payment'
  | 'name_asc'
  | 'no_phone_first';

export function DebtCollectionsView({
  parties,
  accounts,
  invoices = [],
  vouchers = [],
  repairs = [],
  installments = [],
  imeis = [],
  products = [],
  dailyBackup,
  settings,
  isStandaloneApp = false,
  onCreateParty,
  onUpdateParty,
  onSaveSettings,
  onCollectVoucher,
  onUpdateVoucher,
  onWhatsAppVoucher,
  onOpenAutoQueue,
  scheduler,
  syncState,
  onTriggerSyncNow,
  onWipePhoneAndPullFromPc,
  onDismissSyncToast,
  onCreateAccount,
  onUpdateAccount,
  onRecordQuickExpense,
}: Props) {
  const today = todayISO();
  const realToday = realTodayISO();
  const countryCode = settings.whatsappCountryCode || '967';
  const countryPrefix = getCountryPrefix(countryCode);

  const {
    autoTasks,
    setAutoTasks,
    autoLogs,
    setAutoLogs,
    customTemplates,
    setCustomTemplates,
    autoAccessibility,
    setAutoAccessibility,
    customerAutoSchedule,
    setCustomerAutoSchedule,
    simSmsAutoSchedule,
    setSimSmsAutoSchedule,
    activeRunner,
    activeSmsRunner,
    pendingConfirmTask,
    wakeLockActive,
    nowMs,
    notifFeedback,
    setNotifFeedback,
    bgWaStatus,
    canRunBgOnThisDevice,
    nativeSmsBridgePresent,
    nativeSmsPermissionGranted,
    requestNativeSmsPermission,
    startRunnerForTask,
    handleConfirmPendingTask,
    handleRunnerControl,
    handleSmsRunnerControl,
    handleSaveAutoTextTask: saveAutoTextTaskGlobal,
    handleResendLogEntry,
    handleMarkReminderDispatched,
    resetAttemptedCache,
    resetSimSmsAttemptedCache,
    handleQuickSmsFrequencyChange,
    runSimSmsNowForTargets,
    buildCleanCustomerSmsUrl,
    omarDailySchedule,
    setOmarDailySchedule,
    sendingOmarReport,
    sendOmarDailyReportNow,
    downloadOmarCustomersPdfNow,
    buildOmarAllCustomersReportText,
  } = scheduler;

  const [showOmarReportPreview, setShowOmarReportPreview] = useState(false);
  const [showAutoScheduleDrawer, setShowAutoScheduleDrawer] = useState(false);

  const [uiMode, setUiMode] = useState<'muhasib' | 'classic'>(() =>
    isStandaloneApp || isPhoneDevice() ? 'muhasib' : 'classic'
  );
  const [muhasibBottomTab, setMuhasibBottomTab] = useState<MuhasibBottomTab>('accounts');
  const [visitedMuhasibAutotext, setVisitedMuhasibAutotext] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<MainWorkspaceTab>('customers');
  const [visitedClassicTabs, setVisitedClassicTabs] = useState<Set<MainWorkspaceTab>>(
    () => new Set(['customers'])
  );
  const [filter, setFilter] = useState<FilterKey>('all');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('due_first');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 160);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const classicSeqQueue = useSequentialContactQueue();
  const classicLongPressTimerRef = useRef<number | null>(null);
  const classicLongPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const classicLongPressTriggeredRef = useRef(false);
  const customersCardRef = useRef<HTMLDivElement | null>(null);
  const prevMuhasibAutotextRef = useRef<boolean>(false);
  const muhasibAutotextScrollRef = useRef<{ main: number; autotext: number }>({
    main: 0,
    autotext: 0,
  });
  const prevClassicTabRef = useRef<MainWorkspaceTab>('customers');
  const classicTabScrollRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const isAutoNow = uiMode === 'muhasib' && muhasibBottomTab === 'autotext';
    if (isAutoNow) {
      setVisitedMuhasibAutotext(true);
    }
    if (uiMode === 'muhasib' && prevMuhasibAutotextRef.current !== isAutoNow && typeof window !== 'undefined') {
      if (isAutoNow) {
        muhasibAutotextScrollRef.current.main = window.scrollY;
      } else {
        muhasibAutotextScrollRef.current.autotext = window.scrollY;
      }
      prevMuhasibAutotextRef.current = isAutoNow;
      const savedY = isAutoNow
        ? muhasibAutotextScrollRef.current.autotext
        : muhasibAutotextScrollRef.current.main;
      const rafId = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    prevMuhasibAutotextRef.current = isAutoNow;
  }, [uiMode, muhasibBottomTab]);

  useEffect(() => {
    setVisitedClassicTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
    if (uiMode === 'classic' && prevClassicTabRef.current !== activeTab && typeof window !== 'undefined') {
      classicTabScrollRef.current[prevClassicTabRef.current] = window.scrollY;
      prevClassicTabRef.current = activeTab;
      const savedY = classicTabScrollRef.current[activeTab] ?? 0;
      const rafId = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    prevClassicTabRef.current = activeTab;
  }, [uiMode, activeTab]);

  const handleSearchInputChange = (nextValue: string) => {
    setSearch(nextValue);
    setClassicVisibleCount(30);
    if (nextValue.trim() && customersCardRef.current && typeof window !== 'undefined') {
      const headerOffset = isStandaloneApp ? 52 : 44;
      const rect = customersCardRef.current.getBoundingClientRect();
      if (rect.top < headerOffset) {
        const targetY = Math.max(0, window.scrollY + rect.top - headerOffset - 4);
        window.scrollTo({ top: targetY, behavior: 'auto' });
      }
    }
  };

  // Manager & Staff Reminder Phones Panel (Synced via useEffect when Firestore loads)
  const [managerPhone, setManagerPhone] = useState(
    settings.managerReminderPhone || settings.companyPhone || '+967771418679'
  );
  const [staffPhones, setStaffPhones] = useState<string[]>(settings.staffReminderPhones || []);
  const [newStaffPhone, setNewStaffPhone] = useState(() => getDefaultPhonePrefix(countryCode));
  const [savingPhones, setSavingPhones] = useState(false);
  const [phonesSavedNotice, setPhonesSavedNotice] = useState(false);

  // Silent Background WhatsApp Status (Zero-UI auto sending without opening WhatsApp app)
  const [sendingSingleBgId, setSendingSingleBgId] = useState<string | null>(null);
  const [sendingBatchBg, setSendingBatchBg] = useState(false);
  const [showDesktopBgPanelOverride, setShowDesktopBgPanelOverride] = useState(false);

  useEffect(() => {
    if (settings.managerReminderPhone || settings.companyPhone) {
      setManagerPhone(settings.managerReminderPhone || settings.companyPhone || '+967771418679');
    }
  }, [settings.managerReminderPhone, settings.companyPhone]);

  useEffect(() => {
    if (Array.isArray(settings.staffReminderPhones)) {
      setStaffPhones(settings.staffReminderPhones);
    }
  }, [settings.staffReminderPhones]);

  // Automatic Customer Debt Reminder Message Template
  const resolveActiveDebtTemplate = (stored?: string) => {
    const clean = (stored || '').trim();
    if (isLegacyNoAmountDebtTemplate(clean)) {
      return DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE;
    }
    return clean;
  };
  const [debtTemplate, setDebtTemplate] = useState(() =>
    resolveActiveDebtTemplate(settings.whatsappDebtReminderTemplate)
  );
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateSavedNotice, setTemplateSavedNotice] = useState(false);

  useEffect(() => {
    setDebtTemplate(resolveActiveDebtTemplate(settings.whatsappDebtReminderTemplate));
  }, [settings.whatsappDebtReminderTemplate]);

  // Opening Balance / Add Customer Modal
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [openingTargetParty, setOpeningTargetParty] = useState<Party | null>(null);
  const [opName, setOpName] = useState('');
  const [opPhone, setOpPhone] = useState(() => getDefaultPhonePrefix(countryCode));
  const [opCategory, setOpCategory] = useState('عميل تجزئة');
  const [opNotes, setOpNotes] = useState('');
  const [opYerAmt, setOpYerAmt] = useState('');
  const [opYerDir, setOpYerDir] = useState<'debit' | 'credit'>('debit');
  const [opSarAmt, setOpSarAmt] = useState('');
  const [opSarDir, setOpSarDir] = useState<'debit' | 'credit'>('debit');
  const [opUsdAmt, setOpUsdAmt] = useState('');
  const [opUsdDir, setOpUsdDir] = useState<'debit' | 'credit'>('debit');
  const [opEnableReminder, setOpEnableReminder] = useState(false);
  const [opReminderFreq, setOpReminderFreq] = useState<DebtReminderFrequency>('weekly');
  const [savingOpening, setSavingOpening] = useState(false);

  // Per-Customer Schedule Modal
  const [editingCustomer, setEditingCustomer] = useState<Party | null>(null);
  const [editEnabled, setEditEnabled] = useState(true);
  const [editFreq, setEditFreq] = useState<DebtReminderFrequency>('daily');
  const [editChannel, setEditChannel] = useState<DebtReminderChannel>('whatsapp');
  const [editNotifyStaff, setEditNotifyStaff] = useState(true);
  const [editNextDate, setEditNextDate] = useState(realToday);
  const [editNote, setEditNote] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editCreditLimits, setEditCreditLimits] = useState<Record<CurrencyCode, string>>({
    YER: '0',
    SAR: '0',
    USD: '0',
  });
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Quick Staff Alert Modal
  const [staffAlertCustomer, setStaffAlertCustomer] = useState<Party | null>(null);

  // Quick Collect Payment Modal (cashbox defaults to Yemeni Riyal YER with auto-conversion)
  const DEFAULT_CASHBOX_CURRENCY: CurrencyCode = 'YER';
  const [collectCustomer, setCollectCustomer] = useState<Party | null>(null);
  const [collectCurrency, setCollectCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [collectAmount, setCollectAmount] = useState(0);
  const [collectCashbox, setCollectCashbox] = useState<CashboxType>('main');
  const [collectCashboxCurrency, setCollectCashboxCurrency] = useState<CurrencyCode>(DEFAULT_CASHBOX_CURRENCY);
  const [collectCashboxAmountOverride, setCollectCashboxAmountOverride] = useState(0);
  const [collectCashboxAmountManual, setCollectCashboxAmountManual] = useState(false);
  const [editingCollectionVoucher, setEditingCollectionVoucher] = useState<Voucher | null>(null);
  const [collectDate, setCollectDate] = useState(today);
  useEffect(() => {
    return subscribePinnedTransactionDate(() => {
      if (!editingCollectionVoucher) {
        setCollectDate(todayISO());
      }
    });
  }, [editingCollectionVoucher]);
  const [collectNote, setCollectNote] = useState('');
  const [collectAutoWa, setCollectAutoWa] = useState(true);
  const [collecting, setCollecting] = useState(false);

  const computeCollectCashboxConverted = (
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
    const inBase = srcCur === baseCur ? clean : convertToBase(clean, Number(rates[srcCur]) || 1);
    if (dstCur === baseCur) return Number(inBase.toFixed(2));
    return convertBaseToForeign(inBase, Number(rates[dstCur]) || 1);
  };

  const effectiveCollectCashboxAmount = collectCashboxAmountManual
    ? Number(collectCashboxAmountOverride) || 0
    : computeCollectCashboxConverted(
        collectAmount,
        collectCurrency,
        collectCashboxCurrency,
        collectDate
      );

  // Account Statement Modal
  const [statementCustomer, setStatementCustomer] = useState<Party | null>(null);
  const [stmtFromDate, setStmtFromDate] = useState('');
  const [stmtToDate, setStmtToDate] = useState('');
  const [stmtCurrencyFilter, setStmtCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [stmtIncludeDetails, setStmtIncludeDetails] = useState(true);
  const [stmtBusy, setStmtBusy] = useState<'download' | 'whatsapp' | null>(null);
  const [busyPdfPartyId, setBusyPdfPartyId] = useState<string | null>(null);
  const [stmtNotice, setStmtNotice] = useState<{ text: string; whatsappUrl?: string } | null>(null);

  // =========================================================================
  // AUTOTEXT COMPOSER UI STATE (Engine & Watchers live globally in App Shell!)
  // =========================================================================
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<AutoTextTask | null>(null);
  const [composerPrefillRecipients, setComposerPrefillRecipients] = useState<
    AutoTextRecipient[] | null
  >(null);
  const [composerPrefillTemplate, setComposerPrefillTemplate] = useState<string | undefined>(
    undefined
  );
  const [composerPrefillChannel, setComposerPrefillChannel] = useState<
    AutoTextChannel | undefined
  >(undefined);

  // Instant Custom Send Modal & Smart PDF Accounts Importer Modal
  const [instantSendModalOpen, setInstantSendModalOpen] = useState(false);
  const [smartPdfModalOpen, setSmartPdfModalOpen] = useState(false);

  // Progressive visible rows limit in classic view for 60fps mobile scroll
  const [classicVisibleCount, setClassicVisibleCount] = useState<number>(30);

  // =========================================================================
  // PARTIES & MULTI-CURRENCY COMPUTATIONS (SHOW ALL CUSTOMERS COMPLETELY!)
  // =========================================================================
  const customerAccounts = useMemo(
    () =>
      parties.filter(
        (p) => (p as { isDeleted?: boolean }).isDeleted !== true && p.partyType !== 'supplier'
      ),
    [parties]
  );

  // Reuse the shared multi-currency statement map from the global scheduler so totals match 1:1 without duplicate full-ledger scans
  const partyMultiCurrencyMap = useMemo(() => {
    if (scheduler?.partyMultiCurrencyMap) {
      return scheduler.partyMultiCurrencyMap;
    }
    return computeAllPartiesMultiCurrencyMap(parties, invoices, vouchers, settings, {
      includeDetails: false,
    });
  }, [scheduler?.partyMultiCurrencyMap, parties, invoices, vouchers, settings]);

  useMobileBackHandler(showOmarReportPreview, () => setShowOmarReportPreview(false), 30);
  useMobileBackHandler(showAutoScheduleDrawer, () => setShowAutoScheduleDrawer(false), 26);
  useMobileBackHandler(openingModalOpen, () => setOpeningModalOpen(false), 25);
  useMobileBackHandler(Boolean(editingCustomer), () => setEditingCustomer(null), 25);
  useMobileBackHandler(Boolean(staffAlertCustomer), () => setStaffAlertCustomer(null), 25);
  useMobileBackHandler(Boolean(collectCustomer), () => setCollectCustomer(null), 25);
  useMobileBackHandler(Boolean(statementCustomer), () => setStatementCustomer(null), 22);
  useMobileBackHandler(composerOpen, () => setComposerOpen(false), 22);
  useMobileBackHandler(instantSendModalOpen, () => setInstantSendModalOpen(false), 22);
  useMobileBackHandler(smartPdfModalOpen, () => setSmartPdfModalOpen(false), 22);
  useMobileBackHandler(uiMode === 'classic', () => setUiMode('muhasib'), 8);
  useMobileBackHandler(
    uiMode === 'classic' && activeTab !== 'customers',
    () => setActiveTab('customers'),
    9
  );
  useMobileBackHandler(
    uiMode === 'muhasib' && muhasibBottomTab !== 'accounts',
    () => setMuhasibBottomTab('accounts'),
    7
  );

  const partyMetricsMap = useMemo(() => {
    const map = new Map<string, PartySortMetrics>();
    for (const p of parties) {
      map.set(
        p.id,
        computePartySortMetrics(p, partyMultiCurrencyMap.get(p.id), currencyFilter, settings)
      );
    }
    return map;
  }, [parties, partyMultiCurrencyMap, currencyFilter, settings]);

  const partyById = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of parties) map.set(p.id, p);
    return map;
  }, [parties]);

  const getPartyCurrencySummaries = (p: Party): CurrencyBalanceSummary[] => {
    const res = partyMultiCurrencyMap.get(p.id);
    return res ? res.currencySummaries : [];
  };

  const getPartyPositiveCurrencySummaries = (p: Party): CurrencyBalanceSummary[] => {
    return getPartyCurrencySummaries(p).filter((s) => s.closingBalance > 0.009);
  };

  const hasDebtInAnyCurrency = (p: Party): boolean => {
    const summaries = getPartyCurrencySummaries(p);
    if (summaries.length > 0) {
      return summaries.some((s) => s.closingBalance > 0.009);
    }
    return false;
  };

  const buildCustomerUnmixedReminderMessage = (p: Party, customTpl?: string): string => {
    return renderUnmixedAutoTextMessage(
      customTpl || debtTemplate,
      {
        name: p.name,
        party: p,
        summaries: getPartyCurrencySummaries(p),
        invoices,
        vouchers,
      },
      settings
    );
  };

  const isDueOrOverdue = (p: Party) => {
    if (!hasDebtInAnyCurrency(p)) return false;
    if (!p.debtReminderEnabled) return false;
    const next = p.nextReminderDate || realToday;
    return next <= realToday;
  };

  const isOverdue = (p: Party) => {
    if (!hasDebtInAnyCurrency(p) || !p.debtReminderEnabled || !p.nextReminderDate) return false;
    return p.nextReminderDate < realToday;
  };

  const stats = useMemo(() => {
    const debtors = customerAccounts.filter((c) => hasDebtInAnyCurrency(c));
    const debtByCurrency: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    for (const c of customerAccounts) {
      const summaries = getPartyCurrencySummaries(c);
      for (const s of summaries) {
        const closing = Number(s?.closingBalance) || 0;
        if (closing > 0.009 && s.currency in debtByCurrency) {
          debtByCurrency[s.currency] = Number(
            (debtByCurrency[s.currency] + closing).toFixed(2)
          );
        }
      }
    }
    const dueList = debtors.filter((c) => isDueOrOverdue(c));
    const scheduledCount = customerAccounts.filter(
      (c) => c.debtReminderEnabled && c.debtReminderFrequency && c.debtReminderFrequency !== 'none'
    ).length;
    const pendingAutoTasksCount = autoTasks.filter(
      (t) => t.enabled && (t.status === 'pending' || t.status === 'running')
    ).length;
    return {
      totalCustomers: customerAccounts.length,
      totalAllParties: parties.length,
      debtors,
      debtorsCount: debtors.length,
      debtByCurrency,
      dueList,
      scheduledCount,
      pendingAutoTasksCount,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerAccounts, parties.length, partyMultiCurrencyMap, autoTasks, realToday]);

  const displayedParties = useMemo(() => {
    const source =
      filter === 'all_parties'
        ? parties.filter((p) => (p as { isDeleted?: boolean }).isDeleted !== true)
        : customerAccounts;
    const q = debouncedSearch.trim().toLowerCase();
    return source
      .filter((c) => {
        if (filter === 'debtors' && !hasDebtInAnyCurrency(c)) return false;
        if (filter === 'due_overdue' && !isDueOrOverdue(c)) return false;
        if (
          filter === 'scheduled' &&
          !(c.debtReminderEnabled && c.debtReminderFrequency && c.debtReminderFrequency !== 'none')
        )
          return false;
        if (filter === 'settled' && hasDebtInAnyCurrency(c)) return false;

        if (currencyFilter !== 'ALL') {
          const summaries = getPartyCurrencySummaries(c);
          const matchCur = summaries.find((s) => s.currency === currencyFilter);
          if (
            !matchCur ||
            (Math.abs(matchCur.closingBalance) < 0.01 && matchCur.movementsCount === 0)
          ) {
            return false;
          }
        }
        if (!q) return true;
        return (
          (c.name || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.category || '').toLowerCase().includes(q) ||
          (c.debtReminderNote || '').toLowerCase().includes(q) ||
          (c.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aM = partyMetricsMap.get(a.id);
        const bM = partyMetricsMap.get(b.id);
        if (sortBy === 'name_asc') {
          return (a.name || '').localeCompare(b.name || '', 'ar');
        }
        if (sortBy === 'highest_debt') {
          const scoreDiff = (bM?.signedBalanceScore ?? 0) - (aM?.signedBalanceScore ?? 0);
          if (Math.abs(scoreDiff) > 0.01) return scoreDiff;
          return (bM?.absBalanceScore ?? 0) - (aM?.absBalanceScore ?? 0);
        }
        if (sortBy === 'oldest') {
          const aD = aM?.oldestDate || '9999-12-31';
          const bD = bM?.oldestDate || '9999-12-31';
          const dDiff = aD.localeCompare(bD);
          if (dDiff !== 0) return dDiff;
          return (bM?.absBalanceScore ?? 0) - (aM?.absBalanceScore ?? 0);
        }
        if (sortBy === 'last_payment') {
          const aP = aM?.lastPaymentDate || '';
          const bP = bM?.lastPaymentDate || '';
          if (aP && !bP) return -1;
          if (!aP && bP) return 1;
          if (aP && bP) {
            const pDiff = bP.localeCompare(aP);
            if (pDiff !== 0) return pDiff;
          }
          return (bM?.absBalanceScore ?? 0) - (aM?.absBalanceScore ?? 0);
        }
        if (sortBy === 'no_phone_first') {
          const aHas = isValidAutoTextPhone(a.phone, countryCode) ? 1 : 0;
          const bHas = isValidAutoTextPhone(b.phone, countryCode) ? 1 : 0;
          if (aHas !== bHas) return aHas - bHas;
          return (bM?.signedBalanceScore ?? 0) - (aM?.signedBalanceScore ?? 0);
        }
        const aDue = isDueOrOverdue(a) ? 1 : 0;
        const bDue = isDueOrOverdue(b) ? 1 : 0;
        if (aDue !== bDue) return bDue - aDue;
        return (bM?.signedBalanceScore ?? 0) - (aM?.signedBalanceScore ?? 0);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    parties,
    customerAccounts,
    partyMultiCurrencyMap,
    partyMetricsMap,
    filter,
    currencyFilter,
    sortBy,
    debouncedSearch,
    today,
    countryCode,
  ]);

  const classicListScrollRef = useRef<HTMLDivElement | null>(null);
  const virtualClassicParties = useVirtualWindow({
    itemCount: displayedParties.length,
    estimatedRowHeight: 112,
    overscan: 10,
    scrollContainerRef: classicListScrollRef,
  });

  // =========================================================================
  // AUTOTEXT COMPOSER HANDLERS (DELEGATED TO GLOBAL SCHEDULER)
  // =========================================================================
  const openAutoTextComposer = (
    prefillRecipients?: AutoTextRecipient[],
    prefillTemplate?: string,
    prefillChannel?: AutoTextChannel
  ) => {
    setEditingTask(null);
    setComposerPrefillRecipients(prefillRecipients || null);
    setComposerPrefillTemplate(
      prefillTemplate || (prefillChannel === 'sms' ? DEFAULT_SIM_SMS_DEBT_TEMPLATE : undefined)
    );
    setComposerPrefillChannel(prefillChannel);
    setActiveTab('autotext');
    setComposerOpen(true);
  };

  const handleSaveAutoTextTask = (
    taskInput: Omit<AutoTextTask, 'id' | 'createdAt' | 'sentCount' | 'failedCount'>,
    options: { editingId?: string; runImmediately?: boolean }
  ) => {
    saveAutoTextTaskGlobal(taskInput, options);
    setComposerOpen(false);
    setEditingTask(null);
    setComposerPrefillRecipients(null);
    setComposerPrefillTemplate(undefined);
    setComposerPrefillChannel(undefined);
  };

  const handleQuickInstantBatch = (list: Party[], channel: AutoTextChannel) => {
    if (list.length === 0) return;
    const recipients: AutoTextRecipient[] = list.map((p) => ({
      id: p.id,
      partyId: p.id,
      name: p.name,
      phone: p.phone || '',
    }));
    const instantTask: AutoTextTask = {
      id: `instant_${Date.now()}`,
      title: `إرسال فوري (${list.length} عميل)`,
      channel,
      simSlot: 'default',
      messageTemplate: debtTemplate,
      recipients,
      scheduledAt: formatLocalDateTimeInput(new Date()),
      repeatMode: 'once',
      repeatWeekDays: [],
      repeatMonthDays: [],
      repeatEveryDays: 1,
      delaySec: 5,
      askBeforeSending: false,
      useLiveBalance: true,
      enabled: false,
      status: 'completed',
      createdAt: new Date().toISOString(),
      sentCount: 0,
      failedCount: 0,
    };
    setActiveTab('autotext');
    startRunnerForTask(instantTask);
  };

  const promptBackgroundWhatsAppLink = (reasonMessage?: string) => {
    setShowDesktopBgPanelOverride(true);
    requestExpandBackgroundWaPanel();
    window.setTimeout(() => {
      const panel = document.getElementById('amh-bg-whatsapp-panel');
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);
    setNotifFeedback(
      reasonMessage ||
        'تم منع فتح تطبيق واتساب لأن وضع الإرسال الصامت بالخلفية مفعّل — اربط رقم واتسابك مرة واحدة بالأعلى (برمز 8 أرقام أو QR) للإرسال بالخلفية بدون فتح التطبيق.'
    );
  };

  const handleSendAuxiliaryWhatsApp = async (phone: string, message: string, label: string) => {
    if (isPhoneDevice()) {
      openInstalledWhatsAppApp(phone, message, countryCode, customerAutoSchedule.channel);
      return;
    }
    if ((phone || '').replace(/\D/g, '').endsWith('777853253')) {
      await sendOmarDailyReportNow({ mode: 'manual_whatsapp' });
      return;
    }
    let currentStatus = getCachedBackgroundWaStatus();
    if (!currentStatus.connected) {
      currentStatus = await fetchBackgroundWaStatus();
    }
    if (currentStatus.connected || currentStatus.hasSavedSession) {
      const bgRes = await sendBackgroundWaMessage(phone, message, countryCode, {
        recipientLabel: label,
        title: `هل تريد إرسال رسالة واتساب إلى ${label}؟`,
      });
      if (bgRes.cancelledByUser) {
        setNotifFeedback(`تم إلغاء الإرسال إلى ${label} بناءً على اختيارك.`);
        return;
      }
      setNotifFeedback(
        bgRes.ok
          ? `تم إرسال الرسالة تلقائياً بالخلفية إلى ${label} (${bgRes.phone}) بدون فتح واتساب ✓`
          : `تعذر الإرسال الصامت إلى ${label}: ${bgRes.error || 'تحقق من الرقم'}`
      );
      return;
    }
    if (getStrictBackgroundWaOnly()) {
      promptBackgroundWhatsAppLink(
        `تم منع فتح واتساب لـ ${label} لأن وضع الإرسال الصامت بالخلفية مفعّل — اربط رقمك مرة واحدة من لوحة الربط بالأعلى (برمز 8 أرقام أو QR).`
      );
      return;
    }
    const approvedManual = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'واتساب',
      title: `هل تريد إرسال رسالة واتساب إلى ${label}؟`,
      recipientLabel: label,
      recipientPhone: phone,
      previewText: message,
      isAutomatic: false,
    });
    if (!approvedManual) {
      setNotifFeedback(`تم إلغاء الإرسال إلى ${label}.`);
      return;
    }
    openInstalledWhatsAppApp(phone, message, countryCode);
  };

  // Send single customer WhatsApp silently in background (on phone: instant direct chat launch, works 100% offline)
  const handleDirectCustomerWhatsApp = async (party: Party, message: string) => {
    if (isPhoneDevice()) {
      if (!isValidAutoTextPhone(party.phone, countryCode)) {
        setNotifFeedback(`لا يوجد رقم هاتف مسجل للعميل «${party.name}».`);
        return;
      }
      openInstalledWhatsAppApp(
        party.phone || '',
        message,
        countryCode,
        customerAutoSchedule.channel
      );
      return;
    }
    setSendingSingleBgId(party.id);
    try {
      let currentStatus = getCachedBackgroundWaStatus();
      if (!currentStatus.connected) {
        currentStatus = await fetchBackgroundWaStatus();
      }
      if (currentStatus.connected || currentStatus.hasSavedSession) {
        const bgRes = await sendBackgroundWaMessage(party.phone || '', message, countryCode, {
          recipientLabel: party.name,
          title: `هل تريد إرسال تذكير واتساب إلى ${party.name}؟`,
        });
        if (bgRes.cancelledByUser) {
          setNotifFeedback(`تم إلغاء إرسال التذكير إلى ${party.name}.`);
          return;
        }
        const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
        setAutoLogs((prev) => [
          {
            id: `bg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            taskId: 'silent_single',
            taskTitle: 'إرسال صامت بالخلفية',
            partyId: party.id,
            recipientName: party.name,
            phone: bgRes.phone,
            channel: 'whatsapp',
            simSlot: 'default',
            message,
            status: bgRes.ok ? 'sent' : 'failed',
            reason: bgRes.ok
              ? 'تم الإرسال تلقائياً بالخلفية بدون فتح واتساب ✓'
              : bgRes.error || 'تعذر الإرسال بالخلفية.',
            timestamp: stamp,
            deliveryMethod: 'native_bridge',
            approvalMode: 'approved',
            accessibilityUsed: false,
            screenUnlocked: false,
            whatsappAutoClicked: bgRes.ok,
          },
          ...prev.slice(0, 299),
        ]);
        if (bgRes.ok) {
          await handleMarkReminderDispatched(party);
          setNotifFeedback(
            `تم إرسال رسالة واتساب تلقائياً بالخلفية إلى ${party.name} (${bgRes.phone}) بدون فتح تطبيق واتساب ✓`
          );
        } else {
          setNotifFeedback(`تعذر الإرسال الصامت إلى ${party.name}: ${bgRes.error || 'تحقق من الرقم'}`);
        }
        return;
      }

      // Strict silent-only mode: NEVER open WhatsApp app! Expand and scroll to the 1-time linker instead.
      if (getStrictBackgroundWaOnly()) {
        promptBackgroundWhatsAppLink(
          `تم منع فتح تطبيق واتساب لـ ${party.name} لأن وضع الإرسال الصامت بالخلفية مفعّل — اربط رقم واتسابك مرة واحدة من لوحة الربط بالأعلى (برمز 8 أرقام أو QR) ثم اضغط إرسال مجدداً.`
        );
        return;
      }

      const approvedManual = await requestSendConfirmation({
        channel: 'whatsapp',
        channelLabel: 'واتساب',
        title: `هل تريد إرسال تذكير واتساب إلى ${party.name}؟`,
        recipientLabel: party.name,
        recipientPhone: party.phone || '',
        previewText: message,
        isAutomatic: false,
      });
      if (!approvedManual) {
        setNotifFeedback(`تم إلغاء الإرسال إلى ${party.name}.`);
        return;
      }

      // Only when user explicitly turned OFF strict mode: allow manual fallback
      promptBackgroundWhatsAppLink(
        `للإرسال تلقائياً بدون فتح واتساب: اربط رقمك مرة واحدة من لوحة «الإرسال الصامت بالخلفية» بالأعلى. تم فتح واتساب يدوياً لـ ${party.name}.`
      );
      openInstalledWhatsAppApp(party.phone || '', message, countryCode);
      await handleMarkReminderDispatched(party);
    } finally {
      setSendingSingleBgId(null);
    }
  };

  // Send batch to selected (or due/debtor) customers silently in background without opening WhatsApp
  const handleSendBatchBackgroundSilent = async () => {
    const targets =
      selectedIds.size > 0
        ? displayedParties.filter((p) => selectedIds.has(p.id) && isValidAutoTextPhone(p.phone, countryCode))
        : batchDebtors.filter((p) => isValidAutoTextPhone(p.phone, countryCode));
    if (targets.length === 0) {
      setNotifFeedback('لا يوجد عملاء بأرقام هواتف صالحة ضمن القائمة المحددة للإرسال الصامت.');
      return;
    }

    const payload = targets.map((p) => ({
      id: p.id,
      partyId: p.id,
      name: p.name,
      phone: p.phone || '',
      message: buildCustomerUnmixedReminderMessage(p),
    }));

    const approvedBatch = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'إرسال جماعي عبر واتساب',
      title: `هل تريد إرسال تذكير واتساب إلى (${targets.length}) عميل؟`,
      recipientLabel: targets.length === 1 ? targets[0].name : `${targets.length} عميل`,
      recipientPhone: targets.length === 1 ? targets[0].phone || '' : undefined,
      recipientCount: targets.length,
      recipientsPreview: targets
        .slice(0, 5)
        .map((p) => `${p.name}${p.phone ? ` (${p.phone})` : ''}`),
      previewText: payload[0]?.message || '',
      isAutomatic: false,
    });
    if (!approvedBatch) {
      setNotifFeedback('تم إلغاء الإرسال الجماعي بناءً على اختيارك.');
      return;
    }

    setSendingBatchBg(true);
    setNotifFeedback(`جارٍ إرسال (${targets.length}) رسالة واتساب تلقائياً بالخلفية بدون فتح واتساب...`);
    try {
      const batchRes = await sendBackgroundWaBatch(payload, countryCode, 3, { skipConfirm: true });
      const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
      const newLogs: AutoTextLogEntry[] = (batchRes.results || []).map((r, idx) => ({
        id: `bg_batch_${Date.now()}_${idx}`,
        taskId: 'silent_batch',
        taskTitle: 'حملة تحصيل ديون صامتة بالخلفية',
        partyId: r.partyId,
        recipientName: r.name || 'عميل',
        phone: r.phone,
        channel: 'whatsapp',
        simSlot: 'default',
        message: payload[idx]?.message || '',
        status: r.ok ? 'sent' : 'failed',
        reason: r.ok
          ? 'تم الإرسال تلقائياً بالخلفية بدون فتح واتساب ✓'
          : r.error || 'فشل الإرسال بالخلفية',
        timestamp: stamp,
        deliveryMethod: 'native_bridge',
        approvalMode: 'approved',
        accessibilityUsed: false,
        screenUnlocked: false,
        whatsappAutoClicked: r.ok,
      }));
      if (newLogs.length > 0) {
        setAutoLogs((prev) => [...newLogs, ...prev].slice(0, 300));
      }
      for (const r of batchRes.results || []) {
        if (r.ok && r.partyId) {
          const party = partyById.get(r.partyId);
          if (party) {
            try {
              await handleMarkReminderDispatched(party);
            } catch {
              // continue
            }
          }
        }
      }
      setNotifFeedback(
        batchRes.ok
          ? `اكتمل الإرسال التلقائي بالخلفية بنجاح بدون فتح واتساب: أُرسل ${batchRes.sentCount} وفشل ${batchRes.failedCount} ✓`
          : batchRes.error || 'تعذر تنفيذ الإرسال الصامت بالخلفية — تأكد من ربط واتساب بالأعلى.'
      );
    } finally {
      setSendingBatchBg(false);
    }
  };

  // =========================================================================
  // OPENING BALANCE / ADD CUSTOMER MODAL HANDLERS (ZERO CURRENCY MIXING!)
  // =========================================================================
  const openAddCustomerOpeningModal = () => {
    setOpeningTargetParty(null);
    setOpName('');
    setOpPhone(getDefaultPhonePrefix(countryCode));
    setOpCategory('عميل تجزئة');
    setOpNotes('');
    setOpYerAmt('');
    setOpYerDir('debit');
    setOpSarAmt('');
    setOpSarDir('debit');
    setOpUsdAmt('');
    setOpUsdDir('debit');
    setOpEnableReminder(false);
    setOpReminderFreq('weekly');
    setOpeningModalOpen(true);
  };

  const openEditOpeningBalanceModal = (p: Party) => {
    setOpeningTargetParty(p);
    setOpName(p.name || '');
    setOpPhone(p.phone || getDefaultPhonePrefix(countryCode));
    setOpCategory(p.category || 'عام');
    setOpNotes(p.notes || '');

    const summaries = getPartyCurrencySummaries(p);
    const getOpen = (cur: CurrencyCode) => {
      if (p.openingBalances && p.openingBalances[cur] !== undefined) {
        return Number(p.openingBalances[cur]) || 0;
      }
      return summaries.find((s) => s.currency === cur)?.openingBalance || 0;
    };

    const y = getOpen('YER');
    const s = getOpen('SAR');
    const u = getOpen('USD');

    setOpYerAmt(y !== 0 ? String(Math.abs(y)) : '');
    setOpYerDir(y < 0 ? 'credit' : 'debit');
    setOpSarAmt(s !== 0 ? String(Math.abs(s)) : '');
    setOpSarDir(s < 0 ? 'credit' : 'debit');
    setOpUsdAmt(u !== 0 ? String(Math.abs(u)) : '');
    setOpUsdDir(u < 0 ? 'credit' : 'debit');
    setOpEnableReminder(Boolean(p.debtReminderEnabled));
    setOpReminderFreq(
      p.debtReminderFrequency && p.debtReminderFrequency !== 'none'
        ? p.debtReminderFrequency
        : 'weekly'
    );
    setOpeningModalOpen(true);
  };

  const handleSaveOpeningBalanceModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!opName.trim()) {
      setNotifFeedback('يرجى إدخال اسم العميل قبل حفظ الرصيد الافتتاحي.');
      return;
    }
    setSavingOpening(true);
    try {
      const parseSigned = (raw: string, dir: 'debit' | 'credit') => {
        const n = Math.max(0, Number(raw) || 0);
        return Number((dir === 'credit' ? -n : n).toFixed(2));
      };

      const openingBalances: Record<CurrencyCode, number> = {
        YER: parseSigned(opYerAmt, opYerDir),
        SAR: parseSigned(opSarAmt, opSarDir),
        USD: parseSigned(opUsdAmt, opUsdDir),
      };

      const cleanedPhone = cleanPhoneForSave(opPhone, countryCode);
      const baseCur = settings.baseCurrency || 'YER';
      const rates = getEffectiveRates(settings);
      const toBaseTotal = (ob: Record<CurrencyCode, number>) =>
        Number(
          (
            ob.YER * (baseCur === 'YER' ? 1 : rates.YER || 1) +
            ob.SAR * (baseCur === 'SAR' ? 1 : rates.SAR || 1) +
            ob.USD * (baseCur === 'USD' ? 1 : rates.USD || 1)
          ).toFixed(2)
        );

      const newOpenBase = toBaseTotal(openingBalances);

      if (openingTargetParty) {
        const oldSummaries = getPartyCurrencySummaries(openingTargetParty);
        const oldOpen: Record<CurrencyCode, number> = {
          YER:
            openingTargetParty.openingBalances?.YER !== undefined
              ? Number(openingTargetParty.openingBalances.YER) || 0
              : oldSummaries.find((s) => s.currency === 'YER')?.openingBalance || 0,
          SAR:
            openingTargetParty.openingBalances?.SAR !== undefined
              ? Number(openingTargetParty.openingBalances.SAR) || 0
              : oldSummaries.find((s) => s.currency === 'SAR')?.openingBalance || 0,
          USD:
            openingTargetParty.openingBalances?.USD !== undefined
              ? Number(openingTargetParty.openingBalances.USD) || 0
              : oldSummaries.find((s) => s.currency === 'USD')?.openingBalance || 0,
        };
        const oldOpenBase = toBaseTotal(oldOpen);
        const deltaBase = newOpenBase - oldOpenBase;

        await onUpdateParty(openingTargetParty.id, {
          name: opName.trim(),
          phone: cleanedPhone,
          category: opCategory,
          notes: opNotes.trim(),
          openingBalances,
          balance: Number(((openingTargetParty.balance || 0) + deltaBase).toFixed(2)),
        });
        setNotifFeedback(`تم تحديث الرصيد الافتتاحي للعميل «${opName.trim()}» بكل العملات بدون خلط ✓`);
      } else if (onCreateParty) {
        const created = await onCreateParty({
          name: opName.trim(),
          partyType: 'customer',
          category: opCategory,
          phone: cleanedPhone,
          email: '',
          address: '',
          accountCode: '1201',
          priceTier: 'retail',
          creditLimit: 0,
          loyaltyPoints: 0,
          balance: newOpenBase,
          openingBalances,
          notes: opNotes.trim(),
        });
        if (created && opEnableReminder) {
          await onUpdateParty(created.id, {
            debtReminderEnabled: true,
            debtReminderFrequency: opReminderFreq,
            debtReminderChannel: 'whatsapp',
            debtNotifyStaff: true,
            nextReminderDate: computeNextReminderDate(realToday, opReminderFreq) || realToday,
          });
        }
        setNotifFeedback(`تم إضافة العميل «${opName.trim()}» بالرصيد الافتتاحي بنجاح ✓`);
      }
      setOpeningModalOpen(false);
    } finally {
      setSavingOpening(false);
    }
  };

  // =========================================================================
  // CUSTOMER SELECTION, SCHEDULE, COLLECTION & STATEMENT HANDLERS
  // =========================================================================
  const toggleSelectParty = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleStartClassicSequentialQueue = (mode: SequentialContactMode) => {
    const ordered = displayedParties.filter((p) => selectedIds.has(p.id));
    const sourceList =
      ordered.length > 0 ? ordered : parties.filter((p) => selectedIds.has(p.id));
    const items: SequentialContactItem[] = [];
    let skippedNoPhone = 0;

    for (const p of sourceList) {
      if (!isValidAutoTextPhone(p.phone, countryCode)) {
        skippedNoPhone += 1;
        continue;
      }
      const normalized =
        normalizeWhatsAppPhone(p.phone || '', countryCode) ||
        cleanPhoneForSave(p.phone || '', countryCode);
      if (!normalized) {
        skippedNoPhone += 1;
        continue;
      }
      const msg =
        mode === 'call'
          ? ''
          : renderUnmixedAutoTextMessage(
              debtTemplate,
              {
                name: p.name,
                party: p,
                summaries: getPartyCurrencySummaries(p),
                invoices,
                vouchers,
              },
              settings
            );
      let href = '';
      if (mode === 'whatsapp') {
        href = isPhoneDevice()
          ? `whatsapp://send?phone=${normalized}${msg ? `&text=${encodeURIComponent(msg)}` : ''}`
          : `https://wa.me/${normalized}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`;
      } else if (mode === 'sms') {
        href = buildCleanCustomerSmsUrl(p, msg) || `sms:+${normalized}${msg ? `?body=${encodeURIComponent(msg)}` : ''}`;
      } else {
        href = `tel:+${normalized}`;
      }
      if (href) {
        items.push({ id: p.id, name: p.name, phone: normalized, href, message: msg });
      }
    }

    const started = classicSeqQueue.startQueue(mode, items, skippedNoPhone);
    if (started) {
      setSelectedIds(new Set());
    }
  };

  const clearClassicLongPress = () => {
    if (classicLongPressTimerRef.current !== null) {
      window.clearTimeout(classicLongPressTimerRef.current);
      classicLongPressTimerRef.current = null;
    }
    classicLongPressStartRef.current = null;
  };

  const selectedParties = useMemo(
    () => parties.filter((p) => selectedIds.has(p.id)),
    [parties, selectedIds]
  );

  const openScheduleModal = (p: Party) => {
    const baseCur = settings.baseCurrency || 'YER';
    setEditingCustomer(p);
    const freq: DebtReminderFrequency =
      p.debtReminderFrequency && p.debtReminderFrequency !== 'none'
        ? p.debtReminderFrequency
        : 'daily';
    setEditEnabled(p.debtReminderEnabled ?? hasDebtInAnyCurrency(p));
    setEditFreq(freq);
    setEditChannel(p.debtReminderChannel || 'whatsapp');
    setEditNotifyStaff(p.debtNotifyStaff ?? true);
    setEditNextDate(p.nextReminderDate || computeNextReminderDate(realToday, freq) || realToday);
    setEditNote(p.debtReminderNote || '');
    setEditPhone(p.phone || getDefaultPhonePrefix(countryCode));
    setEditCreditLimits({
      YER: String(resolveCurrencyCreditLimit(p, 'YER', baseCur)),
      SAR: String(resolveCurrencyCreditLimit(p, 'SAR', baseCur)),
      USD: String(resolveCurrencyCreditLimit(p, 'USD', baseCur)),
    });
  };

  const handleSaveCustomerSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    setSavingSchedule(true);
    try {
      const baseCur = settings.baseCurrency || 'YER';
      const cleanedPhone = cleanPhoneForSave(editPhone, countryCode);
      const effectiveFreq: DebtReminderFrequency = editEnabled ? editFreq : 'none';
      const sanitizedLimits = sanitizeCreditLimits(
        {
          YER: Math.max(0, Number(editCreditLimits.YER) || 0),
          SAR: Math.max(0, Number(editCreditLimits.SAR) || 0),
          USD: Math.max(0, Number(editCreditLimits.USD) || 0),
        },
        undefined,
        baseCur
      );
      await onUpdateParty(editingCustomer.id, {
        phone: cleanedPhone || editingCustomer.phone || '',
        debtReminderEnabled: editEnabled && effectiveFreq !== 'none',
        debtReminderFrequency: effectiveFreq,
        debtReminderChannel: editChannel,
        debtNotifyStaff: editNotifyStaff,
        nextReminderDate:
          editEnabled && effectiveFreq !== 'none'
            ? editNextDate || computeNextReminderDate(realToday, effectiveFreq)
            : '',
        debtReminderNote: editNote.trim(),
        creditLimit: sanitizedLimits[baseCur] || 0,
        creditLimits: sanitizedLimits,
      });
      setEditingCustomer(null);
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleQuickFrequencyChange = async (party: Party, nextFreq: DebtReminderFrequency) => {
    const enabled = nextFreq !== 'none';
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const nextDate = enabled
      ? currentHHMM < customerAutoSchedule.sendTime
        ? realToday
        : computeNextReminderDate(realToday, nextFreq)
      : '';
    if (enabled && !customerAutoSchedule.enabled) {
      setCustomerAutoSchedule((prev) => ({ ...prev, enabled: true }));
    }
    await onUpdateParty(party.id, {
      debtReminderEnabled: enabled,
      debtReminderFrequency: nextFreq,
      debtReminderChannel: 'whatsapp',
      debtNotifyStaff: party.debtNotifyStaff ?? true,
      nextReminderDate: nextDate,
    });
  };

  const [applyingBulkSchedule, setApplyingBulkSchedule] = useState(false);

  const handleBulkAutoWhatsAppSchedule = async (
    targetList: Party[],
    freq: 'daily' | 'weekly'
  ) => {
    const validTargets = targetList.filter((p) => isValidAutoTextPhone(p.phone, countryCode));
    if (validTargets.length === 0) {
      setNotifFeedback('لا يوجد عملاء بأرقام هواتف صالحة لتفعيل الإرسال التلقائي لهم.');
      return;
    }
    setApplyingBulkSchedule(true);
    try {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const nextDate =
        currentHHMM < customerAutoSchedule.sendTime
          ? realToday
          : computeNextReminderDate(realToday, freq);

      setCustomerAutoSchedule((prev) => ({
        ...prev,
        enabled: true,
      }));
      resetAttemptedCache();

      await Promise.all(
        validTargets.map((p) =>
          onUpdateParty(p.id, {
            debtReminderEnabled: true,
            debtReminderFrequency: freq,
            debtReminderChannel: 'whatsapp',
            debtNotifyStaff: p.debtNotifyStaff ?? true,
            nextReminderDate: nextDate,
          })
        )
      );

      setNotifFeedback(
        `تم تفعيل الإرسال التلقائي عبر واتساب لـ (${validTargets.length}) عميل: ${
          freq === 'daily' ? 'كل يوم' : 'كل أسبوع'
        } الساعة ${customerAutoSchedule.sendTime} ✓`
      );
    } finally {
      setApplyingBulkSchedule(false);
    }
  };

  const handleAddStaffPhone = () => {
    const cleaned = cleanPhoneForSave(newStaffPhone, countryCode);
    if (!cleaned || staffPhones.includes(cleaned) || staffPhones.length >= 10) return;
    setStaffPhones((prev) => [...prev, cleaned]);
    setNewStaffPhone(getDefaultPhonePrefix(countryCode));
  };

  const handleSaveReminderPhones = async () => {
    setSavingPhones(true);
    try {
      const cleanedManager = cleanPhoneForSave(managerPhone, countryCode) || '+967771418679';
      await onSaveSettings({
        managerReminderPhone: cleanedManager,
        staffReminderPhones: staffPhones,
      });
      setManagerPhone(cleanedManager);
      setPhonesSavedNotice(true);
      setTimeout(() => setPhonesSavedNotice(false), 3000);
    } finally {
      setSavingPhones(false);
    }
  };

  const handleSaveDebtTemplate = async () => {
    setSavingTemplate(true);
    try {
      await onSaveSettings({
        whatsappDebtReminderTemplate: debtTemplate.trim(),
      });
      setTemplateSavedNotice(true);
      setTimeout(() => setTemplateSavedNotice(false), 3000);
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleTriggerDeviceNotification = async () => {
    const targetList = stats.dueList.length > 0 ? stats.dueList : stats.debtors;
    await requestSystemNotificationPermission();
    const unmixedSummary = SUPPORTED_CURRENCIES.filter((cur) => stats.debtByCurrency[cur] > 0)
      .map((cur) => formatMoney(stats.debtByCurrency[cur], cur))
      .join(' | ');
    dispatchSystemBarNotification(
      `تذكير تحصيل الديون — ${settings.companyName}`,
      `لديك ${targetList.length} عميل مستحق المتابعة (${unmixedSummary || formatMoney(0, settings.baseCurrency)})`,
      {
        kind: 'reminder',
        tag: 'amh-debt-reminder-manual',
        navTarget: 'collections',
        actionKind: 'open_due_reminders',
      }
    );
  };

  const handleOpenCustomerWhatsAppChat = (party: Party) => {
    if (!isValidAutoTextPhone(party.phone, countryCode)) {
      setNotifFeedback(
        `لا يوجد رقم هاتف مسجل للعميل «${party.name}» — أضف رقمه الآن لفتح محادثة واتساب.`
      );
      openScheduleModal(party);
      return;
    }
    openWhatsAppDirectChat(party.phone || '', countryCode, customerAutoSchedule.channel);
    setNotifFeedback(`جارٍ فتح محادثة واتساب مباشرة مع «${party.name}»...`);
    setTimeout(() => setNotifFeedback(null), 3200);
  };

  const openCollectModal = (p: Party, preferredCurrency?: CurrencyCode) => {
    setEditingCollectionVoucher(null);
    setCollectCustomer(p);
    const posSummaries = getPartyPositiveCurrencySummaries(p);
    const initialCur: CurrencyCode =
      preferredCurrency ||
      (currencyFilter !== 'ALL' ? currencyFilter : posSummaries[0]?.currency) ||
      settings.baseCurrency ||
      'YER';
    setCollectCurrency(initialCur);
    const curSummary = getPartyCurrencySummaries(p).find((s) => s.currency === initialCur);
    const defaultAmt = curSummary
      ? Math.max(0, Number((Number(curSummary.closingBalance) || 0).toFixed(2)))
      : 0;
    setCollectAmount(defaultAmt);
    setCollectCashbox('main');
    setCollectCashboxCurrency(DEFAULT_CASHBOX_CURRENCY);
    setCollectCashboxAmountManual(false);
    setCollectCashboxAmountOverride(0);
    setCollectDate(today);
    setCollectNote(`تحصيل دفعة (${CURRENCY_NAMES[initialCur]}) من ذمة العميل ${p.name}`);
    setCollectAutoWa(settings.whatsappAutoSendVouchers ?? true);
  };

  const handleSelectCollectCurrency = (nextCur: CurrencyCode) => {
    setCollectCurrency(nextCur);
    setCollectCashboxAmountManual(false);
    if (!collectCustomer) return;
    const curSummary = getPartyCurrencySummaries(collectCustomer).find(
      (s) => s.currency === nextCur
    );
    const curClosing = Number(curSummary?.closingBalance) || 0;
    const nextAmt =
      curSummary && curClosing > 0
        ? Number(curClosing.toFixed(2))
        : 0;
    setCollectAmount(nextAmt);
    setCollectNote(`تحصيل دفعة (${CURRENCY_NAMES[nextCur]}) من ذمة العميل ${collectCustomer.name}`);
  };

  const handleSubmitCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectCustomer) return;
    const nativeVal = Number((Number(collectAmount) || 0).toFixed(2));
    if (nativeVal <= 0) {
      setNotifFeedback('يرجى إدخال مبلغ تحصيل أكبر من صفر.');
      return;
    }
    setCollecting(true);
    try {
      const baseCur = settings.baseCurrency || 'YER';
      const { rates: ratesMap } = getEffectiveRatesForDate(settings, collectDate);
      const effectiveCbCur: CurrencyCode =
        collectCashbox === 'main' ? 'YER' : collectCashboxCurrency;
      const isCross = effectiveCbCur !== collectCurrency;
      const cashboxNativeVal = Number(
        (
          (isCross
            ? effectiveCollectCashboxAmount ||
              computeCollectCashboxConverted(
                nativeVal,
                collectCurrency,
                effectiveCbCur,
                collectDate
              )
            : nativeVal) || 0
        ).toFixed(2)
      );
      if (cashboxNativeVal <= 0) return;

      const fx = collectCurrency === baseCur ? 1 : Number(ratesMap[collectCurrency]) || 1;
      const baseVal = Number(
        (
          isCross && effectiveCbCur === baseCur
            ? cashboxNativeVal
            : collectCurrency === baseCur
            ? nativeVal
            : convertToBase(nativeVal, fx)
        ).toFixed(2)
      );

      const cashCode = getCashboxAccountCode(collectCashbox);
      const cashAcc = accounts.find((a) => a.code === cashCode);
      const arCode = collectCustomer.accountCode || '1201';
      const arAcc = accounts.find((a) => a.code === arCode);
      const crossTag = isCross
        ? ` [${formatMoney(nativeVal, collectCurrency)} ⇄ ${formatMoney(cashboxNativeVal, effectiveCbCur)}]`
        : '';
      const lines: VoucherLine[] = [
        {
          accountCode: cashCode,
          accountName: cashAcc?.name || CASHBOX_LABELS[collectCashbox],
          debit: baseVal,
          credit: 0,
          currency: effectiveCbCur,
          nativeAmount: cashboxNativeVal,
          memo: `${collectCustomer.name} (${formatMoney(cashboxNativeVal, effectiveCbCur)})${crossTag}`,
        },
        {
          accountCode: arCode,
          accountName: arAcc?.name || 'العملاء والذمم المدينة',
          debit: 0,
          credit: baseVal,
          currency: collectCurrency,
          nativeAmount: nativeVal,
          partyId: collectCustomer.id,
          partyName: collectCustomer.name,
          memo: `${collectCustomer.name} (${formatMoney(nativeVal, collectCurrency)})`,
        },
      ];

      if (editingCollectionVoucher && onUpdateVoucher) {
        const updated = await onUpdateVoucher(editingCollectionVoucher, {
          date: collectDate,
          description:
            collectNote.trim() ||
            `تحصيل دين (${CURRENCY_NAMES[collectCurrency]}) من العميل ${collectCustomer.name}`,
          cashbox: collectCashbox,
          currency: collectCurrency,
          nativeAmount: nativeVal,
          partyId: collectCustomer.id,
          partyName: collectCustomer.name,
          partyPhone: collectCustomer.phone || undefined,
          lines,
        });
        setEditingCollectionVoucher(null);
        setCollectCustomer(null);
        if (updated && collectAutoWa) {
          onWhatsAppVoucher(updated, true);
        }
      } else {
        const created = await onCollectVoucher({
          voucherType: 'receipt',
          date: collectDate,
          description:
            collectNote.trim() ||
            `تحصيل دين (${CURRENCY_NAMES[collectCurrency]}) من العميل ${collectCustomer.name}`,
          cashbox: collectCashbox,
          currency: collectCurrency,
          nativeAmount: nativeVal,
          partyId: collectCustomer.id,
          partyName: collectCustomer.name,
          partyPhone: collectCustomer.phone || undefined,
          lines,
        });
        setCollectCustomer(null);
        if (created && collectAutoWa) {
          onWhatsAppVoucher(created, true);
        }
      }
    } finally {
      setCollecting(false);
    }
  };

  const batchDebtors = stats.dueList.length > 0 ? stats.dueList : stats.debtors;
  const batchStaffMsg = useMemo(
    () =>
      buildStaffDebtAlertMessage(batchDebtors, settings, undefined, {
        getPartySummaries: getPartyCurrencySummaries,
        invoices,
        vouchers,
        parties,
      }),
    [batchDebtors, settings, partyMultiCurrencyMap, invoices, vouchers, parties]
  );

  const allInternalRecipients = useMemo(() => {
    const list: { label: string; phone: string }[] = [];
    if (managerPhone.trim()) list.push({ label: 'المدير', phone: managerPhone.trim() });
    staffPhones.forEach((p, idx) => {
      const isOmar = (p || '').replace(/\D/g, '').endsWith('777853253');
      list.push({
        label: isOmar ? 'عمر (ملف PDF بيانات وأرصدة كل العملاء)' : `موظف ${idx + 1}`,
        phone: p,
      });
    });
    return list;
  }, [managerPhone, staffPhones]);

  const omarAllCustomersMsg = useMemo(
    () => buildOmarAllCustomersReportText(),
    [buildOmarAllCustomersReportText]
  );

  const buildPartyStatementPayload = (
    party: Party,
    opts?: {
      fromDate?: string;
      toDate?: string;
      currencyFilter?: 'ALL' | CurrencyCode;
      includeDetails?: boolean;
    }
  ): PdfStatementPayload => {
    const fDate = opts?.fromDate ?? '';
    const tDate = opts?.toDate ?? '';
    const cFilter = opts?.currencyFilter ?? 'ALL';
    const incDetails = opts?.includeDetails ?? true;

    const mc = computePartyMultiCurrencyStatement(party, invoices, vouchers, settings, {
      fromDate: fDate,
      toDate: tDate,
      currencyFilter: cFilter,
      includeInvoiceDetails: incDetails,
      includeVoucherDetails: incDetails,
      allParties: parties,
    });
    const primary = mc.primarySummary;
    const visibleSummaries = mc.currencySummaries.filter((cs) =>
      cFilter === 'ALL' ? true : cs.currency === cFilter
    );

    return {
      title: `كشف حساب تفصيلي — ${party.name}`,
      accountCode: party.accountCode || '1201',
      accountName: party.name,
      subtitle:
        cFilter === 'ALL'
          ? 'كشف حساب تفصيلي بالفواتير والأسناد (بكل العملات)'
          : `كشف حساب تفصيلي بعملة ${CURRENCY_NAMES[cFilter]}`,
      phone: party.phone,
      category: party.category || 'عام',
      fromDate: fDate || mc.rows[0]?.date || today,
      toDate: tDate || realToday,
      openingBalance: primary.openingBalance,
      totalDebit: primary.totalDebit,
      totalCredit: primary.totalCredit,
      closingBalance: primary.closingBalance,
      isDebitNormal: true,
      currency: primary.currency,
      currencySummaries: visibleSummaries,
      rows: mc.rows.map((r) => ({
        date: r.date,
        docNo: r.docNo,
        docTypeLabel: r.docTypeLabel,
        description: r.description,
        debit: r.debit,
        credit: r.credit,
        runningBalance: r.runningBalance,
        currency: r.currency,
        subItems: r.subItems,
      })),
    };
  };

  const openStatementModal = (p: Party) => {
    setStatementCustomer(p);
    setStmtFromDate('');
    setStmtToDate('');
    setStmtCurrencyFilter('ALL');
    setStmtIncludeDetails(true);
    setStmtNotice(null);
  };

  const activeStatementPayload = useMemo<PdfStatementPayload | null>(() => {
    if (!statementCustomer) return null;
    return buildPartyStatementPayload(statementCustomer, {
      fromDate: stmtFromDate,
      toDate: stmtToDate,
      currencyFilter: stmtCurrencyFilter,
      includeDetails: stmtIncludeDetails,
    });
  }, [
    statementCustomer,
    parties,
    invoices,
    vouchers,
    settings,
    stmtFromDate,
    stmtToDate,
    stmtCurrencyFilter,
    stmtIncludeDetails,
    today,
  ]);

  const executeStatementWhatsAppSend = async (
    party: Party,
    payload: PdfStatementPayload
  ): Promise<{ text: string; whatsappUrl?: string }> => {
    const detailedMsg = buildDetailedStatementWhatsAppMessage(payload, settings);
    const phone = party.phone || '';
    const canBgSend = isValidAutoTextPhone(phone, countryCode);
    const strictBgOnly = getStrictBackgroundWaOnly();

    if (canBgSend) {
      let waStatus = getCachedBackgroundWaStatus();
      if (!waStatus.connected) {
        waStatus = await fetchBackgroundWaStatus();
      }
      if (waStatus.connected || waStatus.hasSavedSession) {
        try {
          const { file, blobUrl, filename, pageCount } = await generateAccountStatementPdfFile(
            payload,
            settings
          );
          URL.revokeObjectURL(blobUrl);
          const shortCaption = `📄 كشف حساب (${party.name}) — ${pageCount} صفحة`;
          const docRes = await sendBackgroundWaDocument(
            phone,
            file,
            filename,
            shortCaption,
            countryCode,
            {
              recipientLabel: party.name,
              title: `هل تريد إرسال كشف حساب ${party.name} PDF عبر واتساب؟`,
            }
          );
          if (docRes.cancelledByUser) {
            return {
              text: `تم إلغاء إرسال ملف كشف الحساب PDF إلى ${party.name} بناءً على اختيارك.`,
            };
          }
          if (docRes.ok) {
            await sendBackgroundWaMessage(phone, detailedMsg, countryCode, { skipConfirm: true });
            void handleMarkReminderDispatched(party);
            return {
              text: `تم إرسال ملف كشف الحساب PDF وتفصيل الفواتير والأسناد تلقائياً إلى ${party.name} (${docRes.phone}) عبر واتساب ✓`,
            };
          }
          if (strictBgOnly) {
            promptBackgroundWhatsAppLink(
              `تعذر إرسال ملف PDF إلى ${party.name}: ${docRes.error || 'تأكد من اتصال واتساب بالخلفية'}`
            );
            return {
              text: `تعذر إرسال ملف PDF إلى ${party.name}: ${docRes.error || 'تحقق من اتصال واتساب بالخلفية أو حجم الملف.'}`,
            };
          }
        } catch (err) {
          if (strictBgOnly) {
            const errMsg = err instanceof Error ? err.message : 'خطأ غير متوقع أثناء إرسال PDF.';
            return {
              text: `تعذر إرسال ملف PDF إلى ${party.name}: ${errMsg}`,
            };
          }
        }
      } else if (strictBgOnly) {
        promptBackgroundWhatsAppLink(
          `تم منع إرسال نص فقط لـ ${party.name} لأن وضع الإرسال الصامت بالخلفية مفعّل — اربط رقم واتسابك مرة واحدة من لوحة الربط بالأعلى (برمز 8 أرقام أو QR) لإرسال ملف PDF تلقائياً.`
        );
        return {
          text: `واتساب بالخلفية غير مرتبط حالياً — اربط رقمك مرة واحدة من الأعلى لإرسال ملف PDF تلقائياً إلى ${party.name} بدلاً من النص.`,
        };
      }
    }

    const res = await dispatchStatementPdfToWhatsApp(payload, settings, phone, {
      customMessage: detailedMsg,
      skipBackground: true,
    });
    if (res.method === 'background_pdf') {
      void handleMarkReminderDispatched(party);
      return {
        text: `تم إرسال ملف كشف الحساب PDF (${res.filename}) تلقائياً إلى ${party.name} عبر واتساب ✓`,
      };
    }
    if (res.method === 'background_failed') {
      return {
        text: `تعذر إرسال ملف PDF إلى ${party.name}: ${res.error || 'تحقق من ربط واتساب بالخلفية.'}`,
      };
    }
    if (res.method === 'cancelled') {
      return {
        text: 'تم إلغاء مشاركة ملف PDF.',
      };
    }
    if (canBgSend) {
      void handleMarkReminderDispatched(party);
    }
    return {
      text:
        res.method === 'native_share'
          ? `تم فتح مشاركة كشف الحساب PDF التفصيلي (${res.filename}) مباشرة عبر واتساب ✓`
          : res.saveChannel === 'native'
          ? `تم حفظ ملف PDF في التنزيلات/AMH ونسخ التفصيل — افتح محادثة ${party.name} في واتساب وأرفق الملف.`
          : `تم تحميل ملف PDF (${res.filename}) ونسخ التفصيل — اضغط لفتح محادثة ${party.name} في واتساب وإرساله.`,
      whatsappUrl: res.method === 'download_and_whatsapp' ? res.whatsappUrl : undefined,
    };
  };

  const handleQuickPartyStatementAction = async (
    party: Party,
    mode: 'print' | 'download' | 'whatsapp_pdf'
  ) => {
    setBusyPdfPartyId(party.id);
    try {
      const payload = buildPartyStatementPayload(party, { includeDetails: true });
      if (mode === 'print') {
        const { pageCount } = await printAccountStatementPdf(payload, settings);
        setNotifFeedback(`تم تجهيز كشف حساب ${party.name} للطباعة (${pageCount} صفحة A4) ✓`);
      } else if (mode === 'download') {
        const { file, blobUrl, filename, pageCount } = await generateAccountStatementPdfFile(
          payload,
          settings
        );
        const channel = await savePdfDocumentToDevice(file, blobUrl, filename);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
        setNotifFeedback(
          channel === 'native'
            ? `تم حفظ كشف حساب ${party.name} PDF (${pageCount} صفحة) في مجلد التنزيلات/AMH ✓`
            : channel === 'share'
            ? `تم فتح نافذة حفظ/مشاركة كشف حساب ${party.name} PDF (${pageCount} صفحة) ✓`
            : `تم تحميل كشف حساب ${party.name} PDF (${pageCount} صفحة): ${filename} ✓`
        );
      } else {
        const notice = await executeStatementWhatsAppSend(party, payload);
        setNotifFeedback(notice.text);
        if (notice.whatsappUrl && !getStrictBackgroundWaOnly()) {
          openInstalledWhatsAppApp(
            party.phone || '',
            buildDetailedStatementWhatsAppMessage(payload, settings),
            countryCode,
            customerAutoSchedule.channel
          );
        }
      }
    } catch (err) {
      setNotifFeedback(
        `تعذر تنفيذ عملية PDF لـ ${party.name}: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
      );
    } finally {
      setBusyPdfPartyId(null);
    }
  };

  const handleSendStatementPdfWhatsApp = async () => {
    if (!statementCustomer || !activeStatementPayload) return;
    setStmtBusy('whatsapp');
    setStmtNotice(null);
    try {
      const notice = await executeStatementWhatsAppSend(statementCustomer, activeStatementPayload);
      setStmtNotice(notice);
    } catch (err) {
      setStmtNotice({
        text: `تعذر إرسال ملف PDF: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`,
      });
    } finally {
      setStmtBusy(null);
    }
  };

  const handleDownloadStatementPdf = async () => {
    if (!activeStatementPayload) return;
    setStmtBusy('download');
    setStmtNotice(null);
    try {
      const { file, blobUrl, filename, pageCount } = await generateAccountStatementPdfFile(
        activeStatementPayload,
        settings
      );
      const channel = await savePdfDocumentToDevice(file, blobUrl, filename);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      setStmtNotice({
        text:
          channel === 'native'
            ? `تم حفظ كشف الحساب PDF (${pageCount} صفحة) في مجلد التنزيلات/AMH ✓`
            : channel === 'share'
            ? `تم فتح نافذة حفظ/مشاركة كشف الحساب PDF (${pageCount} صفحة) ✓`
            : `تم حفظ كشف الحساب كملف PDF (${pageCount} صفحة): ${filename} ✓`,
      });
    } catch (err) {
      setStmtNotice({
        text: `تعذر تحميل ملف PDF: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`,
      });
    } finally {
      setStmtBusy(null);
    }
  };

  const handlePrintStatementPdf = async () => {
    if (!activeStatementPayload) return;
    setStmtBusy('download');
    setStmtNotice(null);
    try {
      const { pageCount } = await printAccountStatementPdf(activeStatementPayload, settings);
      setStmtNotice({
        text: `تم فتح نافذة طباعة كشف الحساب التفصيلي (${pageCount} صفحة A4) ✓`,
      });
    } catch (err) {
      setStmtNotice({
        text: `تعذر تجهيز الطباعة: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`,
      });
    } finally {
      setStmtBusy(null);
    }
  };

  const [autoSendSyncBusy, setAutoSendSyncBusy] = useState(false);
  const [autoSendSyncFeedback, setAutoSendSyncFeedback] = useState<string | null>(null);

  const handleUpdateAutoSendConfig = (patch: {
    enabled?: boolean;
    sendTime?: string;
    includeAmount?: boolean;
    repeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
    repeatWeekDays?: number[];
    repeatEveryDays?: number;
  }) => {
    resetAttemptedCache();
    setCustomerAutoSchedule((prev) => ({
      ...prev,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(patch.sendTime ? { sendTime: patch.sendTime } : {}),
      ...(typeof patch.includeAmount === 'boolean' ? { includeAmount: patch.includeAmount } : {}),
      ...(patch.repeatMode ? { repeatMode: patch.repeatMode } : {}),
      ...(Array.isArray(patch.repeatWeekDays) ? { repeatWeekDays: patch.repeatWeekDays } : {}),
      ...(typeof patch.repeatEveryDays === 'number' ? { repeatEveryDays: patch.repeatEveryDays } : {}),
    }));
  };

  const handleBulkApplyAutoSendToAllCustomers = async () => {
    if (isPhoneReadOnlyMode()) {
      notifyPhoneReadOnlyBlocked();
      return;
    }
    const includeAmt = customerAutoSchedule.includeAmount !== false;
    const enabled = Boolean(customerAutoSchedule.enabled);
    const freq: DebtReminderFrequency =
      customerAutoSchedule.repeatMode === 'weekly_days'
        ? 'weekly'
        : customerAutoSchedule.repeatMode === 'every_x_days'
        ? 'every_2_days'
        : 'daily';
    let count = 0;
    for (const p of parties) {
      if (!p || p.partyType === 'supplier') continue;
      await onUpdateParty(p.id, {
        debtReminderIncludeAmount: includeAmt,
        debtReminderEnabled: enabled,
        debtReminderFrequency: enabled ? freq : 'none',
      });
      count += 1;
    }
    const msg = `تم اعتماد الإعدادات (${includeAmt ? 'مع المبلغ' : 'بدون المبلغ'}) على ${count} عميل ✓`;
    setAutoSendSyncFeedback(msg);
    setTimeout(() => setAutoSendSyncFeedback((prev) => (prev === msg ? null : prev)), 5000);
  };

  const handlePushAutoSendSettingsToPc = async () => {
    if (isPhoneReadOnlyMode()) {
      notifyPhoneReadOnlyBlocked();
      return;
    }
    setAutoSendSyncBusy(true);
    setAutoSendSyncFeedback(null);
    try {
      const nowMs = Date.now();
      const autoPayload = {
        ...(settings.autoSchedule || {}),
        whatsappEnabled: customerAutoSchedule.enabled,
        whatsappSendTime: customerAutoSchedule.sendTime,
        whatsappChannel: customerAutoSchedule.channel,
        whatsappDelaySec: customerAutoSchedule.delaySec,
        whatsappIncludeAmount: customerAutoSchedule.includeAmount !== false,
        whatsappRepeatMode: customerAutoSchedule.repeatMode || 'daily',
        whatsappRepeatWeekDays: customerAutoSchedule.repeatWeekDays || [6, 0, 1, 2, 3, 4],
        whatsappRepeatEveryDays: customerAutoSchedule.repeatEveryDays || 1,
        updatedAtMs: nowMs,
      };
      await onSaveSettings({ autoSchedule: autoPayload as WorkspaceSettings['autoSchedule'] });

      const partyUpdates = parties
        .filter((p) => p && (p.customReminders?.length || typeof p.debtReminderIncludeAmount === 'boolean' || typeof p.debtReminderEnabled === 'boolean'))
        .map((p) => ({
          id: p.id,
          debtReminderEnabled: p.debtReminderEnabled,
          debtReminderIncludeAmount: p.debtReminderIncludeAmount,
          debtReminderFrequency: p.debtReminderFrequency,
          nextReminderDate: p.nextReminderDate,
          debtReminderNote: p.debtReminderNote,
          customReminders: p.customReminders,
          updatedAtMs: nowMs,
        }));

      const res = await pushAutoSendSettingsToRelay(settings.ownerId, {
        autoSchedule: autoPayload,
        partyUpdates,
        updatedAtMs: nowMs,
      });

      const msg = res.ok
        ? `تم الحفظ والرفع إلى الكمبيوتر بنجاح (${res.updatedPartiesCount || 0} عميل) ✓`
        : res.error || 'تم الحفظ محلياً وسيتم الرفع عند توفر الاتصال';
      setAutoSendSyncFeedback(msg);
      setTimeout(() => setAutoSendSyncFeedback((prev) => (prev === msg ? null : prev)), 6000);
    } finally {
      setAutoSendSyncBusy(false);
    }
  };

  const renderAutoTextWorkspaceNode = () => (
    <AutoTextWorkspace
      allParties={parties}
      debtors={stats.debtors}
      dueParties={stats.dueList}
      invoices={invoices}
      vouchers={vouchers}
      settings={settings}
      getPartySummaries={getPartyCurrencySummaries}
      tasks={autoTasks}
      logs={autoLogs}
      customTemplates={customTemplates}
      accessibilitySettings={autoAccessibility}
      wakeLockActive={wakeLockActive}
      onUpdateAccessibility={setAutoAccessibility}
      activeRunner={activeRunner}
      activeSmsRunner={activeSmsRunner}
      nativeSmsPermissionGranted={nativeSmsPermissionGranted}
      onRequestNativeSmsPermission={requestNativeSmsPermission}
      pendingConfirmTask={pendingConfirmTask}
      nowMs={nowMs}
      composerInitialRecipients={composerPrefillRecipients}
      composerTemplatePrefill={composerPrefillTemplate}
      composerChannelPrefill={composerPrefillChannel}
      composerOpen={composerOpen}
      editingTask={editingTask}
      onCloseComposer={() => {
        setComposerOpen(false);
        setEditingTask(null);
        setComposerPrefillRecipients(null);
        setComposerPrefillTemplate(undefined);
        setComposerPrefillChannel(undefined);
      }}
      onOpenNewComposer={(prefill, tpl, ch) => openAutoTextComposer(prefill, tpl, ch)}
      onEditTask={(task) => {
        setEditingTask(task);
        setComposerPrefillRecipients(task.recipients);
        setComposerPrefillChannel(task.channel);
        setComposerOpen(true);
      }}
      onSaveTask={handleSaveAutoTextTask}
      onToggleTaskEnabled={(taskId) =>
        setAutoTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, enabled: !t.enabled, status: !t.enabled ? 'pending' : 'paused' }
              : t
          )
        )
      }
      onDeleteTask={(taskId) => setAutoTasks((prev) => prev.filter((t) => t.id !== taskId))}
      onDuplicateTask={(task) => {
        const copy: AutoTextTask = {
          ...task,
          id: `atx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: `${task.title} (نسخة)`,
          createdAt: new Date().toISOString(),
          sentCount: 0,
          failedCount: 0,
          status: 'pending',
          enabled: true,
        };
        setAutoTasks((prev) => [copy, ...prev]);
      }}
      onRunTaskNow={(task) => startRunnerForTask(task, 'manual_immediate')}
      onConfirmPendingTask={handleConfirmPendingTask}
      onRunnerControl={handleRunnerControl}
      onSmsRunnerControl={handleSmsRunnerControl}
      onResendLogEntry={handleResendLogEntry}
      onClearLogs={(statusFilter) =>
        setAutoLogs((prev) =>
          prev.filter((l) =>
            statusFilter === 'sent'
              ? l.status !== 'sent'
              : l.status !== 'failed' && l.status !== 'skipped'
          )
        )
      }
      onSaveCustomTemplate={(tpl, editId) => {
        if (editId) {
          setCustomTemplates((prev) =>
            prev.map((item) => (item.id === editId ? { ...item, ...tpl } : item))
          );
        } else {
          setCustomTemplates((prev) => [
            { ...tpl, id: `custom_${Date.now()}`, builtIn: false },
            ...prev,
          ]);
        }
      }}
      onDeleteCustomTemplate={(tplId) =>
        setCustomTemplates((prev) => prev.filter((item) => item.id !== tplId))
      }
      autoSendEnabled={customerAutoSchedule.enabled}
      autoSendTime={customerAutoSchedule.sendTime}
      autoSendIncludeAmount={customerAutoSchedule.includeAmount !== false}
      autoSendRepeatMode={customerAutoSchedule.repeatMode || 'daily'}
      autoSendWeekDays={customerAutoSchedule.repeatWeekDays || [6, 0, 1, 2, 3, 4]}
      autoSendEveryDays={customerAutoSchedule.repeatEveryDays || 1}
      onUpdateAutoSendConfig={handleUpdateAutoSendConfig}
      onBulkApplyAutoSendToAllCustomers={handleBulkApplyAutoSendToAllCustomers}
      onPushAutoSendSettingsToPc={handlePushAutoSendSettingsToPc}
      autoSendSyncBusy={autoSendSyncBusy}
      autoSendSyncFeedback={autoSendSyncFeedback}
    />
  );

  return (
    <div className="space-y-4 pb-16">
      {uiMode === 'muhasib' ? (
        <>
          <div
            className={muhasibBottomTab === 'autotext' ? 'hidden' : 'block'}
            aria-hidden={muhasibBottomTab === 'autotext'}
          >
            <MuhasibSoftMobileView
              parties={parties}
              accounts={accounts}
              invoices={invoices}
              vouchers={vouchers}
              repairs={repairs}
              installments={installments}
              imeis={imeis}
              products={products}
              dailyBackup={dailyBackup}
              settings={settings}
              partyMultiCurrencyMap={partyMultiCurrencyMap}
              syncState={syncState}
              onTriggerSyncNow={onTriggerSyncNow}
              onWipePhoneAndPullFromPc={onWipePhoneAndPullFromPc}
              onDismissSyncToast={onDismissSyncToast}
              bottomTab={muhasibBottomTab}
              onChangeBottomTab={setMuhasibBottomTab}
              dueCount={stats.dueList.length}
              pendingAutoTasksCount={stats.pendingAutoTasksCount}
              countryCode={countryCode}
              onSwitchToClassicView={() => setUiMode('classic')}
              onOpenAddCustomer={openAddCustomerOpeningModal}
              onOpenEditOpening={openEditOpeningBalanceModal}
              onOpenScheduleModal={openScheduleModal}
              onOpenStaffAlert={(p) => setStaffAlertCustomer(p)}
              onOpenStatementModal={openStatementModal}
              onPrintPartyPdf={(p) => void handleQuickPartyStatementAction(p, 'print')}
              onDownloadPartyPdf={(p) => void handleQuickPartyStatementAction(p, 'download')}
              onSendPartyPdfWhatsApp={(p) => void handleQuickPartyStatementAction(p, 'whatsapp_pdf')}
              busyPdfPartyId={busyPdfPartyId}
              onOpenInstantSend={() => setInstantSendModalOpen(true)}
              onOpenSmartPdf={() => setSmartPdfModalOpen(true)}
              onOpenAutoTextForParty={(party) => {
                setMuhasibBottomTab('autotext');
                openAutoTextComposer([
                  {
                    id: party.id,
                    partyId: party.id,
                    name: party.name,
                    phone: party.phone || '',
                  },
                ]);
              }}
              onQuickFrequencyChange={handleQuickFrequencyChange}
              onQuickSmsFrequencyChange={handleQuickSmsFrequencyChange}
              smsAutoScheduleTime={simSmsAutoSchedule.sendTime}
              smsAutoScheduleSimSlot={simSmsAutoSchedule.simSlot}
              onUpdateSmsScheduleTime={(time) => {
                resetSimSmsAttemptedCache();
                setSimSmsAutoSchedule((prev) => ({
                  ...prev,
                  sendTime: time || '18:30',
                }));
              }}
              onUpdateSmsScheduleSimSlot={(slot) => {
                resetSimSmsAttemptedCache();
                setSimSmsAutoSchedule((prev) => ({
                  ...prev,
                  simSlot: slot,
                }));
              }}
              onDirectWhatsAppReminder={handleDirectCustomerWhatsApp}
              onOpenWhatsAppChat={handleOpenCustomerWhatsAppChat}
              buildCustomerReminderMsg={(party, includeAmountOverride) =>
                renderUnmixedAutoTextMessage(
                  debtTemplate,
                  {
                    name: party.name,
                    party,
                    summaries: getPartyCurrencySummaries(party),
                    invoices,
                    vouchers,
                  },
                  settings,
                  typeof includeAmountOverride === 'boolean'
                    ? { includeAmount: includeAmountOverride }
                    : undefined
                )
              }
              buildCustomerSmsUrl={(party, msg) => buildCleanCustomerSmsUrl(party, msg)}
              onMarkReminderDispatched={handleMarkReminderDispatched}
              autoSendEnabled={customerAutoSchedule.enabled}
              autoSendTime={customerAutoSchedule.sendTime}
              autoSendIncludeAmount={customerAutoSchedule.includeAmount !== false}
              autoSendRepeatMode={customerAutoSchedule.repeatMode || 'daily'}
              autoSendWeekDays={customerAutoSchedule.repeatWeekDays || [6, 0, 1, 2, 3, 4]}
              autoSendEveryDays={customerAutoSchedule.repeatEveryDays || 1}
              onUpdateAutoSendConfig={handleUpdateAutoSendConfig}
              onBulkApplyAutoSendToAllCustomers={handleBulkApplyAutoSendToAllCustomers}
              onPushAutoSendSettingsToPc={handlePushAutoSendSettingsToPc}
              autoSendSyncBusy={autoSendSyncBusy}
              autoSendSyncFeedback={autoSendSyncFeedback}
              onCreateParty={onCreateParty}
              onUpdateParty={onUpdateParty}
              onCreateAccount={onCreateAccount}
              onUpdateAccount={onUpdateAccount}
              onRecordQuickExpense={onRecordQuickExpense}
              onCreateVoucher={onCollectVoucher}
              onUpdateVoucher={onUpdateVoucher}
              onWhatsAppVoucher={onWhatsAppVoucher}
              sendingSingleBgId={sendingSingleBgId}
              sendingOmarReport={sendingOmarReport}
              onSendOmarPdfNow={() => void sendOmarDailyReportNow({ mode: 'manual_whatsapp' })}
              onDownloadOmarPdfNow={() => void downloadOmarCustomersPdfNow()}
              omarPhone={omarDailySchedule.recipientPhone || '777853253'}
            />
          </div>

          {visitedMuhasibAutotext && (
            <div
              className={muhasibBottomTab === 'autotext' ? 'space-y-2.5 pb-20 amh-tab-reveal' : 'hidden'}
              aria-hidden={muhasibBottomTab !== 'autotext'}
            >
              <div className="flex items-center justify-between gap-2 bg-slate-900 text-white rounded-xl px-3 py-2 border border-slate-700">
                <div className="text-[11px] font-bold">
                  الرسائل التلقائية والجدولة (AutoText — تخطي يوم الجمعة مفعّل ✓)
                </div>
                <button
                  type="button"
                  onClick={() => setMuhasibBottomTab('accounts')}
                  className="px-2.5 py-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 active:scale-95 transition-all text-white rounded-lg whitespace-nowrap shrink-0"
                >
                  العودة للحسابات
                </button>
              </div>
              {renderAutoTextWorkspaceNode()}
            </div>
          )}
        </>
      ) : (
        <>
      {/* Compact Header & Primary Action Bar */}
      <div className="amh-card border rounded-xl p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold text-slate-900 tracking-tight">
            {isStandaloneApp ? 'تطبيق المقاضاة وتحصيل الديون' : 'المقاضاة وتحصيل الديون'}
          </h1>
          <p className="text-[10.5px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span>{stats.totalCustomers} عميل</span>
            <span>·</span>
            <span className="text-red-500 font-semibold">{stats.debtorsCount} مدين</span>
            <span>·</span>
            <span>أرصدة منفصلة لكل عملة بدون خلط</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setUiMode('muhasib')}
            className="amh-header-btn min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
            title="التبديل إلى واجهة المحاسب سوفت الاحترافية"
          >
            <Smartphone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>واجهة المحاسب سوفت</span>
          </button>
          {onCreateParty && (
            <button
              type="button"
              data-amh-write="true"
              onClick={openAddCustomerOpeningModal}
              className="amh-header-btn min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>+ عميل / افتتاحي</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setInstantSendModalOpen(true)}
            className="btn-gold min-h-[34px] px-3 py-1 text-[11px] font-bold rounded-xl inline-flex items-center gap-1 whitespace-nowrap shadow-xs"
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span>إرسال فوري</span>
          </button>
          {onCreateParty && (
            <button
              type="button"
              data-amh-write="true"
              onClick={() => setSmartPdfModalOpen(true)}
              className="amh-header-btn min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D9B23B] shrink-0" />
              <span>استيراد PDF</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => openAutoTextComposer()}
            className="amh-header-btn min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>+ جدولة</span>
          </button>
          {customerAccounts.length > 0 && (
            <button
              type="button"
              onClick={() => openStatementModal(batchDebtors[0] || customerAccounts[0])}
              className="amh-header-btn min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>كشف حساب</span>
            </button>
          )}
          {onOpenAutoQueue && stats.dueList.length > 0 && (
            <button
              type="button"
              onClick={onOpenAutoQueue}
              className="amh-header-btn min-h-[34px] px-2.5 py-1 text-[11px] font-bold border-amber-500/40 rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>مستحق ({stats.dueList.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Notifications, runners & reminders are routed exclusively to the System Notification Bar */}

      {/* Clean 4-Column Multi-Currency KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="amh-card border border-r-4 border-r-red-500 rounded-xl p-2 min-w-0">
          <div className="text-[10px] font-semibold text-slate-500">ديون الريال اليمني (ر.ي)</div>
          <div
            className="font-display font-mono-num tabular-nums text-[clamp(12px,3.4vw,14px)] tracking-tight font-bold text-red-700 mt-0.5 whitespace-nowrap"
            dir="ltr"
          >
            {formatMoney(stats.debtByCurrency.YER, 'YER')}
          </div>
        </div>

        <div className="amh-card border border-r-4 border-r-amber-500 rounded-xl p-2 min-w-0">
          <div className="text-[10px] font-semibold text-slate-500">ديون الريال السعودي (ر.س)</div>
          <div
            className="font-display font-mono-num tabular-nums text-[clamp(12px,3.4vw,14px)] tracking-tight font-bold text-amber-700 mt-0.5 whitespace-nowrap"
            dir="ltr"
          >
            {formatMoney(stats.debtByCurrency.SAR, 'SAR')}
          </div>
        </div>

        <div className="amh-card border border-r-4 border-r-sky-600 rounded-xl p-2 min-w-0">
          <div className="text-[10px] font-semibold text-slate-500">ديون الدولار الأمريكي ($)</div>
          <div
            className="font-display font-mono-num tabular-nums text-[clamp(12px,3.4vw,14px)] tracking-tight font-bold text-sky-700 mt-0.5 whitespace-nowrap"
            dir="ltr"
          >
            {formatMoney(stats.debtByCurrency.USD, 'USD')}
          </div>
        </div>

        <div className="amh-card border border-r-4 border-r-emerald-600 rounded-xl p-2">
          <div className="text-[10px] font-semibold text-slate-500">العملاء والجدولة النشطة</div>
          <div className="flex items-baseline justify-between gap-1.5 mt-0.5">
            <div className="font-display font-mono-num tabular-nums text-xs sm:text-sm font-bold text-slate-900">
              {stats.debtorsCount}
              <span className="text-[10px] font-sans font-normal text-slate-500 mr-1">
                مدين / {stats.totalCustomers}
              </span>
            </div>
            <span className="text-[10px] font-bold text-emerald-700 font-mono-num tabular-nums whitespace-nowrap">
              {stats.pendingAutoTasksCount} مهمة
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Automation & Omar Daily Report Summary Bar (Keeps Customers List Immediately Visible!) */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700">
            <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>الإرسال التلقائي والجدولة:</span>
            </span>
            <span className="text-[11px] text-slate-600">
              واتساب:{' '}
              <strong className={customerAutoSchedule.enabled ? 'text-emerald-700' : 'text-slate-500'}>
                {customerAutoSchedule.enabled ? customerAutoSchedule.sendTime : 'متوقف'}
              </strong>
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-[11px] text-slate-600">
              SMS الشريحة:{' '}
              <strong className={simSmsAutoSchedule.enabled ? 'text-sky-700' : 'text-slate-500'}>
                {simSmsAutoSchedule.enabled ? simSmsAutoSchedule.sendTime : 'متوقف'}
              </strong>
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-[11px] text-slate-600">
              تقرير عمر PDF (777853253):{' '}
              <strong className={omarDailySchedule.enabled ? 'text-amber-700' : 'text-slate-500'}>
                {omarDailySchedule.enabled ? `يومياً ${omarDailySchedule.sendTime}` : 'متوقف'}
              </strong>
              {omarDailySchedule.lastSentDate === realToday && (
                <span className="text-emerald-700 font-bold mr-1">✓</span>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={sendingOmarReport}
              onClick={() => void sendOmarDailyReportNow({ mode: 'manual_whatsapp' })}
              className="min-h-[34px] px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
              title="إرسال بيانات كل العملاء وأرصدتهم وأرقامهم كملف PDF إلى عمر (777853253) الآن عبر واتساب"
            >
              <Send className="w-3 h-3 shrink-0" />
              <span>{sendingOmarReport ? 'جارٍ تجهيز وإرسال PDF...' : 'إرسال PDF لعمر الآن'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAutoScheduleDrawer((prev) => !prev)}
              className="min-h-[34px] px-2.5 py-1.5 text-[11px] font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>{showAutoScheduleDrawer ? 'إخفاء إعدادات الجدولة' : 'إدارة الجدولة والربط'}</span>
              {showAutoScheduleDrawer ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
          </div>
        </div>

        {showAutoScheduleDrawer && (
          <div className="p-3.5 border-t border-slate-200 space-y-3 bg-white">
            {/* Background Zero-UI Silent WhatsApp Auto-Sender Panel */}
            {canRunBgOnThisDevice || showDesktopBgPanelOverride ? (
              <div className="space-y-2">
                <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    وضع الإرسال التلقائي لواتساب في الخلفية: مفعّل عبر الكمبيوتر فقط (وتعديل الوقت عبر الهاتف فقط)
                  </span>
                  {!canRunBgOnThisDevice && (
                    <button
                      type="button"
                      onClick={() => setShowDesktopBgPanelOverride(false)}
                      className="px-2.5 py-1 text-[11px] font-bold bg-white border border-emerald-300 text-emerald-900 rounded-lg hover:bg-emerald-100"
                    >
                      إخفاء لوحة الخلفية
                    </button>
                  )}
                </div>
                <BackgroundWhatsAppPanel
                  defaultPhone={settings.companyPhone || '+967771418679'}
                  selectedOrDueCount={
                    selectedIds.size > 0
                      ? displayedParties.filter(
                          (p) => selectedIds.has(p.id) && isValidAutoTextPhone(p.phone, countryCode)
                        ).length
                      : batchDebtors.filter((p) => isValidAutoTextPhone(p.phone, countryCode)).length
                  }
                  sendingBatch={sendingBatchBg}
                  onSendBatchSilent={() => void handleSendBatchBackgroundSilent()}
                />
              </div>
            ) : (
              <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="font-bold text-amber-950">
                    الإرسال التلقائي عبر واتساب مخصّص للعمل عبر الكمبيوتر فقط
                  </div>
                  <p className="text-[11px] text-amber-900">
                    يعمل التذكير التلقائي عبر واتساب من الكمبيوتر فقط، بينما يمكنك عبر الهاتف تعديل أوقات الجدولة وإرسال الرسائل النصية SMS حصرياً.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDesktopBgPanelOverride(true)}
                  className="px-3 py-1.5 text-[11px] font-bold bg-white border border-amber-300 text-amber-950 rounded-lg hover:bg-amber-100 whitespace-nowrap"
                >
                  معاينة حالة ربط واتساب
                </button>
              </div>
            )}

            {/* TWO STRICTLY SEPARATED AUTO-SCHEDULE PANELS: (1) WHATSAPP ONLY, (2) PHONE SIM SMS ONLY */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {/* 1. WHATSAPP-ONLY AUTOMATIC SCHEDULE CARD */}
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customerAutoSchedule.enabled}
                      onChange={(e) => {
                        resetAttemptedCache();
                        setCustomerAutoSchedule((prev) => ({ ...prev, enabled: e.target.checked }));
                      }}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span className="text-xs font-bold text-emerald-950">
                      جدولة رسائل واتساب التلقائية (منفصلة عن SMS)
                    </span>
                  </label>
                  <span
                    className={`text-[11px] font-bold ${
                      customerAutoSchedule.enabled
                        ? canRunBgOnThisDevice
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {customerAutoSchedule.enabled
                      ? canRunBgOnThisDevice
                        ? `نشط (${customerAutoSchedule.sendTime})`
                        : `يعمل عبر الكمبيوتر (${customerAutoSchedule.sendTime})`
                      : 'متوقف'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <div
                    className={`flex items-center gap-1.5 border border-emerald-200 rounded-lg px-2 py-1 ${
                      isPhoneDevice() ? 'bg-white' : 'bg-slate-100'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 text-emerald-700" />
                    <span className="text-[11px] font-semibold text-slate-600">الساعة:</span>
                    <input
                      type="time"
                      dir="ltr"
                      disabled={!isPhoneDevice()}
                      value={customerAutoSchedule.sendTime}
                      onChange={(e) => {
                        if (!isPhoneDevice()) return;
                        resetAttemptedCache();
                        setCustomerAutoSchedule((prev) => ({
                          ...prev,
                          sendTime: e.target.value || '19:00',
                        }));
                      }}
                      title={
                        isPhoneDevice()
                          ? 'تعديل وقت إرسال واتساب التلقائي'
                          : 'تعديل الوقت متاح عبر الهاتف فقط'
                      }
                      className="text-xs font-mono-num font-bold text-slate-900 bg-transparent focus:outline-none disabled:text-slate-500 disabled:cursor-not-allowed"
                    />
                    {!isPhoneDevice() && (
                      <span className="text-[10px] font-bold text-amber-700 whitespace-nowrap">
                        (الوقت من الهاتف)
                      </span>
                    )}
                  </div>

                  <select
                    aria-label="تطبيق واتساب للإرسال المجدول"
                    value={customerAutoSchedule.channel}
                    onChange={(e) => {
                      resetAttemptedCache();
                      setCustomerAutoSchedule((prev) => ({
                        ...prev,
                        channel: e.target.value as 'whatsapp' | 'whatsapp_business',
                      }));
                    }}
                    className="px-2 py-1.5 text-[11px] font-bold bg-white border border-emerald-200 text-emerald-950 rounded-lg"
                  >
                    <option value="whatsapp">واتساب العادي</option>
                    <option value="whatsapp_business">واتساب أعمال</option>
                  </select>

                  <button
                    type="button"
                    disabled={applyingBulkSchedule}
                    onClick={() =>
                      void handleBulkAutoWhatsAppSchedule(
                        selectedParties.length > 0 ? selectedParties : stats.debtors,
                        'daily'
                      )
                    }
                    className="px-2.5 py-1.5 text-[11px] font-bold bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    كل يوم ({customerAutoSchedule.sendTime})
                  </button>

                  <button
                    type="button"
                    disabled={applyingBulkSchedule}
                    onClick={() =>
                      void handleBulkAutoWhatsAppSchedule(
                        selectedParties.length > 0 ? selectedParties : stats.debtors,
                        'weekly'
                      )
                    }
                    className="px-2.5 py-1.5 text-[11px] font-bold bg-white hover:bg-teal-100 text-teal-900 border border-teal-300 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    كل أسبوع
                  </button>
                </div>
              </div>

              {/* 2. PHONE SIM-CARD SMS-ONLY AUTOMATIC SCHEDULE CARD */}
              <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3 space-y-2.5">
                {isPhoneDevice() || nativeSmsBridgePresent ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={simSmsAutoSchedule.enabled}
                          onChange={(e) => {
                            resetSimSmsAttemptedCache();
                            setSimSmsAutoSchedule((prev) => ({ ...prev, enabled: e.target.checked }));
                          }}
                          className="w-4 h-4 accent-sky-700"
                        />
                        <Smartphone className="w-4 h-4 text-sky-700 shrink-0" />
                        <span className="text-xs font-bold text-sky-950">
                          جدولة رسائل SMS عبر شريحة الهاتف (منفصلة عن واتساب)
                        </span>
                      </label>

                      <div className="flex items-center gap-2">
                        {nativeSmsBridgePresent && !nativeSmsPermissionGranted && (
                          <button
                            type="button"
                            onClick={() => requestNativeSmsPermission()}
                            className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white inline-flex items-center gap-1"
                          >
                            <ShieldCheck className="w-3 h-3" />
                            <span>منح صلاحية SMS</span>
                          </button>
                        )}
                        <span
                          className={`text-[11px] font-bold ${
                            simSmsAutoSchedule.enabled ? 'text-sky-700' : 'text-slate-500'
                          }`}
                        >
                          {simSmsAutoSchedule.enabled
                            ? `نشط (${simSmsAutoSchedule.sendTime})`
                            : 'متوقف'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <div className="flex items-center gap-1.5 bg-white border border-sky-200 rounded-lg px-2 py-1">
                        <Clock className="w-3.5 h-3.5 text-sky-700" />
                        <input
                          type="time"
                          dir="ltr"
                          value={simSmsAutoSchedule.sendTime}
                          onChange={(e) => {
                            resetSimSmsAttemptedCache();
                            setSimSmsAutoSchedule((prev) => ({
                              ...prev,
                              sendTime: e.target.value || '20:00',
                            }));
                          }}
                          className="text-xs font-mono-num font-bold text-slate-900 focus:outline-none"
                        />
                      </div>

                      <select
                        aria-label="اختيار شريحة الاتصال لإرسال SMS"
                        value={simSmsAutoSchedule.simSlot}
                        onChange={(e) => {
                          resetSimSmsAttemptedCache();
                          setSimSmsAutoSchedule((prev) => ({
                            ...prev,
                            simSlot: e.target.value as AutoTextSimSlot,
                          }));
                        }}
                        className="px-2 py-1.5 text-[11px] font-bold bg-white border border-sky-200 text-sky-950 rounded-lg"
                      >
                        <option value="default">الشريحة الافتراضية</option>
                        <option value="sim1">SIM 1</option>
                        <option value="sim2">SIM 2</option>
                      </select>

                      <select
                        aria-label="العملاء المستهدفون لرسائل SMS المجدولة"
                        value={simSmsAutoSchedule.targetMode}
                        onChange={(e) => {
                          resetSimSmsAttemptedCache();
                          setSimSmsAutoSchedule((prev) => ({
                            ...prev,
                            targetMode: e.target.value as 'due_scheduled' | 'all_debtors',
                          }));
                        }}
                        className="px-2 py-1.5 text-[11px] font-bold bg-white border border-sky-200 text-sky-950 rounded-lg"
                      >
                        <option value="due_scheduled">المستحقون المجدولون</option>
                        <option value="all_debtors">كل المدينين</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          const targets =
                            selectedParties.length > 0
                              ? selectedParties
                              : simSmsAutoSchedule.targetMode === 'all_debtors'
                              ? stats.debtors
                              : stats.dueList.length > 0
                              ? stats.dueList
                              : stats.debtors;
                          runSimSmsNowForTargets(targets);
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>
                          إرسال SMS الآن (
                          {selectedParties.length > 0 ? selectedParties.length : stats.debtors.length})
                        </span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                    <div className="flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-sky-700 shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-sky-950">
                          الرسائل النصية (SMS) عبر الهاتف فقط
                        </div>
                        <div className="text-[11px] text-sky-900">
                          إرسال وجدولة رسائل SMS عبر شريحة الهاتف متاح حصرياً من تطبيق الهاتف.
                        </div>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900 border border-sky-300 whitespace-nowrap">
                      عبر الهاتف فقط
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 3) OMAR (777853253) DAILY ALL-CUSTOMERS BALANCES & PHONES REPORT BAR */}
            <div className="bg-amber-50/75 border border-amber-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={omarDailySchedule.enabled}
                    onChange={(e) =>
                      setOmarDailySchedule((prev) => ({
                        ...prev,
                        enabled: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded accent-amber-600"
                  />
                  <span className="text-xs font-bold text-amber-950 flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-amber-700" />
                    <span>إرسال ملف PDF ببيانات وأرصدة كل العملاء يومياً إلى عمر (777853253)</span>
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center gap-1 bg-white border border-amber-300 rounded-lg px-2 py-1">
                  <span className="text-[10px] font-bold text-amber-900">الرقم:</span>
                  <input
                    type="text"
                    dir="ltr"
                    aria-label="رقم عمر لاستلام كشف العملاء اليومي"
                    value={omarDailySchedule.recipientPhone}
                    onChange={(e) =>
                      setOmarDailySchedule((prev) => ({
                        ...prev,
                        recipientPhone: e.target.value,
                      }))
                    }
                    className="w-28 text-xs font-mono-num font-bold text-slate-900 focus:outline-none"
                  />
                </div>

                <div
                  className={`inline-flex items-center gap-1 border border-amber-300 rounded-lg px-2 py-1 ${
                    isPhoneDevice() ? 'bg-white' : 'bg-slate-100'
                  }`}
                >
                  <Clock className="w-3 h-3 text-amber-700" />
                  <input
                    type="time"
                    disabled={!isPhoneDevice()}
                    aria-label="وقت الإرسال اليومي إلى عمر 777853253"
                    value={omarDailySchedule.sendTime}
                    onChange={(e) => {
                      if (!isPhoneDevice()) return;
                      setOmarDailySchedule((prev) => ({
                        ...prev,
                        sendTime: e.target.value || '20:00',
                      }));
                    }}
                    title={
                      isPhoneDevice()
                        ? 'تعديل وقت الإرسال اليومي إلى عمر'
                        : 'تعديل الوقت متاح عبر الهاتف فقط'
                    }
                    className="text-xs font-mono-num font-bold text-slate-900 bg-transparent focus:outline-none disabled:text-slate-500 disabled:cursor-not-allowed"
                  />
                  {!isPhoneDevice() && (
                    <span className="text-[10px] font-bold text-amber-800 whitespace-nowrap">
                      (من الهاتف)
                    </span>
                  )}
                </div>

                <select
                  aria-label="نطاق العملاء في كشف عمر اليومي"
                  value={omarDailySchedule.includeZeroBalance ? 'all' : 'debtors_only'}
                  onChange={(e) =>
                    setOmarDailySchedule((prev) => ({
                      ...prev,
                      includeZeroBalance: e.target.value === 'all',
                    }))
                  }
                  className="px-2 py-1.5 text-[11px] font-bold bg-white border border-amber-300 text-amber-950 rounded-lg"
                >
                  <option value="all">كل العملاء ({stats.totalCustomers})</option>
                  <option value="debtors_only">المدينون فقط ({stats.debtorsCount})</option>
                </select>

                <button
                  type="button"
                  disabled={sendingOmarReport}
                  onClick={() => void sendOmarDailyReportNow({ mode: 'manual_whatsapp' })}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Send className="w-3 h-3" />
                  <span>{sendingOmarReport ? 'جارٍ الإرسال...' : 'إرسال PDF'}</span>
                </button>

                <button
                  type="button"
                  disabled={sendingOmarReport}
                  onClick={() => void downloadOmarCustomersPdfNow()}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <FileDown className="w-3 h-3" />
                  <span>تحميل PDF</span>
                </button>

                {isPhoneDevice() && (
                  <button
                    type="button"
                    onClick={() => void sendOmarDailyReportNow({ mode: 'manual_sms' })}
                    className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <MessageSquare className="w-3 h-3" />
                    <span>SMS لعمر</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowOmarReportPreview((p) => !p)}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{showOmarReportPreview ? 'إخفاء المعاينة' : 'معاينة البيانات'}</span>
                </button>
              </div>

              {showOmarReportPreview && (
                <div className="w-full mt-2 bg-white border border-amber-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-950">
                    <span>
                      معاينة بيانات العملاء التي ستُرسل كملف PDF إلى عمر ({omarDailySchedule.recipientPhone}):
                    </span>
                    <span className="font-mono-num text-slate-500">{stats.totalCustomers} عميل</span>
                  </div>
                  <pre className="text-[11px] leading-relaxed whitespace-pre-wrap font-sans bg-slate-50 border border-slate-200 rounded-lg p-2.5 max-h-60 overflow-y-auto text-slate-800">
                    {omarAllCustomersMsg}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Unified Top Workspace Switcher (Mobile-Friendly Segmented Tabs) */}
      <div className="amh-seg-track rounded-2xl p-1 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('customers')}
          className={`min-h-[40px] py-2 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            activeTab === 'customers' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="sm:hidden">العملاء ({stats.totalCustomers})</span>
          <span className="hidden sm:inline">كل العملاء ({stats.totalCustomers})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('autotext')}
          className={`min-h-[40px] py-2 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            activeTab === 'autotext' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Zap className="w-4 h-4 shrink-0" />
          <span className="sm:hidden">AutoText</span>
          <span className="hidden sm:inline">الجدولة و AutoText</span>
          {stats.pendingAutoTasksCount > 0 && (
            <span className="font-mono-num tabular-nums opacity-90">
              ({stats.pendingAutoTasksCount})
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`min-h-[40px] py-2 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            activeTab === 'settings' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Settings2 className="w-4 h-4 shrink-0" />
          <span className="sm:hidden">الإعدادات</span>
          <span className="hidden sm:inline">الإعدادات وتنبيه المدير</span>
        </button>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: ALL CUSTOMERS COMPLETELY (100% PERSISTENT DOM)               */}
      {/* =================================================================== */}
      {visitedClassicTabs.has('customers') && (
        <div
          ref={customersCardRef}
          className={
            activeTab === 'customers'
              ? 'bg-white border border-slate-200 rounded-xl overflow-x-clip shadow-2xs amh-tab-reveal'
              : 'hidden'
          }
          aria-hidden={activeTab !== 'customers'}
        >
          {/* PINNED STICKY SEARCH BAR — Always reachable while scrolling through customers */}
          <div
            className={`sticky z-20 ${
              isStandaloneApp ? 'top-[52px]' : 'top-[44px]'
            } bg-white border-b border-slate-200 px-3 sm:px-4 py-2.5 shadow-sm rounded-t-2xl`}
          >
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => handleSearchInputChange(e.target.value)}
                  placeholder="ابحث عن أي عميل بالاسم أو رقم الهاتف أو التصنيف..."
                  className="w-full min-h-[40px] pr-9 pl-16 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                />
                <div className="absolute left-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {search.trim() && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="مسح البحث"
                      title="مسح البحث"
                      className="p-1 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/70"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <span
                    className="text-[10px] font-mono-num tabular-nums font-bold text-slate-500 px-1"
                    title="عدد العملاء المطابقين"
                  >
                    {displayedParties.length}
                  </span>
                </div>
              </div>

              <div className="hidden sm:flex items-center gap-2 shrink-0">
                <select
                  aria-label="فلترة حسب العملة"
                  value={currencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
                  className="min-h-[40px] px-2.5 py-2 text-xs font-semibold bg-sky-50 border border-sky-200 text-sky-900 rounded-xl"
                >
                  <option value="ALL">كل العملات</option>
                  <option value="YER">ريال يمني (YER)</option>
                  <option value="SAR">ريال سعودي (SAR)</option>
                  <option value="USD">دولار ($ USD)</option>
                </select>

                <select
                  aria-label="ترتيب العملاء"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="min-h-[40px] px-2.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 text-slate-800 rounded-xl"
                >
                  <option value="due_first">المستحق والأعلى أولاً</option>
                  <option value="highest_debt">حسب الأكبر مديونية</option>
                  <option value="oldest">حسب الأقدم</option>
                  <option value="last_payment">حسب آخر تسديد</option>
                  <option value="name_asc">الاسم (أ - ي)</option>
                  <option value="no_phone_first">بدون رقم هاتف أولاً</option>
                </select>
              </div>
            </div>
          </div>

          {/* Secondary Toolbar: Mobile Currency/Sort + Filter Chips + Multi-Select Quick Controls */}
          <div className="px-3 sm:px-4 py-3 border-b border-slate-200 space-y-2.5">
            <div className="grid grid-cols-2 gap-2 sm:hidden">
              <select
                aria-label="فلترة حسب العملة"
                value={currencyFilter}
                onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
                className="min-h-[38px] px-2.5 py-1.5 text-xs font-semibold bg-sky-50 border border-sky-200 text-sky-900 rounded-xl"
              >
                <option value="ALL">كل العملات</option>
                <option value="YER">ريال يمني (YER)</option>
                <option value="SAR">ريال سعودي (SAR)</option>
                <option value="USD">دولار ($ USD)</option>
              </select>

              <select
                aria-label="ترتيب العملاء"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="min-h-[38px] px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 text-slate-800 rounded-xl"
              >
                <option value="due_first">المستحق والأعلى أولاً</option>
                <option value="highest_debt">حسب الأكبر مديونية</option>
                <option value="oldest">حسب الأقدم</option>
                <option value="last_payment">حسب آخر تسديد</option>
                <option value="name_asc">الاسم (أ - ي)</option>
                <option value="no_phone_first">بدون رقم هاتف أولاً</option>
              </select>
            </div>

            {/* Filter Chips + Multi-Select Quick Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `كل العملاء (${stats.totalCustomers})` },
                    { id: 'debtors', label: `عليهم ذمم (${stats.debtorsCount})` },
                    { id: 'due_overdue', label: `مستحق اليوم (${stats.dueList.length})` },
                    { id: 'scheduled', label: `مجدول (${stats.scheduledCount})` },
                    { id: 'settled', label: 'مسدد / صفر' },
                    { id: 'all_parties', label: `الكل + الموردين (${stats.totalAllParties})` },
                  ] as Array<{ id: FilterKey; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setFilter(item.id);
                      setClassicVisibleCount(30);
                    }}
                    className={`px-2.5 py-1 text-[10.5px] font-bold rounded-lg border transition-colors whitespace-nowrap ${
                      filter === item.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {isPhoneDevice() && displayedParties.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const total = displayedParties.length;
                        const size = total <= 2 ? 1 : Math.ceil(total / 3);
                        setSelectedIds(new Set(displayedParties.slice(0, size).map((c) => c.id)));
                      }}
                      className="px-2 py-1 font-bold bg-white text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-50"
                    >
                      الأولى
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const total = displayedParties.length;
                        const size = Math.ceil(total / 3);
                        const slice = total <= 2 ? displayedParties : displayedParties.slice(size, Math.min(total, size * 2));
                        setSelectedIds(new Set(slice.map((c) => c.id)));
                      }}
                      className="px-2 py-1 font-bold bg-white text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-50"
                    >
                      الوسط
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const total = displayedParties.length;
                        const size = total <= 2 ? 1 : Math.ceil(total / 3);
                        setSelectedIds(new Set(displayedParties.slice(Math.max(0, total - size)).map((c) => c.id)));
                      }}
                      className="px-2 py-1 font-bold bg-white text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-50"
                    >
                      الأخيرة
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(displayedParties.map((c) => c.id)))}
                  className="px-2.5 py-1 font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                >
                  تحديد المعروض ({displayedParties.length})
                </button>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="px-2.5 py-1 font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200"
                  >
                    إلغاء التحديد ({selectedIds.size})
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Sticky Bulk AutoText Action Bar when customers are selected */}
          {selectedParties.length > 0 && (
            <div className="px-4 py-3 bg-emerald-700 text-white flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold flex items-center gap-2">
                <Check className="w-4 h-4 text-amber-300" />
                <span>تم تحديد {selectedParties.length} عميل للإرسال أو الجدولة</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInstantSendModalOpen(true)}
                  className="px-3.5 py-1.5 text-xs font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg inline-flex items-center gap-1 shadow-xs"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>إرسال فوري بصيغة مخصّصة ({selectedParties.length})</span>
                </button>
                {isPhoneDevice() && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleQuickInstantBatch(selectedParties, 'both')}
                      className="px-3 py-1.5 text-xs font-bold bg-emerald-950 hover:bg-emerald-900 text-amber-200 rounded-lg inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>واتساب + SMS فوري</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickInstantBatch(selectedParties, 'sms')}
                      className="px-3 py-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>SMS فوري</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => handleQuickInstantBatch(selectedParties, 'whatsapp')}
                  className="px-3 py-1.5 text-xs font-bold bg-white text-emerald-900 hover:bg-emerald-50 rounded-lg inline-flex items-center gap-1"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>واتساب فوري</span>
                </button>
              </div>
            </div>
          )}

          {/* EMPTY STATE */}
          {displayedParties.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 space-y-3">
              <div>لا يوجد عملاء مطابقون للفلتر الحالي.</div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {filter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('all');
                      setCurrencyFilter('ALL');
                      setSearch('');
                    }}
                    className="px-3.5 py-2 font-bold bg-slate-900 text-white rounded-lg"
                  >
                    إظهار جميع العملاء بالكامل
                  </button>
                )}
                {onCreateParty && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSmartPdfModalOpen(true)}
                      className="px-3.5 py-2 font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <FileUp className="w-4 h-4" />
                      <span>استيراد حسابات وأرصدة من PDF (ذكي)</span>
                    </button>
                    <button
                      type="button"
                      onClick={openAddCustomerOpeningModal}
                      className="px-3.5 py-2 font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg"
                    >
                      + إضافة عميل جديد برصيد افتتاحي
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {/* Unified Single-Column Header */}
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 font-bold">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="تحديد جميع العملاء المعروضين"
                    checked={
                      displayedParties.length > 0 &&
                      displayedParties.every((p) => selectedIds.has(p.id))
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedIds(new Set(displayedParties.map((p) => p.id)));
                      } else {
                        setSelectedIds(new Set());
                      }
                    }}
                    className="w-4 h-4 accent-emerald-600 rounded"
                  />
                  <span>
                    قائمة العملاء في عمود واحد شامل (العميل · الرصيد · الخصائص والإضافات) — (
                    {displayedParties.length})
                  </span>
                </label>
                <span className="text-[11px] font-normal text-slate-500">
                  كل عميل مع رصيده وخصائصه وإضافاته في صف واحد متكامل
                </span>
              </div>

              {/* Single-Column Unified Customer Rows */}
              <div
                ref={classicListScrollRef}
                className="grid grid-cols-1 divide-y divide-slate-200 amh-mobile-gpu-list overflow-y-auto max-h-[72dvh]"
              >
                {virtualClassicParties.topSpacerPx > 0 && (
                  <div aria-hidden="true" style={{ height: `${Math.round(virtualClassicParties.topSpacerPx)}px` }} />
                )}
                {displayedParties.slice(virtualClassicParties.startIndex, virtualClassicParties.endIndex).map((c) => {
                  const summaries = getPartyCurrencySummaries(c);
                  const visibleSummaries =
                    currencyFilter === 'ALL'
                      ? summaries
                      : summaries.filter((s) => s.currency === currencyFilter);
                  const nonZeroSummaries = visibleSummaries.filter(
                    (s) => Math.abs(s.closingBalance) > 0.0001
                  );
                  const badgesToDisplay =
                    nonZeroSummaries.length > 0 ? nonZeroSummaries : visibleSummaries.slice(0, 1);
                  const hasAnyDebt = hasDebtInAnyCurrency(c);
                  const due = isDueOrOverdue(c);
                  const overdue = isOverdue(c);
                  const checked = selectedIds.has(c.id);
                  const freq: DebtReminderFrequency =
                    c.debtReminderEnabled && c.debtReminderFrequency
                      ? c.debtReminderFrequency
                      : 'none';
                  const smsFreq: DebtReminderFrequency =
                    c.smsReminderEnabled && c.smsReminderFrequency
                      ? c.smsReminderFrequency
                      : 'none';
                  const validPhone = isValidAutoTextPhone(c.phone, countryCode);
                  const cleanDigits = validPhone
                    ? normalizeWhatsAppPhone(c.phone || '', countryCode) ||
                      cleanPhoneForSave(c.phone || '', countryCode)
                    : '';

                  return (
                    <div
                      key={c.id}
                      onPointerDown={(e) => {
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        const target = e.target as HTMLElement | null;
                        if (target?.closest('button, a, input, select, textarea')) return;
                        classicLongPressTriggeredRef.current = false;
                        classicLongPressStartRef.current = { x: e.clientX, y: e.clientY };
                        clearClassicLongPress();
                        classicLongPressTimerRef.current = window.setTimeout(() => {
                          classicLongPressTriggeredRef.current = true;
                          classicLongPressTimerRef.current = null;
                          try {
                            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                              navigator.vibrate(25);
                            }
                          } catch {
                            // ignore
                          }
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            next.add(c.id);
                            return next;
                          });
                        }, 480);
                      }}
                      onPointerMove={(e) => {
                        const st = classicLongPressStartRef.current;
                        if (!st) return;
                        if (Math.abs(e.clientX - st.x) > 10 || Math.abs(e.clientY - st.y) > 10) {
                          clearClassicLongPress();
                        }
                      }}
                      onPointerUp={clearClassicLongPress}
                      onPointerCancel={clearClassicLongPress}
                      onPointerLeave={clearClassicLongPress}
                      onClick={(e) => {
                        const target = e.target as HTMLElement | null;
                        if (target?.closest('button, a, input, select, textarea')) return;
                        if (classicLongPressTriggeredRef.current) {
                          classicLongPressTriggeredRef.current = false;
                          return;
                        }
                        if (selectedIds.size > 0) {
                          toggleSelectParty(c.id);
                        }
                      }}
                      className={`px-2.5 py-2 space-y-1.5 transition-colors select-none ${
                        checked
                          ? 'bg-emerald-50/75 ring-1 ring-inset ring-emerald-400/60'
                          : overdue
                          ? 'bg-red-50/30'
                          : due
                          ? 'bg-amber-50/25'
                          : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Row 1: Identity Header — Checkbox + Full Customer Name + Top-Left Status/Frequency Badge */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectParty(c.id)}
                            className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0 cursor-pointer"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-[13px] leading-snug text-slate-900 whitespace-normal break-words line-clamp-2">
                              {c.name}
                            </div>
                            {c.debtReminderNote && (
                              <div className="text-[10px] text-amber-800 whitespace-normal break-words mt-0.5">
                                ملاحظة: {c.debtReminderNote}
                              </div>
                            )}
                          </div>
                        </div>

                        {(c.partyType === 'supplier' ||
                          due ||
                          freq !== 'none' ||
                          smsFreq !== 'none') && (
                          <div className="flex flex-wrap items-center justify-end gap-1 shrink-0 pt-0.5">
                            {c.partyType === 'supplier' && (
                              <span className="px-1.5 py-0.5 text-[9.5px] font-bold bg-slate-100 text-slate-600 rounded whitespace-nowrap">
                                مورد
                              </span>
                            )}
                            {due && (
                              <span
                                className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded whitespace-nowrap ${
                                  overdue
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {overdue ? 'متأخر' : 'مستحق اليوم'}
                              </span>
                            )}
                            {freq !== 'none' && (
                              <span className="px-1.5 py-0.5 text-[9.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60 rounded whitespace-nowrap">
                                {freq === 'daily'
                                  ? 'يومي'
                                  : freq === 'every_2_days'
                                  ? 'كل يومين'
                                  : freq === 'weekly'
                                  ? 'أسبوعي'
                                  : 'مجدول'}
                              </span>
                            )}
                            {smsFreq !== 'none' && (
                              <span className="px-1.5 py-0.5 text-[9.5px] font-bold bg-sky-50 text-sky-800 border border-sky-200/70 rounded whitespace-nowrap">
                                {smsFreq === 'daily'
                                  ? 'SMS يومي'
                                  : smsFreq === 'every_2_days'
                                  ? 'SMS يومين'
                                  : smsFreq === 'weekly'
                                  ? 'SMS أسبوعي'
                                  : 'SMS مجدول'}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Row 2: Full Phone + Contact Quick Icons (Right) & Unmixed Balances (Left) */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100/90">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 flex-1">
                          <span
                            className={`font-mono-num tabular-nums text-[12px] whitespace-nowrap ${
                              validPhone ? 'text-slate-700 font-semibold' : 'text-red-600 font-semibold'
                            }`}
                            dir="ltr"
                          >
                            {c.phone || 'بدون رقم'}
                          </span>
                          {!validPhone && (
                            <ContactPickerButton
                              tinyPlus
                              label="إضافة رقم من جهات الاتصال"
                              countryCode={countryCode}
                              parties={parties}
                              onSelect={(picked) => {
                                const first = picked[0];
                                if (!first?.phone) return;
                                const cleaned =
                                  cleanPhoneForSave(first.phone, countryCode) ||
                                  first.phone.trim();
                                if (cleaned) {
                                  void onUpdateParty(c.id, { phone: cleaned });
                                }
                              }}
                            />
                          )}

                          <span className="inline-flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenCustomerWhatsAppChat(c)}
                              title={validPhone ? 'فتح محادثة واتساب' : 'أضف رقم لفتح واتساب'}
                              aria-label="فتح محادثة واتساب"
                              className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors ${
                                validPhone
                                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-50 hover:bg-slate-100 text-slate-400 border-slate-200'
                              }`}
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                            {isPhoneDevice() &&
                              (validPhone ? (
                                <a
                                  href={`sms:+${cleanDigits}`}
                                  onPointerDown={() => suppressBeforeUnloadTemporarily(3000)}
                                  onClick={() => suppressBeforeUnloadTemporarily(3000)}
                                  title="فتح رسالة نصية SMS"
                                  aria-label="فتح رسالة نصية SMS"
                                  className="w-7 h-7 rounded-lg border bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200 flex items-center justify-center transition-colors"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openScheduleModal(c)}
                                  title="أضف رقم لإرسال رسالة نصية"
                                  aria-label="أضف رقم لإرسال رسالة نصية"
                                  className="w-7 h-7 rounded-lg border bg-slate-50 hover:bg-slate-100 text-slate-400 border-slate-200 flex items-center justify-center transition-colors"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                </button>
                              ))}
                            {validPhone ? (
                              <a
                                href={`tel:+${cleanDigits}`}
                                onPointerDown={() => suppressBeforeUnloadTemporarily(3000)}
                                onClick={() => suppressBeforeUnloadTemporarily(3000)}
                                title="اتصال هاتفي"
                                aria-label="اتصال هاتفي"
                                className="w-7 h-7 rounded-lg border bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200 flex items-center justify-center transition-colors"
                              >
                                <PhoneCall className="w-3.5 h-3.5" />
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openScheduleModal(c)}
                                title="أضف رقم للاتصال الهاتفي"
                                aria-label="أضف رقم للاتصال الهاتفي"
                                className="w-7 h-7 rounded-lg border bg-slate-50 hover:bg-slate-100 text-slate-400 border-slate-200 flex items-center justify-center transition-colors"
                              >
                                <PhoneCall className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                        </div>

                        {/* Unmixed Balances Inline (الرصيد) */}
                        <div className="flex flex-col items-end gap-0.5 shrink-0">
                          {badgesToDisplay.map((s) => {
                            const curLimit = resolveCurrencyCreditLimit(
                              c,
                              s.currency,
                              settings.baseCurrency || 'YER'
                            );
                            const isOverLimit = curLimit > 0 && s.closingBalance > curLimit + 0.0001;
                            return (
                              <div key={s.currency} className="flex items-center gap-1">
                                {isOverLimit && (
                                  <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9.5px] font-extrabold whitespace-nowrap"
                                    title={`تجاوز السقف (${formatMoney(curLimit, s.currency)})`}
                                  >
                                    <AlertTriangle className="w-2.5 h-2.5" />
                                    <span>تجاوز السقف</span>
                                  </span>
                                )}
                                <span
                                  dir="ltr"
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-mono-num tabular-nums text-[12.5px] font-bold whitespace-nowrap ${
                                    isOverLimit
                                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                                      : s.closingBalance > 0.0001
                                      ? 'bg-red-50 border-red-200 text-red-700'
                                      : s.closingBalance < -0.0001
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : 'bg-slate-50 border-slate-200 text-slate-500'
                                  }`}
                                >
                                  <span>{formatMoney(Math.abs(s.closingBalance), s.currency)}</span>
                                  <span className="text-[9.5px] font-sans font-semibold opacity-85">
                                    {s.closingBalance > 0.0001
                                      ? 'عليه'
                                      : s.closingBalance < -0.0001
                                      ? 'له'
                                      : 'مسدد'}
                                  </span>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Row 3: Schedule & Actions Toolbar */}
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pt-1">
                        {/* 3. Properties & Schedule Inline (الخصائص: واتساب + SMS تلقائي) */}
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleQuickFrequencyChange(c, 'daily')}
                            className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-md border transition-colors whitespace-nowrap ${
                              freq === 'daily'
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-emerald-50'
                            }`}
                            title={`إرسال تلقائي يومياً (${customerAutoSchedule.sendTime})`}
                          >
                            يومي
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickFrequencyChange(c, 'every_2_days')}
                            className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-md border transition-colors whitespace-nowrap ${
                              freq === 'every_2_days'
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-emerald-50'
                            }`}
                            title={`إرسال تلقائي كل يومين (${customerAutoSchedule.sendTime})`}
                          >
                            كل يومين
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickFrequencyChange(c, 'weekly')}
                            className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-md border transition-colors whitespace-nowrap ${
                              freq === 'weekly'
                                ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-sky-50'
                            }`}
                            title={`إرسال تلقائي أسبوعياً (${customerAutoSchedule.sendTime})`}
                          >
                            أسبوعي
                          </button>
                          {freq !== 'none' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickFrequencyChange(c, 'none')}
                              className="px-1.5 py-0.5 text-[9.5px] font-bold rounded-md bg-white text-red-600 border border-red-200 hover:bg-red-50"
                              title="إيقاف التذكير الدوري"
                            >
                              إيقاف
                            </button>
                          )}
                          <select
                            aria-label={`جدول التذكير للعميل ${c.name}`}
                            value={freq}
                            onChange={(e) =>
                              void handleQuickFrequencyChange(
                                c,
                                e.target.value as DebtReminderFrequency
                              )
                            }
                            className="px-1 py-0.5 text-[9.5px] bg-white border border-slate-300 rounded-md text-slate-700"
                          >
                            {Object.entries(DEBT_FREQUENCY_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>

                          <span className="text-slate-300">|</span>

                          <select
                            aria-label={`الرسائل النصية SMS التلقائية للعميل ${c.name}`}
                            value={smsFreq}
                            onChange={(e) =>
                              void handleQuickSmsFrequencyChange(
                                c,
                                e.target.value as DebtReminderFrequency
                              )
                            }
                            className={`px-1.5 py-0.5 text-[9.5px] font-bold border rounded-md transition-colors ${
                              smsFreq !== 'none'
                                ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                                : 'bg-sky-50/70 text-sky-900 border-sky-200'
                            }`}
                            title={`رسائل SMS التلقائية (${simSmsAutoSchedule.sendTime})`}
                          >
                            <option value="none" className="text-slate-800 bg-white">
                              SMS: متوقف
                            </option>
                            <option value="daily" className="text-slate-800 bg-white">
                              SMS: كل يوم
                            </option>
                            <option value="every_2_days" className="text-slate-800 bg-white">
                              SMS: كل يومين
                            </option>
                            <option value="weekly" className="text-slate-800 bg-white">
                              SMS: كل أسبوع
                            </option>
                          </select>
                        </div>

                        {/* 4. Actions & Additions Inline (الإضافات والإجراءات) */}
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenCustomerWhatsAppChat(c)}
                            className="px-2 py-1 text-[10px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                            title={`فتح محادثة واتساب مباشرة مع ${c.name}`}
                          >
                            <MessageCircle className="w-3 h-3 shrink-0" />
                            <span>واتساب</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const msg = buildCustomerUnmixedReminderMessage(c);
                              void handleDirectCustomerWhatsApp(c, msg);
                            }}
                            className="px-2 py-1 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                            title="إرسال تذكير بالرصيد عبر واتساب"
                          >
                            {sendingSingleBgId === c.id ? (
                              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                            ) : (
                              <Send className="w-2.5 h-2.5 shrink-0" />
                            )}
                            <span>{sendingSingleBgId === c.id ? 'يرسل...' : 'تذكير'}</span>
                          </button>

                          {hasAnyDebt && (
                            <button
                              type="button"
                              onClick={() => openCollectModal(c)}
                              className="px-2 py-1 text-[10px] font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                              title="تحصيل دفعة سند قبض"
                            >
                              <DollarSign className="w-3 h-3 shrink-0" />
                              <span>تحصيل</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openStatementModal(c)}
                            className="px-1.5 py-1 text-[10px] font-semibold bg-sky-50 text-sky-900 border border-sky-200 rounded-md hover:bg-sky-100 inline-flex items-center gap-1 whitespace-nowrap"
                            title="عرض كشف الحساب التفصيلي بفواتيره وأسناده"
                          >
                            <FileSpreadsheet className="w-3 h-3" />
                            <span>كشف</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyPdfPartyId === c.id}
                            onClick={() => void handleQuickPartyStatementAction(c, 'print')}
                            className="px-1.5 py-1 text-[10px] font-semibold bg-slate-800 text-white rounded-md hover:bg-slate-700 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                            title="طباعة كشف الحساب PDF (A4)"
                          >
                            <Printer className="w-3 h-3" />
                            <span>طباعة</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyPdfPartyId === c.id}
                            onClick={() => void handleQuickPartyStatementAction(c, 'download')}
                            className="px-1.5 py-1 text-[10px] font-semibold bg-rose-700 text-white rounded-md hover:bg-rose-800 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                            title="تحميل كشف الحساب كملف PDF"
                          >
                            <FileDown className="w-3 h-3" />
                            <span>PDF</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyPdfPartyId === c.id}
                            onClick={() => void handleQuickPartyStatementAction(c, 'whatsapp_pdf')}
                            className="px-1.5 py-1 text-[10px] font-bold bg-emerald-700 text-white rounded-md hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                            title="إرسال كشف الحساب PDF وتفصيل فواتيره وأسناده عبر واتساب"
                          >
                            {busyPdfPartyId === c.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <MessageCircle className="w-3 h-3" />
                            )}
                            <span>واتساب PDF</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditOpeningBalanceModal(c)}
                            className="px-1.5 py-1 text-[10px] font-semibold bg-white text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                            title="إضافة أو تعديل الرصيد الافتتاحي والبيانات"
                          >
                            <Wallet className="w-3 h-3" />
                            <span>افتتاحي</span>
                          </button>

                          {isPhoneDevice() && (
                            <button
                              type="button"
                              onClick={() => {
                                const msg = buildCustomerUnmixedReminderMessage(c);
                                const smsHref = buildCleanCustomerSmsUrl(c, msg);
                                void requestSendConfirmation({
                                  channel: 'sms',
                                  channelLabel: 'رسالة نصية SMS',
                                  title: `هل تريد إرسال رسالة SMS إلى ${c.name}؟`,
                                  recipientLabel: c.name,
                                  recipientPhone: c.phone || '',
                                  previewText: msg,
                                  isAutomatic: false,
                                }).then((approved) => {
                                  if (!approved) return;
                                  void handleMarkReminderDispatched(c);
                                  suppressBeforeUnloadTemporarily(3000);
                                  window.location.href = smsHref;
                                });
                              }}
                              className="px-1.5 py-1 text-[10px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md hover:bg-sky-800 inline-flex items-center gap-1 whitespace-nowrap"
                              title="إرسال رسالة نصية SMS"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>SMS</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              openAutoTextComposer([
                                { id: c.id, partyId: c.id, name: c.name, phone: c.phone || '' },
                              ])
                            }
                            className="px-1.5 py-1 text-[10px] font-bold bg-amber-400 text-slate-950 rounded-md hover:bg-amber-300 inline-flex items-center gap-1 whitespace-nowrap"
                            title="جدولة رسالة AutoText"
                          >
                            <Zap className="w-3 h-3" />
                            <span>AutoText</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setStaffAlertCustomer(c)}
                            className="p-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-md hover:bg-amber-100"
                            title="تنبيه المدير والموظفين"
                          >
                            <BellRing className="w-3 h-3" />
                          </button>

                          <button
                            type="button"
                            onClick={() => openScheduleModal(c)}
                            className="p-1 bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                            title="خصائص وإعدادات العميل والهاتف"
                          >
                            <Settings2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {virtualClassicParties.bottomSpacerPx > 0 && (
                  <div aria-hidden="true" style={{ height: `${Math.round(virtualClassicParties.bottomSpacerPx)}px` }} />
                )}
                {displayedParties.length > 80 && (
                  <div className="px-3 py-2 bg-slate-50 flex items-center justify-between text-[11px] text-slate-600">
                    <span>إجمالي العملاء: <strong className="tabular-nums text-slate-900">{displayedParties.length}</strong></span>
                    <span className="text-slate-500">تمرير افتراضي فوري نشط</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: AUTOTEXT.APK WORKSPACE (100% PERSISTENT DOM)                 */}
      {/* =================================================================== */}
      {visitedClassicTabs.has('autotext') && (
        <div
          className={activeTab === 'autotext' ? 'amh-tab-reveal' : 'hidden'}
          aria-hidden={activeTab !== 'autotext'}
        >
          {renderAutoTextWorkspaceNode()}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: DEFAULT TEMPLATE & MANAGER/STAFF ALERTS (100% PERSISTENT DOM) */}
      {/* =================================================================== */}
      {visitedClassicTabs.has('settings') && (
        <div
          className={
            activeTab === 'settings' ? 'grid grid-cols-1 lg:grid-cols-2 gap-4 amh-tab-reveal' : 'hidden'
          }
          aria-hidden={activeTab !== 'settings'}
        >
          {/* Default Customer Reminder Template */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-slate-900">
                قالب رسالة التذكير الافتراضي للعملاء
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDebtTemplate(DEBT_REMINDER_WITH_AMOUNT_TEMPLATE)}
                  className={`px-2.5 py-1 text-[11px] rounded-lg font-bold border ${
                    debtTemplate.trim() === DEBT_REMINDER_WITH_AMOUNT_TEMPLATE.trim()
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
                  }`}
                >
                  1. مع المبلغ المتبقي (الافتراضي)
                </button>
                <button
                  type="button"
                  onClick={() => setDebtTemplate(DEBT_REMINDER_NO_AMOUNT_TEMPLATE)}
                  className={`px-2.5 py-1 text-[11px] rounded-lg font-bold border ${
                    debtTemplate.trim() === DEBT_REMINDER_NO_AMOUNT_TEMPLATE.trim()
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                  }`}
                >
                  2. بدون ذكر المبلغ
                </button>
              </div>
            </div>

            <textarea
              rows={7}
              data-enter-newline="true"
              value={debtTemplate}
              onChange={(e) => setDebtTemplate(e.target.value)}
              className="w-full px-3 py-2.5 border border-slate-300 rounded-xl leading-relaxed"
            />

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={savingTemplate}
                onClick={() => void handleSaveDebtTemplate()}
                className="px-4 py-2 font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl disabled:opacity-50"
              >
                {savingTemplate ? 'جارٍ الحفظ...' : 'حفظ القالب الافتراضي'}
              </button>
              {templateSavedNotice && (
                <span className="text-emerald-700 font-bold">تم حفظ القالب بنجاح ✓</span>
              )}
            </div>
          </div>

          {/* Manager & Staff Phones + Batch Alert */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-slate-900">
                أرقام تنبيه المدير والموظفين
              </h2>
              <button
                type="button"
                onClick={() => void handleTriggerDeviceNotification()}
                className="px-3 py-1.5 text-[11px] font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 inline-flex items-center gap-1"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>إشعار فوري للهاتف</span>
              </button>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                رقم هاتف المدير ({countryPrefix})
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={managerPhone}
                  onChange={(e) => setManagerPhone(e.target.value)}
                  className="flex-1 px-3 py-2 font-mono-num border border-slate-300 rounded-xl"
                />
                <ContactPickerButton
                  countryCode={countryCode}
                  parties={parties}
                  onSelect={(picked) => {
                    if (picked[0]?.phone) setManagerPhone(picked[0].phone);
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                إضافة رقم موظف تحصيل
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={newStaffPhone}
                  onChange={(e) => setNewStaffPhone(e.target.value)}
                  placeholder={`${countryPrefix} 77 XXX XXXX`}
                  className="flex-1 px-3 py-2 font-mono-num border border-slate-300 rounded-xl"
                />
                <ContactPickerButton
                  compact
                  countryCode={countryCode}
                  parties={parties}
                  onSelect={(picked) => {
                    if (picked[0]?.phone) setNewStaffPhone(picked[0].phone);
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddStaffPhone}
                  className="px-3 py-2 font-bold bg-slate-900 text-white rounded-xl hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة</span>
                </button>
              </div>
            </div>

            {staffPhones.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {staffPhones.map((ph) => (
                  <span
                    key={ph}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono-num text-[11px]"
                    dir="ltr"
                  >
                    {ph}
                    <button
                      type="button"
                      onClick={() => setStaffPhones((prev) => prev.filter((x) => x !== ph))}
                      className="text-red-600 hover:text-red-800"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={savingPhones}
                onClick={() => void handleSaveReminderPhones()}
                className="px-4 py-2 font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-xl disabled:opacity-50"
              >
                {savingPhones ? 'جارٍ الحفظ...' : 'حفظ أرقام المدير والموظفين'}
              </button>
              {phonesSavedNotice && (
                <span className="text-emerald-700 font-bold">تم حفظ الأرقام ✓</span>
              )}
            </div>

            {/* Instant Send Report to Manager / Staff */}
            {allInternalRecipients.length > 0 && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="font-bold text-slate-800">
                  إرسال ملخص الذمم المستحقة ({batchDebtors.length} عميل) فوراً:
                </div>
                {allInternalRecipients.map((rec, idx) => (
                  <div
                    key={`${rec.phone}-${idx}`}
                    className="flex items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{rec.label}</div>
                      <div className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                        {rec.phone}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <a
                        href={buildWhatsAppUrl(
                          rec.phone,
                          rec.phone.replace(/\D/g, '').endsWith('777853253')
                            ? omarAllCustomersMsg
                            : batchStaffMsg,
                          countryCode
                        )}
                        onClick={(e) => {
                          e.preventDefault();
                          const isOmar = rec.phone.replace(/\D/g, '').endsWith('777853253');
                          if (isOmar) {
                            void sendOmarDailyReportNow({ mode: 'manual_whatsapp' });
                          } else {
                            void handleSendAuxiliaryWhatsApp(rec.phone, batchStaffMsg, rec.label);
                          }
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 text-white rounded-lg"
                      >
                        {rec.phone.replace(/\D/g, '').endsWith('777853253') ? 'واتساب PDF' : 'واتساب'}
                      </a>
                      {isPhoneDevice() && (
                        <button
                          type="button"
                          onClick={() => {
                            const smsMsg = rec.phone.replace(/\D/g, '').endsWith('777853253')
                              ? omarAllCustomersMsg
                              : batchStaffMsg;
                            const smsHref = buildSmsUrl(rec.phone, smsMsg, countryCode);
                            void requestSendConfirmation({
                              channel: 'sms',
                              channelLabel: 'رسالة نصية SMS',
                              title: `هل تريد إرسال رسالة SMS إلى ${rec.label}؟`,
                              recipientLabel: rec.label,
                              recipientPhone: rec.phone,
                              previewText: smsMsg,
                              isAutomatic: false,
                            }).then((approved) => {
                              if (!approved) return;
                              suppressBeforeUnloadTemporarily(3000);
                              window.location.href = smsHref;
                            });
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg"
                        >
                          SMS
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}

      {/* =================================================================== */}
      {/* MODAL: ADD CUSTOMER / EDIT OPENING BALANCE (UNMIXED 3 CURRENCIES!)  */}
      {/* =================================================================== */}
      {openingModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-3 overflow-y-auto amh-backdrop-fade">
          <form
            onSubmit={handleSaveOpeningBalanceModal}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-[97vw] sm:max-w-2xl lg:max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl amh-sheet-up"
          >
            <div className="px-5 py-3.5 border-b border-indigo-200 bg-indigo-50/70 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-indigo-700" />
                  <span>
                    {openingTargetParty
                      ? `تعديل الرصيد الافتتاحي — ${openingTargetParty.name}`
                      : 'إضافة عميل جديد برصيد افتتاحي'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  كل عملة (يمني / سعودي / دولار) تُسجل بشكل مستقل تماماً بدون خلط العملات
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpeningModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-indigo-100/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">اسم العميل *</label>
                  <input
                    type="text"
                    required
                    value={opName}
                    onChange={(e) => setOpName(e.target.value)}
                    placeholder="الاسم الكامل للعميل"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-800 mb-1">التصنيف</label>
                  <select
                    value={opCategory}
                    onChange={(e) => setOpCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl"
                  >
                    <option value="عميل تجزئة">عميل تجزئة</option>
                    <option value="عميل جملة">عميل جملة</option>
                    <option value="عميل صيانة">عميل صيانة</option>
                    <option value="عام">عام</option>
                  </select>
                </div>
              </div>

              {/* Phone input + Contact Picker Button */}
              <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block font-bold text-slate-900">
                    رقم هاتف العميل ({countryPrefix}) أو اختر من جهات اتصال الهاتف
                  </label>
                  <ContactPickerButton
                    countryCode={countryCode}
                    parties={parties}
                    label="اختيار جهة اتصال من الهاتف"
                    onSelect={(picked) => {
                      const first = picked[0];
                      if (first) {
                        if (first.phone) setOpPhone(first.phone);
                        if (first.name && !opName.trim()) setOpName(first.name);
                      }
                    }}
                  />
                </div>
                <input
                  type="text"
                  dir="ltr"
                  value={opPhone}
                  onChange={(e) => setOpPhone(e.target.value)}
                  placeholder={`${countryPrefix} 77 XXX XXXX`}
                  className="w-full px-3 py-2 font-mono-num bg-white border border-slate-300 rounded-xl text-left"
                />
              </div>

              {/* Isolated 3-Currency Opening Balances */}
              <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
                <div className="font-bold text-slate-900">
                  الرصيد الافتتاحي حسب كل عملة (معزولة بدون خلط):
                </div>

                {(
                  [
                    {
                      cur: 'YER' as CurrencyCode,
                      label: 'ريال يمني (ر.ي - YER)',
                      amt: opYerAmt,
                      setAmt: setOpYerAmt,
                      dir: opYerDir,
                      setDir: setOpYerDir,
                    },
                    {
                      cur: 'SAR' as CurrencyCode,
                      label: 'ريال سعودي (ر.س - SAR)',
                      amt: opSarAmt,
                      setAmt: setOpSarAmt,
                      dir: opSarDir,
                      setDir: setOpSarDir,
                    },
                    {
                      cur: 'USD' as CurrencyCode,
                      label: 'دولار أمريكي ($ - USD)',
                      amt: opUsdAmt,
                      setAmt: setOpUsdAmt,
                      dir: opUsdDir,
                      setDir: setOpUsdDir,
                    },
                  ]
                ).map((row) => (
                  <div
                    key={row.cur}
                    className="grid grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-xl p-2"
                  >
                    <div className="col-span-4 font-bold text-slate-800 text-[11px]">
                      {row.label}
                    </div>
                    <div className="col-span-4">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        dir="ltr"
                        value={row.amt}
                        onChange={(e) => row.setAmt(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="col-span-4 flex rounded-lg border border-slate-300 overflow-hidden text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => row.setDir('debit')}
                        className={`flex-1 py-1.5 ${
                          row.dir === 'debit'
                            ? 'bg-red-600 text-white'
                            : 'bg-white text-slate-600'
                        }`}
                      >
                        عليه (مدين)
                      </button>
                      <button
                        type="button"
                        onClick={() => row.setDir('credit')}
                        className={`flex-1 py-1.5 ${
                          row.dir === 'credit'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white text-slate-600'
                        }`}
                      >
                        له (دائن)
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {!openingTargetParty && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl p-3">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-emerald-950">
                    <input
                      type="checkbox"
                      checked={opEnableReminder}
                      onChange={(e) => setOpEnableReminder(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    <span>تفعيل تذكير دوري تلقائي لهذا العميل</span>
                  </label>
                  {opEnableReminder && (
                    <select
                      value={opReminderFreq}
                      onChange={(e) => setOpReminderFreq(e.target.value as DebtReminderFrequency)}
                      className="px-2.5 py-1 bg-white border border-emerald-300 rounded-lg text-[11px] font-bold"
                    >
                      <option value="daily">يومياً</option>
                      <option value="every_2_days">كل يومين</option>
                      <option value="weekly">أسبوعياً</option>
                      <option value="monthly">شهرياً</option>
                    </select>
                  )}
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={opNotes}
                  onChange={(e) => setOpNotes(e.target.value)}
                  placeholder="مثال: رصيد مرحّل من الدفتر السابق..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setOpeningModalOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-xl"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingOpening}
                className="px-5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-xl disabled:opacity-50"
              >
                {savingOpening
                  ? 'جارٍ الحفظ...'
                  : openingTargetParty
                  ? 'حفظ الرصيد الافتتاحي'
                  : 'إضافة العميل وحفظ الرصيد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* PER-CUSTOMER SCHEDULE CONFIGURATION MODAL                           */}
      {/* =================================================================== */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-2 sm:p-3 overflow-y-auto">
          <form
            onSubmit={handleSaveCustomerSchedule}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-[97vw] sm:max-w-2xl lg:max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  تخصيص خيار تحصيل الدين: {editingCustomer.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  الأرصدة:{' '}
                  {getPartyCurrencySummaries(editingCustomer)
                    .map((s) => formatMoney(s.closingBalance, s.currency))
                    .join(' | ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              <label className="flex items-center gap-2.5 cursor-pointer p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <input
                  type="checkbox"
                  checked={editEnabled}
                  onChange={(e) => setEditEnabled(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="font-bold text-slate-800">
                  تفعيل التذكير التلقائي لهذا العميل
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    تكرار التذكير التلقائي
                  </label>
                  <select
                    disabled={!editEnabled}
                    value={editFreq}
                    onChange={(e) => {
                      const next = e.target.value as DebtReminderFrequency;
                      setEditFreq(next);
                      setEditNextDate(computeNextReminderDate(today, next) || today);
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:opacity-50"
                  >
                    <option value="daily">كل يوم (يومي)</option>
                    <option value="every_2_days">كل يومين</option>
                    <option value="weekly">كل أسبوع</option>
                    <option value="monthly">كل شهر (شهري)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    قناة الإرسال للعميل
                  </label>
                  <select
                    disabled={!editEnabled}
                    value={editChannel}
                    onChange={(e) => setEditChannel(e.target.value as DebtReminderChannel)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:opacity-50"
                  >
                    {Object.entries(DEBT_CHANNEL_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    تاريخ التذكير القادم
                  </label>
                  <input
                    type="date"
                    disabled={!editEnabled}
                    value={editNextDate}
                    onChange={(e) => setEditNextDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-xl disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    رقم هاتف العميل ({countryPrefix})
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder={`${countryPrefix} 77 XXX XXXX`}
                      className="flex-1 min-w-0 px-2.5 py-2 font-mono-num border border-slate-300 rounded-xl"
                    />
                    <ContactPickerButton
                      compact
                      countryCode={countryCode}
                      parties={parties}
                      label="جهات"
                      onSelect={(picked) => {
                        if (picked[0]?.phone) setEditPhone(picked[0].phone);
                      }}
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editNotifyStaff}
                  onChange={(e) => setEditNotifyStaff(e.target.checked)}
                  className="w-4 h-4 accent-sky-700"
                />
                <span className="text-slate-700">
                  تفعيل التذكير في هاتف المدير والموظفين عند استحقاق هذا العميل
                </span>
              </label>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="text-[11px] font-bold text-slate-800">
                  سقف الحساب / الائتمان لكل عملة (0 = بدون حد):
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
                          value={editCreditLimits[cur]}
                          onChange={(e) =>
                            setEditCreditLimits((prev) => ({ ...prev, [cur]: e.target.value }))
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

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  ملاحظة مخصصة تُرفق في رسالة التذكير (اختياري)
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="مثال: وعد بالسداد يوم الخميس..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-xl space-y-1">
                <div className="text-[11px] font-bold text-emerald-900">
                  معاينة الرسالة (بكل العملات بدون خلط):
                </div>
                <div className="whitespace-pre-line text-[11px] text-slate-800 leading-relaxed">
                  {buildCustomerUnmixedReminderMessage(
                    {
                      ...editingCustomer,
                      nextReminderDate: editNextDate,
                      debtReminderNote: editNote.trim(),
                    },
                    debtTemplate
                  )}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-xl"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingSchedule}
                className="px-4 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-xl disabled:opacity-50"
              >
                {savingSchedule ? 'جارٍ الحفظ...' : 'حفظ خيارات العميل'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* SINGLE-CUSTOMER MANAGER / STAFF ALERT MODAL                         */}
      {/* =================================================================== */}
      {staffAlertCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-2 sm:p-3 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-[96vw] sm:max-w-xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-amber-600" />
                <span>تذكير المدير والموظفين بالعميل</span>
              </h3>
              <button
                type="button"
                onClick={() => setStaffAlertCustomer(null)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs flex-1 overflow-y-auto">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl whitespace-pre-line text-slate-700 leading-relaxed">
                {buildStaffDebtAlertMessage([staffAlertCustomer], settings, staffAlertCustomer, {
                  getPartySummaries: getPartyCurrencySummaries,
                  invoices,
                  vouchers,
                  parties,
                })}
              </div>

              <div className="space-y-2">
                {allInternalRecipients.map((rec, idx) => {
                  const msg = buildStaffDebtAlertMessage(
                    [staffAlertCustomer],
                    settings,
                    staffAlertCustomer,
                    {
                      getPartySummaries: getPartyCurrencySummaries,
                      invoices,
                      vouchers,
                      parties,
                    }
                  );
                  return (
                    <div
                      key={`${rec.phone}-${idx}`}
                      className="flex items-center justify-between gap-2 p-2.5 border border-slate-200 rounded-xl"
                    >
                      <div>
                        <div className="font-bold text-slate-900">{rec.label}</div>
                        <div className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                          {rec.phone}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={buildWhatsAppUrl(rec.phone, msg, countryCode)}
                          onClick={(e) => {
                            e.preventDefault();
                            void handleSendAuxiliaryWhatsApp(rec.phone, msg, rec.label);
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 text-white rounded-lg"
                        >
                          واتساب
                        </a>
                        {isPhoneDevice() && (
                          <button
                            type="button"
                            onClick={() => {
                              const smsHref = buildSmsUrl(rec.phone, msg, countryCode);
                              void requestSendConfirmation({
                                channel: 'sms',
                                channelLabel: 'رسالة نصية SMS',
                                title: `هل تريد إرسال رسالة SMS إلى ${rec.label}؟`,
                                recipientLabel: rec.label,
                                recipientPhone: rec.phone,
                                previewText: msg,
                                isAutomatic: false,
                              }).then((approved) => {
                                if (!approved) return;
                                suppressBeforeUnloadTemporarily(3000);
                                window.location.href = smsHref;
                              });
                            }}
                            className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg"
                          >
                            SMS
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* QUICK PAYMENT COLLECTION MODAL (UNMIXED MULTI-CURRENCY)             */}
      {/* =================================================================== */}
      {collectCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-2 sm:p-3 overflow-y-auto">
          <form
            onSubmit={handleSubmitCollection}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-[97vw] sm:max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  تحصيل دفعة دين — {collectCustomer.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  اختر عملة التحصيل لتسديد ذمة تلك العملة مباشرة بدون خلط العملات
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectCustomer(null)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs flex-1 overflow-y-auto">
              <div className="space-y-1.5">
                <label className="block font-semibold text-slate-700">
                  أرصدة العميل حسب كل عملة (اضغط لاختيار عملة التحصيل):
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => {
                    const summary = getPartyCurrencySummaries(collectCustomer).find(
                      (s) => s.currency === cur
                    );
                    const bal = summary?.closingBalance || 0;
                    const active = collectCurrency === cur;
                    return (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => handleSelectCollectCurrency(cur)}
                        className={`p-2 rounded-xl border text-right transition-all ${
                          active
                            ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50 shadow-xs'
                            : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="text-[10px] font-bold opacity-85">
                          {CURRENCY_NAMES[cur]}
                        </div>
                        <div
                          className={`font-mono-num text-xs font-bold mt-0.5 ${
                            active
                              ? 'text-white'
                              : bal > 0
                              ? 'text-red-700'
                              : 'text-slate-500'
                          }`}
                          dir="ltr"
                        >
                          {formatMoney(bal, cur)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  المبلغ المحصّل بعملة حساب العميل ({CURRENCY_NAMES[collectCurrency]}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  required
                  value={collectAmount}
                  onChange={(e) => {
                    setCollectAmount(Number(e.target.value));
                    setCollectCashboxAmountManual(false);
                  }}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">الصندوق / البنك</label>
                  <select
                    value={collectCashbox}
                    onChange={(e) => {
                      const nextCb = e.target.value as CashboxType;
                      setCollectCashbox(nextCb);
                      if (nextCb === 'main') {
                        setCollectCashboxCurrency('YER');
                        setCollectCashboxAmountManual(false);
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  >
                    {Object.entries(CASHBOX_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {collectCashbox === 'main'
                      ? 'عملة الصندوق (يمني فقط)'
                      : 'عملة المحفظة / البنك'}
                  </label>
                  {collectCashbox === 'main' ? (
                    <div className="w-full px-3 py-2 border border-sky-300 bg-sky-50 text-sky-900 font-bold rounded-xl text-center">
                      ريال يمني فقط (ر.ي)
                    </div>
                  ) : (
                    <select
                      value={collectCashboxCurrency}
                      onChange={(e) => {
                        setCollectCashboxCurrency(e.target.value as CurrencyCode);
                        setCollectCashboxAmountManual(false);
                      }}
                      className="w-full px-3 py-2 border border-sky-300 bg-sky-50/70 text-sky-900 font-bold rounded-xl"
                    >
                      {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => (
                        <option key={cur} value={cur}>
                          {CURRENCY_NAMES[cur]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">التاريخ</label>
                  <input
                    type="date"
                    value={collectDate}
                    onChange={(e) => {
                      setCollectDate(e.target.value);
                      setCollectCashboxAmountManual(false);
                    }}
                    className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              {(collectCashbox === 'main' ? 'YER' : collectCashboxCurrency) !== collectCurrency && (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-sky-900">
                    <span>
                      التحويل التلقائي إلى {CASHBOX_LABELS[collectCashbox]} (
                      {CURRENCY_NAMES[collectCashbox === 'main' ? 'YER' : collectCashboxCurrency]}):
                    </span>
                    <span className="font-mono-num text-emerald-700" dir="ltr">
                      {formatMoney(collectAmount || 0, collectCurrency)} ⇄{' '}
                      {formatMoney(
                        effectiveCollectCashboxAmount,
                        collectCashbox === 'main' ? 'YER' : collectCashboxCurrency
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min={0.01}
                      value={effectiveCollectCashboxAmount || ''}
                      onChange={(e) => {
                        setCollectCashboxAmountOverride(Number(e.target.value) || 0);
                        setCollectCashboxAmountManual(true);
                      }}
                      className="flex-1 px-3 py-1.5 font-mono-num font-bold bg-white border border-sky-300 rounded-lg text-sky-950"
                      dir="ltr"
                    />
                    {collectCashboxAmountManual && (
                      <button
                        type="button"
                        onClick={() => setCollectCashboxAmountManual(false)}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-white border border-sky-300 text-sky-800 rounded-lg hover:bg-sky-100"
                      >
                        تلقائي
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">البيان / ملاحظات</label>
                <input
                  type="text"
                  value={collectNote}
                  onChange={(e) => setCollectNote(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={collectAutoWa}
                  onChange={(e) => setCollectAutoWa(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="text-slate-700">فتح سند القبض لإرساله عبر واتساب تلقائياً</span>
              </label>

              {/* Recent Collection Vouchers for this customer — allows editing cashbox/amount */}
              {onUpdateVoucher && collectCustomer && (() => {
                const customerReceipts = vouchers
                  .filter(
                    (v) =>
                      v.voucherType === 'receipt' &&
                      v.sourceModule === 'manual' &&
                      v.status !== 'reversed' &&
                      String(v.partyName || '').trim() === String(collectCustomer?.name || '').trim()
                  )
                  .slice(0, 4);
                if (customerReceipts.length === 0) return null;
                return (
                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700">
                        آخر سندات التحصيل لهذا العميل (اضغط تعديل لتغيير الصندوق أو المبلغ):
                      </span>
                      {editingCollectionVoucher && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCollectionVoucher(null);
                            openCollectModal(collectCustomer, collectCurrency);
                          }}
                          className="text-[10px] font-bold text-sky-700 hover:underline"
                        >
                          تحصيل جديد
                        </button>
                      )}
                    </div>
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {customerReceipts.map((rv) => (
                        <div
                          key={rv.id}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] ${
                            editingCollectionVoucher?.id === rv.id
                              ? 'bg-amber-50 border-amber-400'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-mono-num font-bold text-sky-700">{rv.voucherNo}</span>
                            <span className="text-slate-400 mx-1">·</span>
                            <span className="font-semibold text-slate-800">
                              {CASHBOX_LABELS[rv.cashbox] || 'الصندوق'}
                            </span>
                            <span className="text-slate-400 mx-1">·</span>
                            <span className="font-mono-num text-slate-500">{rv.date}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono-num font-bold text-emerald-700" dir="ltr">
                              {formatMoney(rv.totalAmount, rv.currency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const rvCashCode = getCashboxAccountCode(rv.cashbox || 'main');
                                const rvCashLine = (rv.lines || []).find(
                                  (l) => l.accountCode === rvCashCode && (Number(l.debit) || 0) > 0
                                );
                                const rvCashCur = rvCashLine?.currency || DEFAULT_CASHBOX_CURRENCY;
                                setEditingCollectionVoucher(rv);
                                setCollectCurrency(rv.currency);
                                setCollectAmount(Number(rv.totalAmount) || 0);
                                setCollectCashbox(rv.cashbox || 'main');
                                setCollectCashboxCurrency(rvCashCur);
                                if (
                                  rvCashLine &&
                                  typeof rvCashLine.nativeAmount === 'number' &&
                                  rvCashLine.nativeAmount > 0 &&
                                  rvCashCur !== rv.currency
                                ) {
                                  setCollectCashboxAmountOverride(rvCashLine.nativeAmount);
                                  setCollectCashboxAmountManual(true);
                                } else {
                                  setCollectCashboxAmountManual(false);
                                }
                                setCollectDate(rv.date || today);
                                setCollectNote(rv.description || '');
                                setCollectAutoWa(false);
                              }}
                              className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 rounded hover:bg-amber-200 inline-flex items-center gap-0.5"
                            >
                              <Pencil className="w-2.5 h-2.5" />
                              <span>تعديل</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleOpenCustomerWhatsAppChat(collectCustomer)}
                className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>فتح محادثة واتساب</span>
              </button>
              <div className="flex items-center gap-2 mr-auto">
                <button
                  type="button"
                  onClick={() => {
                    setEditingCollectionVoucher(null);
                    setCollectCustomer(null);
                  }}
                  className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-xl"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={collecting}
                  className="px-4 py-2 text-xs font-bold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 disabled:opacity-50"
                >
                  {collecting
                    ? 'جارٍ الترحيل...'
                    : editingCollectionVoucher
                    ? `حفظ تعديل السند ${editingCollectionVoucher.voucherNo}`
                    : `ترحيل سند القبض (${collectCurrency})`}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* CUSTOMER ACCOUNT STATEMENT & PDF / PRINT / WHATSAPP MODAL           */}
      {/* =================================================================== */}
      {statementCustomer && activeStatementPayload && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-1 sm:p-2.5">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-[98vw] 2xl:max-w-[1520px] max-h-[95dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-sky-700 shrink-0" />
                  <span className="truncate">
                    كشف حساب العميل بكل العملات (بدون خلط) — {statementCustomer.name}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  يعرض ويطبع كل عملة (ريال يمني / ريال سعودي / دولار) برصيدها المستقل بدون خلط
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStatementCustomer(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
                aria-label="إغلاق كشف الحساب"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">اختيار العميل</label>
                <select
                  value={statementCustomer.id}
                  onChange={(e) => {
                    const next = parties.find((c) => c.id === e.target.value);
                    if (next) {
                      setStatementCustomer(next);
                      setStmtNotice(null);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
                >
                  {parties.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (
                      {getPartyCurrencySummaries(c)
                        .map((s) => formatMoney(s.closingBalance, s.currency))
                        .join(' | ')}
                      )
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  فلتر العملة في الكشف
                </label>
                <select
                  value={stmtCurrencyFilter}
                  onChange={(e) =>
                    setStmtCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)
                  }
                  className="w-full px-2.5 py-1.5 bg-sky-50 border border-sky-300 text-sky-950 font-semibold rounded-lg"
                >
                  <option value="ALL">كل العملات (بدون خلط)</option>
                  <option value="YER">ريال يمني (ر.ي - YER)</option>
                  <option value="SAR">ريال سعودي (ر.س - SAR)</option>
                  <option value="USD">دولار أمريكي ($ - USD)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">من تاريخ</label>
                <input
                  type="date"
                  value={stmtFromDate}
                  onChange={(e) => setStmtFromDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">إلى تاريخ</label>
                <input
                  type="date"
                  value={stmtToDate}
                  onChange={(e) => setStmtToDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2 flex items-center h-[34px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                  <input
                    type="checkbox"
                    checked={stmtIncludeDetails}
                    onChange={(e) => setStmtIncludeDetails(e.target.checked)}
                    className="rounded border-slate-300 accent-sky-700"
                  />
                  <span>تفصيل الفواتير والأسناد</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200">
              <div className="overflow-x-auto border border-slate-300 rounded-lg bg-white">
                <table className="w-full text-xs">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="text-right py-2 px-3 font-semibold">العملة</th>
                      <th className="text-left py-2 px-3 font-semibold">رصيد أول المدة</th>
                      <th className="text-left py-2 px-3 font-semibold">إجمالي المدين (عليه)</th>
                      <th className="text-left py-2 px-3 font-semibold">إجمالي الدائن (سداد)</th>
                      <th className="text-left py-2 px-3 font-semibold">الرصيد الختامي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(activeStatementPayload.currencySummaries || []).map((s) => (
                      <tr key={s.currency} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-bold text-slate-900">
                          {CURRENCY_NAMES[s.currency]} ({s.currency})
                        </td>
                        <td className="py-2 px-3 text-left font-mono-num text-slate-700" dir="ltr">
                          {formatMoney(s.openingBalance, s.currency)}
                        </td>
                        <td className="py-2 px-3 text-left font-mono-num font-semibold text-sky-700" dir="ltr">
                          {formatMoney(s.totalDebit, s.currency)}
                        </td>
                        <td className="py-2 px-3 text-left font-mono-num font-semibold text-emerald-700" dir="ltr">
                          {formatMoney(s.totalCredit, s.currency)}
                        </td>
                        <td
                          className={`py-2 px-3 text-left font-mono-num font-bold ${
                            s.closingBalance > 0.0001
                              ? 'text-red-700'
                              : s.closingBalance < -0.0001
                              ? 'text-emerald-700'
                              : 'text-slate-700'
                          }`}
                          dir="ltr"
                        >
                          {formatMoney(s.closingBalance, s.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {stmtNotice && (
              <div className="mx-5 mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{stmtNotice.text}</span>
                {stmtNotice.whatsappUrl && (
                  <a
                    href={stmtNotice.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 text-[11px] font-bold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 inline-flex items-center gap-1"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>فتح واتساب الآن</span>
                  </a>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5">
              {activeStatementPayload.rows.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  لا توجد حركات فواتير أو سندات في الفترة المحددة — يمكنك طباعة أو إرسال ملخص الأرصدة بكل العملات كملف PDF مباشرة.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-right py-2.5 px-3 font-semibold">التاريخ</th>
                        <th className="text-right py-2.5 px-3 font-semibold">المستند</th>
                        <th className="text-right py-2.5 px-3 font-semibold">النوع</th>
                        <th className="text-center py-2.5 px-2.5 font-semibold">العملة</th>
                        <th className="text-right py-2.5 px-3 font-semibold">البيان</th>
                        <th className="text-left py-2.5 px-3 font-semibold">مدين</th>
                        <th className="text-left py-2.5 px-3 font-semibold">دائن</th>
                        <th className="text-left py-2.5 px-3 font-semibold">الرصيد</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeStatementPayload.rows.map((row, idx) => {
                        const rowCur = row.currency || settings.baseCurrency;
                        return (
                          <tr key={`${row.docNo}-${idx}`} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-mono-num text-slate-500 whitespace-nowrap" dir="ltr">
                              {row.date || '—'}
                            </td>
                            <td className="py-2 px-3 font-mono-num font-semibold text-slate-800 whitespace-nowrap" dir="ltr">
                              {row.docNo}
                            </td>
                            <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{row.docTypeLabel}</td>
                            <td className="py-2 px-2.5 text-center whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono-num font-bold text-[11px] text-slate-800">
                                {rowCur}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-700">
                              <div>{row.description}</div>
                              {row.subItems && row.subItems.length > 0 && (
                                <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                                  {row.subItems.map((si, sIdx) => (
                                    <div key={sIdx}>• {si.detail}</div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-left font-mono-num text-sky-700 font-semibold whitespace-nowrap" dir="ltr">
                              {row.debit > 0 ? formatMoney(row.debit, rowCur) : '—'}
                            </td>
                            <td className="py-2 px-3 text-left font-mono-num text-emerald-700 font-semibold whitespace-nowrap" dir="ltr">
                              {row.credit > 0 ? formatMoney(row.credit, rowCur) : '—'}
                            </td>
                            <td className="py-2 px-3 text-left font-mono-num font-bold text-slate-900 whitespace-nowrap" dir="ltr">
                              {formatMoney(row.runningBalance, rowCur)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={stmtBusy !== null}
                  onClick={() => void handlePrintStatementPdf()}
                  className="px-4 py-2 text-xs font-bold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة كشف PDF (A4)</span>
                </button>
                <button
                  type="button"
                  disabled={stmtBusy !== null}
                  onClick={() => void handleSendStatementPdfWhatsApp()}
                  className="px-4 py-2 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {stmtBusy === 'whatsapp' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <MessageCircle className="w-3.5 h-3.5" />
                  )}
                  <span>إرسال واتساب PDF تفصيلي</span>
                </button>
                <button
                  type="button"
                  disabled={stmtBusy !== null}
                  onClick={() => void handleDownloadStatementPdf()}
                  className="px-3.5 py-2 text-xs font-semibold bg-rose-700 text-white rounded-lg hover:bg-rose-800 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {stmtBusy === 'download' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5" />
                  )}
                  <span>تحميل PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenCustomerWhatsAppChat(statementCustomer)}
                  className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>فتح محادثة واتساب</span>
                </button>
                <a
                  href={buildWhatsAppUrl(
                    statementCustomer.phone || '',
                    buildDetailedStatementWhatsAppMessage(activeStatementPayload, settings),
                    countryCode
                  )}
                  onClick={(e) => {
                    e.preventDefault();
                    void handleSendAuxiliaryWhatsApp(
                      statementCustomer.phone || '',
                      buildDetailedStatementWhatsAppMessage(activeStatementPayload, settings),
                      statementCustomer.name
                    );
                  }}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-emerald-300 text-emerald-800 rounded-lg hover:bg-emerald-50 inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>نص تفصيلي بالفواتير والأسناد</span>
                </a>
              </div>
              <button
                type="button"
                onClick={() => setStatementCustomer(null)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Instant Custom Send / Hands-Free Scheduled Send Modal */}
      <InstantCustomSendModal
        open={instantSendModalOpen}
        parties={parties}
        invoices={invoices}
        vouchers={vouchers}
        initialSelectedIds={Array.from(selectedIds)}
        defaultTemplate={debtTemplate}
        customTemplates={customTemplates}
        settings={settings}
        getPartyCurrencySummaries={getPartyCurrencySummaries}
        hasDebtInAnyCurrency={hasDebtInAnyCurrency}
        isDueOrOverdue={isDueOrOverdue}
        onClose={() => setInstantSendModalOpen(false)}
        onLaunchInstant={({ recipients, channel, simSlot, messageTemplate, delaySec, title }) => {
          const instantTask: AutoTextTask = {
            id: `instant_custom_${Date.now()}`,
            title,
            channel,
            simSlot,
            messageTemplate,
            recipients,
            scheduledAt: formatLocalDateTimeInput(new Date()),
            repeatMode: 'once',
            repeatWeekDays: [],
            repeatMonthDays: [],
            repeatEveryDays: 1,
            delaySec: Math.max(2, delaySec || 5),
            askBeforeSending: false,
            useAccessibilityAutoSend: true,
            wakeAndUnlockScreen: true,
            useLiveBalance: true,
            enabled: false,
            status: 'completed',
            createdAt: new Date().toISOString(),
            sentCount: 0,
            failedCount: 0,
          };
          setActiveTab('autotext');
          startRunnerForTask(instantTask, 'auto_no_approval');
        }}
        onSaveScheduledTask={(taskInput) => {
          handleSaveAutoTextTask(taskInput, { runImmediately: false });
          setActiveTab('autotext');
        }}
        onSaveCustomTemplate={(tpl) => {
          setCustomTemplates((prev) => [
            { ...tpl, id: `custom_${Date.now()}`, builtIn: false },
            ...prev,
          ]);
        }}
      />

      {/* Smart AI PDF Accounts & Opening Balances Import Modal */}
      <SmartPdfAccountsImportModal
        open={smartPdfModalOpen}
        parties={parties}
        settings={settings}
        onClose={() => setSmartPdfModalOpen(false)}
        onCreateParty={onCreateParty}
        onUpdateParty={onUpdateParty}
        onImportDone={({ created, updated }) => {
          setNotifFeedback(
            `اكتمل الاستيراد الذكي من PDF بنجاح ✓ (تم إضافة ${created} حساب جديد وتحديث الرصيد الافتتاحي لـ ${updated} حساب)`
          );
        }}
      />
      {uiMode === 'classic' && isPhoneDevice() && (
        <SequentialQueueBar
          selectedCount={selectedIds.size}
          onClearSelection={() => setSelectedIds(new Set())}
          onStartQueue={handleStartClassicSequentialQueue}
          activeQueue={classicSeqQueue.queue}
          onAdvanceNext={classicSeqQueue.advanceNext}
          onReopenCurrent={classicSeqQueue.reopenCurrent}
          onStopQueue={classicSeqQueue.stopQueue}
          notice={classicSeqQueue.notice}
          onDismissNotice={classicSeqQueue.dismissNotice}
          bottomOffsetClass="bottom-[68px]"
        />
      )}
    </div>
  );
}
