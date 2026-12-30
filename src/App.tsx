import {
  lazy,
  memo,
  type ReactNode,
  startTransition,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  ArrowRight,
  BarChart3,
  BellRing,
  BookOpen,
  Bot,
  CalendarClock,
  CloudUpload,
  Download,
  FileText,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Printer,
  RefreshCw,
  ScanBarcode,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  UserCheck,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  canRunInvoicesVouchersAutoSendOnThisDevice,
  isCollectionsLaunchRequested,
  isPhoneReadOnlyMode,
  notifyPhoneReadOnlyBlocked,
  PHONE_READ_ONLY_EVENT,
  PHONE_READ_ONLY_MESSAGE,
} from './lib/appMode';
import { dispatchSystemBarNotification } from './lib/systemNotifications';
import {
  buildInvoiceWhatsAppMessage,
  buildRepairWhatsAppMessage,
  buildVoucherWhatsAppMessage,
  cleanPhoneForSave,
  splitMultiPartyVoucherForWhatsApp,
} from './lib/whatsapp';
import {
  type BackgroundWaStatus,
  connectBackgroundWa,
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  requestExpandBackgroundWaPanel,
  sendBackgroundWaImage,
  sendBackgroundWaMessage,
  subscribeBackgroundWaStatus,
} from './lib/whatsappBackgroundClient';
import { PreSendConfirmModal } from './components/PreSendConfirmModal';
import { requestSendConfirmation } from './lib/preSendConfirmBus';
import { generateInvoiceImageBlob } from './lib/documentImage';
import { normalizeProductSearchText } from './lib/productSearch';
import {
  AmhThemeMode,
  applyThemeMode,
  getSavedThemeMode,
} from './lib/themeMode';
import {
  auth,
  consumeGoogleRedirectResult,
  isCppWebView2Host,
  isDesktopLocalExe,
  isNativeMobileWebView,
  isSetupDesktopExeRuntime,
  signInWithGoogleAndExtractTokens,
  signInWithGoogleTokens,
  signOutUser,
} from './lib/firebase';
import { isPreviewAuthGateOrigin } from './lib/customCloudOrigin';
import {
  focusDesktopExeWindow,
  launchExternalChromeAuth,
  launchExternalDesktopBrowserAuth,
  pollMobileAuthBridgeSession,
  resolveDesktopAuthBridgeCandidates,
  startDesktopAuthBridgeSession,
  startMobileAuthBridgeSession,
} from './lib/mobileAuthBridge';
import {
  CachedUserSession,
  clearCachedUserSession,
  getCachedUserSession,
  saveCachedUserSession,
  toSessionUser,
} from './lib/offlineAuth';
import { loadUiSessionState, saveUiSessionState } from './lib/appStability';
import {
  clearMobileBackGuardSuspension,
  ensureMobileBackGuard,
  getActiveMobileBackHandlerCount,
  subscribeMobileBackHandlers,
  suspendMobileBackGuardBriefly,
  triggerTopMobileBackHandler,
  useMobileBackHandler,
} from './lib/mobileBackRegistry';
import { installGlobalEnterNavigation } from './lib/enterKeyNavigation';
import { useAmhData } from './hooks/useAmhData';
import { useDailyBackup } from './hooks/useDailyBackup';
import { useDailyReportScheduler } from './hooks/useDailyReportScheduler';
import { useGlobalAutoTextScheduler } from './hooks/useGlobalAutoTextScheduler';
import { useSmartGroupBotSync } from './hooks/useSmartGroupBotSync';
import {
  playBarcodeBeep,
  useHardwareBarcodeScanner,
} from './hooks/useHardwareBarcodeScanner';
import { AuthGate } from './components/AuthGate';
import { GlobalAutoTextFloatingBar } from './components/GlobalAutoTextFloatingBar';
import { NotificationBarWidget } from './components/NotificationBarWidget';
import { DesktopAuthBridge, isAuthBridgeMode } from './components/DesktopAuthBridge';
import { HardwareBarcodeModal } from './components/HardwareBarcodeModal';
import { StaffLoginGate } from './components/StaffLoginGate';
import { SyncStatusWidget } from './components/SyncStatusWidget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { InvoicePreviewModal } from './components/InvoicePreviewModal';
import {
  printInvoiceThermalBixolon,
  sendSilentTestPrintToBridge,
} from './lib/bixolonThermalPrinter';
import { formatInvoiceRemainingAccountBalanceLabel } from './lib/multiCurrencyStatement';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchTarget,
} from './components/WhatsAppDispatchModal';
import { AutoDebtReminderModal } from './components/AutoDebtReminderModal';
import { EditConflictModal } from './components/EditConflictModal';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { QuickCashboxCloseModal } from './components/QuickCashboxCloseModal';
import { DesktopStatusBar } from './components/DesktopStatusBar';
import {
  DesktopWindowControls,
  startDesktopWindowDrag,
  toggleDesktopWindowMaximize,
} from './components/DesktopWindowControls';
import { AmhToastStack } from './components/AmhToastStack';
import { hasUnsavedDrafts, subscribeUnsavedDrafts } from './lib/unsavedDraftGuard';
import { SelfAuditModal } from './components/SelfAuditModal';
import { TrashBinModal } from './components/TrashBinModal';
import { SideScrollProgressBar } from './components/SideScrollProgressBar';
import { runSelfReconciliationAudit } from './lib/selfReconciliationAuditor';
import {
  isBeforeUnloadSuppressed,
  isExternalCommunicationHref,
  suppressBeforeUnloadTemporarily,
} from './lib/navigationSafety';
const DashboardView = lazy(() =>
  import('./components/modules/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const InvoicesView = lazy(() =>
  import('./components/modules/InvoicesView').then((m) => ({ default: m.InvoicesView }))
);
const InventoryView = lazy(() =>
  import('./components/modules/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const ImeiView = lazy(() =>
  import('./components/modules/ImeiView').then((m) => ({ default: m.ImeiView }))
);
const MaintenanceView = lazy(() =>
  import('./components/modules/MaintenanceView').then((m) => ({ default: m.MaintenanceView }))
);
const InstallmentsView = lazy(() =>
  import('./components/modules/InstallmentsView').then((m) => ({ default: m.InstallmentsView }))
);
const DebtCollectionsView = lazy(() =>
  import('./components/modules/DebtCollectionsView').then((m) => ({ default: m.DebtCollectionsView }))
);
const PartiesView = lazy(() =>
  import('./components/modules/PartiesView').then((m) => ({ default: m.PartiesView }))
);
const AccountingView = lazy(() =>
  import('./components/modules/AccountingView').then((m) => ({ default: m.AccountingView }))
);
const AccountStatementTabView = lazy(() =>
  import('./components/modules/AccountStatementTabView').then((m) => ({
    default: m.AccountStatementTabView,
  }))
);
const ReportsView = lazy(() =>
  import('./components/modules/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const AppDownloadsView = lazy(() =>
  import('./components/modules/AppDownloadsView').then((m) => ({ default: m.AppDownloadsView }))
);
const StaffManagementView = lazy(() =>
  import('./components/modules/StaffManagementView').then((m) => ({ default: m.StaffManagementView }))
);
const SettingsView = lazy(() =>
  import('./components/modules/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SmartAccountantView = lazy(() =>
  import('./components/modules/SmartAccountantView').then((m) => ({ default: m.SmartAccountantView }))
);
const WhatsAppGroupBotModal = lazy(() =>
  import('./components/WhatsAppGroupBotModal').then((m) => ({ default: m.WhatsAppGroupBotModal }))
);

const KeepAliveTab = memo(
  function KeepAliveTab({ children }: { active: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (_prev, next) => !next.active
);
import {
  getEffectiveAllowedNavs,
  getEffectiveStaffPermissions,
  hasStaffPassword,
  loadActiveStaffSessionId,
  normalizeStaffAccounts,
  saveActiveStaffSessionId,
} from './lib/staffAuth';
import {
  addDaysISO,
  computeNextReminderDate,
  Invoice,
  loadPinnedTransactionDateState,
  NavSection,
  PinnedTransactionDateState,
  Product,
  realTodayISO,
  RepairCard,
  resolveLatestAppVersion,
  savePinnedTransactionDateState,
  StaffAccount,
  StaffRole,
  subscribePinnedTransactionDate,
  todayISO,
  Voucher,
} from './types/amh';

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
  { id: 'smart_accountant', label: 'المحاسب الذكي', icon: Bot },
  { id: 'invoices', label: 'الفواتير والمبيعات', icon: FileText },
  { id: 'inventory', label: 'المخزون والمستودعات', icon: Package },
  { id: 'imeis', label: 'أرقام IMEI والتتبع', icon: Smartphone },
  { id: 'maintenance', label: 'ورشة الصيانة', icon: Wrench },
  { id: 'installments', label: 'عقود التقسيط', icon: CalendarClock },
  { id: 'collections', label: 'تحصيل الديون', icon: BellRing },
  { id: 'parties', label: 'العملاء والموردون', icon: Users },
  { id: 'accounting', label: 'الحسابات والسندات', icon: BookOpen },
  { id: 'statement', label: 'كشف الحساب', icon: FileText },
  { id: 'reports', label: 'التقارير المالية', icon: BarChart3 },
  { id: 'downloads', label: 'المزامنة وتحميل APK / EXE', icon: Download },
  { id: 'staff', label: 'المدير والموظفون', icon: KeyRound },
  { id: 'settings', label: 'الإعدادات والقوالب', icon: Settings },
];

const DESKTOP_SIDEBAR_GROUPS: { title: string; ids: NavSection[] }[] = [
  {
    title: 'المحاسبة',
    ids: ['dashboard', 'accounting', 'statement', 'parties', 'collections'],
  },
  {
    title: 'المبيعات والمخزون',
    ids: ['invoices', 'inventory', 'imeis'],
  },
  {
    title: 'الصيانة والأقساط',
    ids: ['maintenance', 'installments', 'smart_accountant'],
  },
  {
    title: 'التقارير والإعدادات',
    ids: ['reports', 'downloads', 'staff', 'settings'],
  },
];

// Primary & key secondary tabs kept mounted once visited for instant 0ms switching & preserved form/filter/scroll state
const PERSISTENT_PRIMARY_TABS: readonly NavSection[] = [
  'dashboard',
  'accounting',
  'invoices',
  'collections',
  'statement',
  'maintenance',
  'inventory',
  'reports',
  'parties',
  'installments',
];
const PERSISTENT_PRIMARY_TAB_SET = new Set<NavSection>(PERSISTENT_PRIMARY_TABS);
const MOBILE_PERSISTENT_PRIMARY_TAB_SET = new Set<NavSection>([
  'dashboard',
  'accounting',
  'invoices',
  'collections',
  'statement',
]);

function AmhShell({
  user,
  cloudAuthUid,
  firebaseAuthChecked,
  onReconnectCloud,
  onSignedOut,
}: {
  user: User;
  cloudAuthUid: string | null;
  firebaseAuthChecked: boolean;
  onReconnectCloud: () => Promise<void>;
  onSignedOut: () => void;
}) {
  const [activeNav, setActiveNavState] = useState<NavSection>(() =>
    isCollectionsLaunchRequested() ? 'collections' : loadUiSessionState(user.uid).activeNav
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('amh_desktop_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('amh_desktop_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);
  const [themeMode, setThemeMode] = useState<AmhThemeMode>(() => getSavedThemeMode());
  const [uiScaleMode, setUiScaleMode] = useState<'compact' | 'normal' | 'large'>(() => {
    try {
      const saved = localStorage.getItem('amh_ui_scale_mode');
      if (saved === 'compact' || saved === 'normal' || saved === 'large') return saved;
    } catch {
      // Ignore storage error
    }
    return 'normal';
  });

  useEffect(() => {
    applyThemeMode(themeMode);
  }, [themeMode]);

  const phoneReadOnly = isPhoneReadOnlyMode();
  const activePersistentTabSet = phoneReadOnly
    ? MOBILE_PERSISTENT_PRIMARY_TAB_SET
    : PERSISTENT_PRIMARY_TAB_SET;
  const [phoneReadOnlyToast, setPhoneReadOnlyToast] = useState<string | null>(null);
  const [phoneRefreshing, setPhoneRefreshing] = useState(false);

  useEffect(() => {
    if (!phoneReadOnly || typeof window === 'undefined') return;
    document.documentElement.classList.add('amh-phone-readonly');
    let timer: number | undefined;
    const onBlocked = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      setPhoneReadOnlyToast(detail?.message || PHONE_READ_ONLY_MESSAGE);
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => setPhoneReadOnlyToast(null), 4500);
    };
    window.addEventListener(PHONE_READ_ONLY_EVENT, onBlocked);
    return () => {
      document.documentElement.classList.remove('amh-phone-readonly');
      window.removeEventListener(PHONE_READ_ONLY_EVENT, onBlocked);
      if (timer) window.clearTimeout(timer);
    };
  }, [phoneReadOnly]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.remove('ui-scale-compact', 'ui-scale-normal', 'ui-scale-large');
    root.classList.add(`ui-scale-${uiScaleMode}`);
    try {
      localStorage.setItem('amh_ui_scale_mode', uiScaleMode);
    } catch {
      // Ignore storage error
    }
  }, [uiScaleMode]);

  const cycleUiScaleMode = useCallback(() => {
    setUiScaleMode((prev) =>
      prev === 'compact' ? 'normal' : prev === 'normal' ? 'large' : 'compact'
    );
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode((prev) => (prev === 'dark-gold' ? 'classic' : 'dark-gold'));
  }, []);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewInvoiceAutoPrint, setPreviewInvoiceAutoPrint] = useState(false);
  const [whatsappTarget, setWhatsappTarget] = useState<WhatsAppDispatchTarget | null>(null);
  const [autoReminderOpen, setAutoReminderOpen] = useState(false);
  const [groupBotModalOpen, setGroupBotModalOpen] = useState(false);
  const [trashModalOpen, setTrashModalOpen] = useState(false);
  const [selfAuditModalOpen, setSelfAuditModalOpen] = useState(false);
  const [reorderProduct, setReorderProduct] = useState<Product | null>(null);

  const [navHistory, setNavHistory] = useState<NavSection[]>([]);
  const navHistoryRef = useRef<NavSection[]>([]);
  navHistoryRef.current = navHistory;
  const activeNavRef = useRef<NavSection>(activeNav);
  activeNavRef.current = activeNav;
  const [backExitConfirmToast, setBackExitConfirmToast] = useState(false);
  const backExitTimeoutRef = useRef<number | null>(null);
  const exitConfirmUntilRef = useRef<number>(0);
  const [activeBackOverlayCount, setActiveBackOverlayCount] = useState<number>(() =>
    getActiveMobileBackHandlerCount()
  );

  useEffect(() => {
    return subscribeMobileBackHandlers(() => {
      setActiveBackOverlayCount(getActiveMobileBackHandlerCount());
    });
  }, []);

  // Staff / Manager internal login state
  const [activeStaffId, setActiveStaffId] = useState<string | null>(() =>
    loadActiveStaffSessionId(user.uid)
  );
  const [manualLockRequested, setManualLockRequested] = useState(false);
  const [activeOperatorName, setActiveOperatorName] = useState<string>('المدير');
  const [activeOperatorRole, setActiveOperatorRole] = useState<StaffRole>('manager');

  const [mountedPrimaryTabs, setMountedPrimaryTabs] = useState<NavSection[]>(() =>
    activePersistentTabSet.has(activeNav) ? [activeNav] : []
  );
  const tabScrollPositionsRef = useRef<Partial<Record<NavSection, number>>>(
    (() => {
      try {
        return { ...loadUiSessionState(user.uid).scrollByNav };
      } catch {
        return {};
      }
    })()
  );
  const mainSwipeStartRef = useRef<{ x: number; y: number; time: number; blocked: boolean } | null>(
    null
  );
  const mobileMenuSwipeStartYRef = useRef<number | null>(null);

  // Ensure every visited primary tab stays mounted in the DOM (0ms return, preserved form state)
  useEffect(() => {
    if (!activePersistentTabSet.has(activeNav)) return;
    setMountedPrimaryTabs((prev) => (prev.includes(activeNav) ? prev : [...prev, activeNav]));
  }, [activeNav, activePersistentTabSet]);

  // Restore saved scroll position seamlessly once on tab switch (single unified mechanism)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedY = tabScrollPositionsRef.current[activeNav];
    const targetY = typeof savedY === 'number' && savedY > 0 ? savedY : 0;
    const frameId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeNav]);

  const navigateWithoutHistoryPush = useCallback(
    (targetNav: NavSection) => {
      const prevNav = activeNavRef.current;
      if (typeof window !== 'undefined') {
        tabScrollPositionsRef.current[prevNav] = window.scrollY;
        saveUiSessionState(user.uid, {
          activeNav: targetNav,
          scrollYForNav: { nav: prevNav, y: window.scrollY },
        });
      } else {
        saveUiSessionState(user.uid, { activeNav: targetNav });
      }
      if (activePersistentTabSet.has(targetNav)) {
        setMountedPrimaryTabs((prev) => (prev.includes(targetNav) ? prev : [...prev, targetNav]));
      }
      startTransition(() => {
        setActiveNavState(targetNav);
      });
    },
    [user.uid, activePersistentTabSet]
  );

  const setActiveNav = useCallback(
    (nextNav: NavSection) => {
      exitConfirmUntilRef.current = 0;
      setBackExitConfirmToast(false);
      if (backExitTimeoutRef.current !== null) {
        window.clearTimeout(backExitTimeoutRef.current);
        backExitTimeoutRef.current = null;
      }
      clearMobileBackGuardSuspension();

      const prevNav = activeNavRef.current;
      if (nextNav !== prevNav) {
        setNavHistory((prev) =>
          prev[prev.length - 1] === prevNav ? prev : [...prev.slice(-29), prevNav]
        );
      }

      // Snapshot current scroll position before switching tabs
      if (typeof window !== 'undefined') {
        tabScrollPositionsRef.current[prevNav] = window.scrollY;
        saveUiSessionState(user.uid, {
          activeNav: nextNav,
          scrollYForNav: { nav: prevNav, y: window.scrollY },
        });
        ensureMobileBackGuard(true);
      } else {
        saveUiSessionState(user.uid, { activeNav: nextNav });
      }
      if (activePersistentTabSet.has(nextNav)) {
        setMountedPrimaryTabs((prev) => (prev.includes(nextNav) ? prev : [...prev, nextNav]));
      }
      startTransition(() => {
        setActiveNavState(nextNav);
      });
    },
    [user.uid, activePersistentTabSet]
  );

  // Crystal-Style Quick Shortcut Triggers (F1–F12)
  const [shortcutsGuideOpen, setShortcutsGuideOpen] = useState(false);
  const [pinnedDateState, setPinnedDateState] = useState<PinnedTransactionDateState>(() =>
    loadPinnedTransactionDateState()
  );
  useEffect(() => subscribePinnedTransactionDate(setPinnedDateState), []);
  const [quickInvoiceAction, setQuickInvoiceAction] = useState<{
    kind: 'sale' | 'purchase' | 'sale_return' | 'purchase_return';
    nonce: number;
  } | null>(null);
  const [quickAccountingAction, setQuickAccountingAction] = useState<{
    kind: 'receipt' | 'payment' | 'statement' | 'expenses' | 'vouchers_list';
    nonce: number;
  } | null>(null);
  const [quickRepairNonce, setQuickRepairNonce] = useState(0);
  const [quickPartyNonce, setQuickPartyNonce] = useState(0);
  const [quickDailyReportNonce, setQuickDailyReportNonce] = useState(0);
  const [openInvoiceEditAction, setOpenInvoiceEditAction] = useState<{
    invoice: Invoice;
    nonce: number;
  } | null>(null);
  const [openVoucherEditAction, setOpenVoucherEditAction] = useState<{
    voucher: Voucher;
    nonce: number;
  } | null>(null);
  const [openRepairEditAction, setOpenRepairEditAction] = useState<{
    repair: RepairCard;
    nonce: number;
  } | null>(null);

  // Hardware USB / Bluetooth Barcode Scanner State
  const [hardwareScannerOpen, setHardwareScannerOpen] = useState(false);
  const [hardwareScannerInit, setHardwareScannerInit] = useState<{
    code: string;
    nonce: number;
  } | null>(null);
  const [globalAutoScan, setGlobalAutoScan] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('amh_global_hardware_autoscan');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [scannedInvoiceAction, setScannedInvoiceAction] = useState<{
    code: string;
    kind: 'sale' | 'purchase';
    nonce: number;
  } | null>(null);
  const [scannedInventoryAction, setScannedInventoryAction] = useState<{
    code: string;
    mode: 'search' | 'create';
    nonce: number;
  } | null>(null);
  const [scannedTicketAction, setScannedTicketAction] = useState<{
    ticketNo: string;
    nonce: number;
  } | null>(null);

  const handleToggleGlobalAutoScan = useCallback((enabled: boolean) => {
    setGlobalAutoScan(enabled);
    try {
      window.localStorage.setItem('amh_global_hardware_autoscan', enabled ? '1' : '0');
    } catch {
      // Ignore storage error
    }
  }, []);

  // Global Professional ERP Enter-Key Field Navigation across every screen & modal
  useEffect(() => {
    return installGlobalEnterNavigation();
  }, []);

  const data = useAmhData(user.uid, activeOperatorName, cloudAuthUid, activeOperatorRole);
  const [reconnectingCloud, setReconnectingCloud] = useState(false);
  const [bgWaStatus, setBgWaStatus] = useState<BackgroundWaStatus>(() => getCachedBackgroundWaStatus());
  const [reconnectingWa, setReconnectingWa] = useState(false);

  useEffect(() => {
    const unsub = subscribeBackgroundWaStatus(setBgWaStatus);
    void fetchBackgroundWaStatus();
    return unsub;
  }, []);
  const dailyBackup = useDailyBackup(user.uid, user.email || '', {
    accounts: data.accounts,
    parties: data.parties,
    products: data.products,
    imeis: data.imeis,
    invoices: data.invoices,
    repairs: data.repairs,
    installments: data.installments,
    vouchers: data.vouchers,
    shiftCloses: data.shiftCloses,
    quotations: data.quotations,
    auditLogs: data.auditLogs,
    trashItems: data.trashItems,
    settings: data.settings,
    loading: data.loading,
    isOnline: data.syncState.isOnline,
    isCloudAuthenticated: data.syncState.isCloudAuthenticated,
    currentDevice: data.syncState.currentDevice,
    saveSettings: data.saveSettings,
    onAfterRestore: data.reloadWorkspaceFromLocalDbAndReconcile,
  });
  const dailyReport = useDailyReportScheduler(user.uid, {
    invoices: data.invoices,
    repairs: data.repairs,
    vouchers: data.vouchers,
    installments: data.installments,
    settings: data.settings,
    loading: data.loading,
    saveSettings: data.saveSettings,
  });

  // Global Scheduled Text Messages & AutoText Engine (stays alive across ALL tabs on PC & Phone!)
  const autoTextScheduler = useGlobalAutoTextScheduler({
    parties: data.parties,
    invoices: data.invoices,
    vouchers: data.vouchers,
    settings: data.settings,
    isDataReady: !data.loading && data.hydrated,
    syncingNow: data.syncState.syncingNow,
    lastSyncedAt: data.syncState.lastSyncedAt,
    isCloudAuthenticated: data.syncState.isCloudAuthenticated,
    onUpdateParty: data.updateParty,
    onSaveSettings: data.saveSettings,
  });

  const deferredAuditAccounts = useDeferredValue(data.accounts);
  const deferredAuditParties = useDeferredValue(data.parties);
  const deferredAuditProducts = useDeferredValue(data.products);
  const deferredAuditInvoices = useDeferredValue(data.invoices);
  const deferredAuditVouchers = useDeferredValue(data.vouchers);
  const deferredAuditRepairs = useDeferredValue(data.repairs);
  const deferredAuditSettings = useDeferredValue(data.settings);

  // Daily Self-Reconciliation Auditor (مدقق المطابقة الذاتي اليومي)
  // Computes immediately when audit modal is open; uses deferred inputs otherwise so saves stay instant.
  const auditAccounts = selfAuditModalOpen ? data.accounts : deferredAuditAccounts;
  const auditParties = selfAuditModalOpen ? data.parties : deferredAuditParties;
  const auditProducts = selfAuditModalOpen ? data.products : deferredAuditProducts;
  const auditInvoices = selfAuditModalOpen ? data.invoices : deferredAuditInvoices;
  const auditVouchers = selfAuditModalOpen ? data.vouchers : deferredAuditVouchers;
  const auditRepairs = selfAuditModalOpen ? data.repairs : deferredAuditRepairs;
  const auditSettings = selfAuditModalOpen ? data.settings : deferredAuditSettings;

  const selfAuditReport = useMemo(
    () =>
      runSelfReconciliationAudit({
        accounts: auditAccounts,
        parties: auditParties,
        products: auditProducts,
        invoices: auditInvoices,
        vouchers: auditVouchers,
        repairs: auditRepairs,
        settings: auditSettings,
      }),
    [
      auditAccounts,
      auditParties,
      auditProducts,
      auditInvoices,
      auditVouchers,
      auditRepairs,
      auditSettings,
    ]
  );

  // Unsaved / Pending-Sync Browser Tab Close Guard (مؤشر حماية التعديلات قبل إغلاق المتصفح)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleExternalLinkGuard = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || anchor.href || '';
      if (isExternalCommunicationHref(href)) {
        suppressBeforeUnloadTemporarily(3000);
      }
    };
    document.addEventListener('pointerdown', handleExternalLinkGuard, true);
    document.addEventListener('click', handleExternalLinkGuard, true);
    return () => {
      document.removeEventListener('pointerdown', handleExternalLinkGuard, true);
      document.removeEventListener('click', handleExternalLinkGuard, true);
    };
  }, []);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [cashboxCloseOpen, setCashboxCloseOpen] = useState(false);
  const [hasOpenDraft, setHasOpenDraft] = useState(false);

  useEffect(() => {
    setHasOpenDraft(hasUnsavedDrafts());
    return subscribeUnsavedDrafts(() => setHasOpenDraft(hasUnsavedDrafts()));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || phoneReadOnly) return;
    const isDirty =
      data.syncState.pendingSyncCount > 0 || data.syncState.syncingNow || hasOpenDraft;
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isBeforeUnloadSuppressed()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [phoneReadOnly, data.syncState.pendingSyncCount, data.syncState.syncingNow, hasOpenDraft]);

  // Daily Self-Reconciliation & Backup Health (>24h) Notification Once Per Day
  const dailyHealthNotifiedRef = useRef<string>('');
  useEffect(() => {
    if (data.loading) return;
    const todayKey = realTodayISO();
    if (dailyHealthNotifiedRef.current === todayKey) return;
    dailyHealthNotifiedRef.current = todayKey;

    const issueCount = selfAuditReport.criticalCount + selfAuditReport.warningCount;
    if (issueCount > 0) {
      dispatchSystemBarNotification(
        `مدقق المطابقة الذاتي اليومي (${issueCount} ملاحظة)`,
        selfAuditReport.findings[0]?.title ||
          'اضغط على «مدقق المطابقة» في الشريط العلوي لمراجعة الملاحظات وتصحيحها بضغطة زر.',
        { kind: selfAuditReport.criticalCount > 0 ? 'warning' : 'info', tag: 'amh-self-audit-daily' }
      );
    }

    if (dailyBackup.backupHealth.needsUrgentBackup) {
      const hrs = dailyBackup.backupHealth.hoursSinceLastValidBackup;
      dispatchSystemBarNotification(
        'تنبيه فحص سلامة النسخ الاحتياطية (> 24 ساعة)',
        hrs !== null
          ? `مضى أكثر من ${hrs} ساعة منذ آخر نسخة احتياطية موثّقة — يوصى بتشغيل النسخ الاحتياطي الآن.`
          : 'لم يتم العثور على نسخة احتياطية حديثة خلال آخر 24 ساعة — يوصى بتشغيل النسخ الاحتياطي الآن.',
        { kind: 'warning', tag: 'amh-backup-overdue-24h' }
      );
    }
  }, [
    data.loading,
    selfAuditReport.criticalCount,
    selfAuditReport.warningCount,
    selfAuditReport.findings,
    dailyBackup.backupHealth.needsUrgentBackup,
    dailyBackup.backupHealth.hoursSinceLastValidBackup,
  ]);

  // Live Smart Accountant <-> WhatsApp Group Bot sync & proactive daily executive briefing (skips Friday)
  useSmartGroupBotSync({
    uid: user.uid,
    loading: data.loading,
    isOnline: data.syncState.isOnline,
    accounts: data.accounts,
    parties: data.parties,
    products: data.products,
    invoices: data.invoices,
    vouchers: data.vouchers,
    repairs: data.repairs,
    installments: data.installments,
    settings: data.settings,
    onSaveSettings: data.saveSettings,
  });

  // Resolve normalized staff accounts, active operator, and allowed navigation tabs
  const staffAccounts = useMemo(
    () => normalizeStaffAccounts(data.settings.staffAccounts),
    [data.settings.staffAccounts]
  );
  const managerAccount = useMemo(
    () => staffAccounts.find((a) => a.role === 'manager') || staffAccounts[0],
    [staffAccounts]
  );
  const resolvedActiveStaff: StaffAccount | null = useMemo(() => {
    if (!activeStaffId) return null;
    const found = staffAccounts.find((a) => a.id === activeStaffId);
    if (!found) return null;
    if (found.role !== 'manager' && !found.active) return null;
    return found;
  }, [activeStaffId, staffAccounts]);

  const anyStaffPasswordConfigured = useMemo(
    () => staffAccounts.some((a) => hasStaffPassword(a)),
    [staffAccounts]
  );
  const mustShowStaffGate =
    manualLockRequested ||
    (Boolean(data.settings.staffLoginEnabled) &&
      anyStaffPasswordConfigured &&
      !resolvedActiveStaff);

  const currentStaff: StaffAccount = resolvedActiveStaff || managerAccount;

  useEffect(() => {
    setActiveOperatorName(currentStaff.name || 'المدير');
    setActiveOperatorRole(currentStaff.role || 'manager');
  }, [currentStaff.name, currentStaff.role]);

  const activeStaffPermissions = useMemo(
    () => getEffectiveStaffPermissions(currentStaff),
    [currentStaff]
  );

  const allowedNavs = useMemo(
    () => getEffectiveAllowedNavs(currentStaff),
    [currentStaff]
  );
  const allowedNavSet = useMemo(() => new Set<NavSection>(allowedNavs), [allowedNavs]);
  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => allowedNavSet.has(item.id)),
    [allowedNavSet]
  );

  const handleQuickReconnectWhatsApp = useCallback(async () => {
    setReconnectingWa(true);
    try {
      const st = await connectBackgroundWa({ reset: false });
      const latest = await fetchBackgroundWaStatus();
      if (!st.connected && !latest.connected) {
        if (allowedNavSet.has('settings')) {
          setActiveNav('settings');
        } else if (allowedNavSet.has('collections')) {
          setActiveNav('collections');
        }
        window.setTimeout(() => {
          requestExpandBackgroundWaPanel();
          const el = document.getElementById('amh-bg-whatsapp-panel');
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 180);
      }
    } finally {
      setReconnectingWa(false);
    }
  }, [allowedNavSet, setActiveNav]);

  // If an employee's allowed tabs change (or they log in on a restricted tab), move to their first allowed tab
  useEffect(() => {
    if (!allowedNavSet.has(activeNav)) {
      const fallback = allowedNavs[0] || 'dashboard';
      setActiveNavState(fallback);
    }
  }, [activeNav, allowedNavSet, allowedNavs]);

  // If currently signed-in employee gets disabled/deleted from another device, immediately revoke session
  useEffect(() => {
    if (activeStaffId && !resolvedActiveStaff) {
      saveActiveStaffSessionId(user.uid, null);
      setActiveStaffId(null);
      if (data.settings.staffLoginEnabled && anyStaffPasswordConfigured) {
        setManualLockRequested(true);
      }
    }
  }, [
    activeStaffId,
    resolvedActiveStaff,
    user.uid,
    data.settings.staffLoginEnabled,
    anyStaffPasswordConfigured,
  ]);

  // All 12 app tabs, buttons, modals, and permissions are statically embedded inside the app shell.
  // Only business data syncs silently with the cloud (Firestore).

  // Persist active screen & scroll position whenever user exits, switches apps, locks phone, or reloads
  useEffect(() => {
    if (typeof window === 'undefined') return;
    saveUiSessionState(user.uid, { activeNav });

    let scrollTimer: number | null = null;
    const persistNow = () => {
      const y = window.scrollY;
      tabScrollPositionsRef.current[activeNav] = y;
      saveUiSessionState(user.uid, {
        activeNav,
        scrollYForNav: { nav: activeNav, y },
      });
    };
    const onScroll = () => {
      if (scrollTimer !== null) return;
      scrollTimer = window.setTimeout(() => {
        scrollTimer = null;
        persistNow();
      }, 280);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistNow();
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', persistNow);
    window.addEventListener('beforeunload', persistNow);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', persistNow);

    return () => {
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', persistNow);
      window.removeEventListener('beforeunload', persistNow);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', persistNow);
    };
  }, [user.uid, activeNav]);

  const handleDirectBixolonTestPrint = useCallback(async () => {
    dispatchSystemBarNotification(
      'طباعة بكسولون — AMH',
      'جارٍ إرسال ورقة اختبار مباشرة إلى طابعة BIXOLON الحرارية المتصلة...',
      { kind: 'info', tag: 'amh-bixolon-print', silent: true }
    );
    const res = await sendSilentTestPrintToBridge(data.settings.companyName || 'AMH للمحاسبة');
    dispatchSystemBarNotification('طباعة بكسولون — AMH', res.message, {
      kind: res.ok ? 'success' : 'warning',
      tag: 'amh-bixolon-print',
    });
  }, [data.settings.companyName]);

  const lowStockCount = useMemo(
    () => data.products.filter((p) => p.stockQty <= p.minStock).length,
    [data.products]
  );

  const activeRepairsCount = useMemo(
    () =>
      data.repairs.filter((r) => r.status !== 'delivered' && r.status !== 'unrepairable').length,
    [data.repairs]
  );

  const readyRepairsCount = useMemo(
    () => data.repairs.filter((r) => r.status === 'ready').length,
    [data.repairs]
  );

  const allDebtors = useMemo(
    () =>
      data.parties
        .filter((p) => p.partyType !== 'supplier' && p.balance > 0)
        .sort((a, b) => b.balance - a.balance),
    [data.parties]
  );

  const dueDebtors = useMemo(() => {
    const today = realTodayISO();
    return allDebtors.filter(
      (p) => p.debtReminderEnabled && (!p.nextReminderDate || p.nextReminderDate <= today)
    );
  }, [allDebtors]);

  const overdueInstallmentsCount = useMemo(() => {
    const today = realTodayISO();
    let count = 0;
    for (const contract of data.installments) {
      if (contract.status === 'completed') continue;
      for (const item of contract.schedule || []) {
        if (item.status !== 'paid' && item.dueDate && item.dueDate <= today) {
          count += 1;
        }
      }
    }
    return count;
  }, [data.installments]);

  const handleSendAllRemindersToBar = useCallback(() => {
    const parts: string[] = [];
    if (dueDebtors.length > 0) {
      parts.push(`ديون مستحقة اليوم: ${dueDebtors.length} عميل`);
    }
    if (allDebtors.length > 0) {
      parts.push(`إجمالي المدينين: ${allDebtors.length} عميل`);
    }
    if (overdueInstallmentsCount > 0) {
      parts.push(`أقساط مستحقة/متأخرة: ${overdueInstallmentsCount}`);
    }
    if (lowStockCount > 0) {
      parts.push(`أصناف وصلت للحد الأدنى: ${lowStockCount}`);
    }
    if (readyRepairsCount > 0) {
      parts.push(`أجهزة صيانة جاهزة للتسليم: ${readyRepairsCount}`);
    } else if (activeRepairsCount > 0) {
      parts.push(`أجهزة قيد الصيانة: ${activeRepairsCount}`);
    }

    const summary =
      parts.length > 0
        ? parts.join(' • ')
        : 'لا توجد متأخرات أو نواقص حالياً — جميع الحسابات والمخزون في وضع ممتاز.';

    dispatchSystemBarNotification('تذكير شامل بكل التزامات ومتابعات AMH', summary, {
      kind: 'reminder',
      tag: 'amh-reminder-all-summary',
      navTarget: dueDebtors.length > 0 || allDebtors.length > 0 ? 'collections' : 'dashboard',
      actionKind: dueDebtors.length > 0 || allDebtors.length > 0 ? 'open_due_reminders' : 'open_collections',
    });

    if (dueDebtors.length > 0) {
      const topNames = dueDebtors
        .slice(0, 4)
        .map((c) => c.name)
        .join('، ');
      dispatchSystemBarNotification(
        `تذكير تحصيل الديون (${dueDebtors.length} عميل مستحق)`,
        `${topNames}${dueDebtors.length > 4 ? ` و(${dueDebtors.length - 4}) آخرين` : ''}`,
        {
          kind: 'reminder',
          tag: 'amh-reminder-due-debtors',
          navTarget: 'collections',
          actionKind: 'open_due_reminders',
        }
      );
    }
  }, [
    dueDebtors,
    allDebtors.length,
    overdueInstallmentsCount,
    lowStockCount,
    readyRepairsCount,
    activeRepairsCount,
  ]);

  // Automatic daily comprehensive reminders routed strictly to System Notification Bar (no intrusive modals!)
  useEffect(() => {
    if (data.loading) return;
    const today = realTodayISO();
    const key = `amh_unified_bar_reminders_${user.uid}_${today}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      if (
        dueDebtors.length === 0 &&
        allDebtors.length === 0 &&
        overdueInstallmentsCount === 0 &&
        lowStockCount === 0 &&
        readyRepairsCount === 0
      ) {
        return;
      }
      window.sessionStorage.setItem(key, '1');
      handleSendAllRemindersToBar();
    } catch {
      // Ignore storage error
    }
  }, [
    data.loading,
    user.uid,
    dueDebtors.length,
    allDebtors.length,
    overdueInstallmentsCount,
    lowStockCount,
    readyRepairsCount,
    handleSendAllRemindersToBar,
  ]);

  // Route number-conflict & quota alerts strictly to System Notification Bar instead of inline banners
  const notifiedConflictIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (data.conflictEvents.length === 0) return;
    const fresh = data.conflictEvents.filter((ev) => !notifiedConflictIdsRef.current.has(ev.id));
    if (fresh.length === 0) return;
    fresh.forEach((ev) => notifiedConflictIdsRef.current.add(ev.id));
    const details = fresh
      .slice(0, 4)
      .map((ev) => `${ev.entityType === 'invoice' ? 'فاتورة' : 'سند'} ${ev.oldNo} ← ${ev.newNo}`)
      .join(' • ');
    dispatchSystemBarNotification(
      'تم حل تعارض الأرقام تلقائياً عند المزامنة',
      details,
      { kind: 'info', tag: 'amh-sync-conflicts' }
    );
    data.dismissConflictEvents();
  }, [data.conflictEvents, data.dismissConflictEvents]);

  const quotaNotifiedRef = useRef(false);
  useEffect(() => {
    if (data.syncState.quotaExceeded && !quotaNotifiedRef.current) {
      quotaNotifiedRef.current = true;
      dispatchSystemBarNotification(
        'وضع العمل المحلي المستمر — AMH',
        'تم الوصول للحد اليومي المجاني لقاعدة البيانات السحابية — تحفظ جميع الحركات محلياً وتُزامن تلقائياً عند تجدد الحصة.',
        { kind: 'warning', tag: 'amh-cloud-quota' }
      );
    } else if (!data.syncState.quotaExceeded) {
      quotaNotifiedRef.current = false;
    }
  }, [data.syncState.quotaExceeded]);

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label || 'لوحة التحكم';
  const displayAppVersion = resolveLatestAppVersion(data.settings.appVersion);

  const shortcutNonceRef = useRef(0);

  const triggerCrystalAction = useCallback(
    (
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
    ) => {
      shortcutNonceRef.current = (shortcutNonceRef.current + 1) % 1000;
      const nonce = Date.now() * 1000 + shortcutNonceRef.current;
      setMobileMenuOpen(false);
      setShortcutsGuideOpen(false);
      if (
        phoneReadOnly &&
        (action === 'new_sale' ||
          action === 'new_purchase' ||
          action === 'new_sale_return' ||
          action === 'new_purchase_return' ||
          action === 'new_repair' ||
          action === 'new_receipt' ||
          action === 'new_payment' ||
          action === 'new_party')
      ) {
        notifyPhoneReadOnlyBlocked();
        return;
      }
      if (action === 'shortcuts_help') {
        setShortcutsGuideOpen((prev) => !prev);
      } else if (action === 'open_smart_accountant') {
        if (!allowedNavSet.has('smart_accountant')) return;
        setActiveNav('smart_accountant');
      } else if (action === 'new_sale') {
        if (!allowedNavSet.has('invoices')) return;
        setActiveNav('invoices');
        setQuickInvoiceAction({ kind: 'sale', nonce });
      } else if (action === 'new_purchase') {
        if (!allowedNavSet.has('invoices')) return;
        setActiveNav('invoices');
        setQuickInvoiceAction({ kind: 'purchase', nonce });
      } else if (action === 'new_sale_return') {
        if (!allowedNavSet.has('invoices')) return;
        setActiveNav('invoices');
        setQuickInvoiceAction({ kind: 'sale_return', nonce });
      } else if (action === 'new_purchase_return') {
        if (!allowedNavSet.has('invoices')) return;
        setActiveNav('invoices');
        setQuickInvoiceAction({ kind: 'purchase_return', nonce });
      } else if (action === 'new_repair') {
        if (!allowedNavSet.has('maintenance')) return;
        setActiveNav('maintenance');
        setQuickRepairNonce(nonce);
      } else if (action === 'open_collections') {
        if (!allowedNavSet.has('collections')) return;
        setActiveNav('collections');
      } else if (action === 'open_statement') {
        if (!allowedNavSet.has('accounting')) return;
        setActiveNav('accounting');
        setQuickAccountingAction({ kind: 'statement', nonce });
      } else if (action === 'new_receipt') {
        if (!allowedNavSet.has('accounting')) return;
        setActiveNav('accounting');
        setQuickAccountingAction({ kind: 'receipt', nonce });
      } else if (action === 'new_payment') {
        if (!allowedNavSet.has('accounting')) return;
        setActiveNav('accounting');
        setQuickAccountingAction({ kind: 'payment', nonce });
      } else if (action === 'new_party') {
        if (!allowedNavSet.has('parties')) return;
        setActiveNav('parties');
        setQuickPartyNonce(nonce);
      } else if (action === 'open_inventory') {
        if (!allowedNavSet.has('inventory')) return;
        setActiveNav('inventory');
      }
    },
    [allowedNavSet, setActiveNav]
  );

  // Crystal-Style Global Function Key Shortcuts (F1–F12)
  useEffect(() => {
    const isInvoiceCreateScreenVisible = () => {
      if (activeNav !== 'invoices') return false;
      const el = document.querySelector('[data-invoice-create-active="true"]');
      return Boolean(el && !el.closest('[aria-hidden="true"]'));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.code === 'KeyK')) {
        e.preventDefault();
        e.stopPropagation();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const key = e.key;
      const code = e.code;

      if (key === 'F1' || code === 'F1') {
        e.preventDefault();
        triggerCrystalAction('shortcuts_help');
      } else if (key === 'F2' || code === 'F2') {
        e.preventDefault();
        triggerCrystalAction('new_sale');
      } else if (key === 'F3' || code === 'F3') {
        e.preventDefault();
        triggerCrystalAction('new_purchase');
      } else if (key === 'F4' || code === 'F4') {
        e.preventDefault();
        triggerCrystalAction('new_sale_return');
      } else if (key === 'F5' || code === 'F5') {
        e.preventDefault();
        triggerCrystalAction('new_purchase_return');
      } else if (key === 'F6' || code === 'F6') {
        e.preventDefault();
        triggerCrystalAction('new_repair');
      } else if (key === 'F7' || code === 'F7') {
        e.preventDefault();
        triggerCrystalAction('open_collections');
      } else if (key === 'F8' || code === 'F8') {
        e.preventDefault();
        triggerCrystalAction('open_statement');
      } else if (key === 'F9' || code === 'F9') {
        // Inside active Invoice Create screen, F9 opens item picker; on Invoice List & all other screens F9 opens Receipt Voucher
        if (!isInvoiceCreateScreenVisible()) {
          e.preventDefault();
          e.stopPropagation();
          triggerCrystalAction('new_receipt');
        }
      } else if (key === 'F10' || code === 'F10') {
        // Inside active Invoice Create screen, F10 saves current invoice; on Invoice List & all other screens F10 opens Payment Voucher
        if (!isInvoiceCreateScreenVisible()) {
          e.preventDefault();
          e.stopPropagation();
          triggerCrystalAction('new_payment');
        }
      } else if (key === 'F11' || code === 'F11') {
        // Inside InvoicesView & AccountingView, F11 saves, posts & prints; always prevent browser fullscreen
        e.preventDefault();
        if (activeNav !== 'invoices' && activeNav !== 'accounting') {
          triggerCrystalAction('new_party');
        }
      } else if (key === 'F12' || code === 'F12') {
        e.preventDefault();
        triggerCrystalAction('open_inventory');
      } else if (key === 'Escape') {
        if (shortcutsGuideOpen) {
          e.preventDefault();
          setShortcutsGuideOpen(false);
        } else if (selfAuditModalOpen) {
          e.preventDefault();
          setSelfAuditModalOpen(false);
        } else if (trashModalOpen) {
          e.preventDefault();
          setTrashModalOpen(false);
        } else if (cashboxCloseOpen) {
          e.preventDefault();
          setCashboxCloseOpen(false);
        } else if (autoReminderOpen) {
          e.preventDefault();
          setAutoReminderOpen(false);
        } else if (groupBotModalOpen) {
          e.preventDefault();
          setGroupBotModalOpen(false);
        } else if (mobileMenuOpen) {
          e.preventDefault();
          setMobileMenuOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    triggerCrystalAction,
    activeNav,
    shortcutsGuideOpen,
    selfAuditModalOpen,
    trashModalOpen,
    cashboxCloseOpen,
    autoReminderOpen,
    groupBotModalOpen,
    mobileMenuOpen,
  ]);

  // Global USB / Bluetooth HID hardware barcode scanner listener
  // Disabled inside Invoices & Inventory where dedicated inline hardware scanners handle scans directly
  useHardwareBarcodeScanner({
    enabled:
      globalAutoScan &&
      !mustShowStaffGate &&
      !hardwareScannerOpen &&
      activeNav !== 'invoices' &&
      activeNav !== 'inventory',
    onScan: (code) => {
      playBarcodeBeep('success');
      setHardwareScannerInit({ code, nonce: Date.now() });
      setHardwareScannerOpen(true);
    },
  });

  const handleQuickReorder = useCallback((product: Product) => {
    setReorderProduct(product);
    setActiveNav('invoices');
  }, []);

  const livePreviewInvoice = useMemo(() => {
    if (!previewInvoice) return null;
    return data.invoices.find((i) => i.id === previewInvoice.id) || previewInvoice;
  }, [previewInvoice, data.invoices]);

  // Register top-level shell overlays & drawers in unified LIFO mobile Back stack
  useMobileBackHandler(shortcutsGuideOpen, () => setShortcutsGuideOpen(false), 32);
  useMobileBackHandler(hardwareScannerOpen, () => setHardwareScannerOpen(false), 32);
  useMobileBackHandler(groupBotModalOpen, () => setGroupBotModalOpen(false), 32);
  useMobileBackHandler(autoReminderOpen, () => setAutoReminderOpen(false), 30);
  useMobileBackHandler(Boolean(whatsappTarget), () => setWhatsappTarget(null), 30);
  useMobileBackHandler(
    Boolean(livePreviewInvoice),
    () => {
      setPreviewInvoice(null);
      setPreviewInvoiceAutoPrint(false);
    },
    28
  );
  useMobileBackHandler(mobileMenuOpen, () => setMobileMenuOpen(false), 26);

  const performAppBack = useCallback(
    (source: 'hardware' | 'ui_button') => {
      if (source === 'ui_button') {
        exitConfirmUntilRef.current = 0;
        setBackExitConfirmToast(false);
        clearMobileBackGuardSuspension();
      }

      // 1. Close topmost open modal, sheet, drawer, or full-screen sub-view
      if (triggerTopMobileBackHandler(0)) {
        clearMobileBackGuardSuspension();
        ensureMobileBackGuard(true);
        return;
      }

      // 2. Return to previous screen in navigation history
      const hist = navHistoryRef.current;
      const current = activeNavRef.current;
      for (let i = hist.length - 1; i >= 0; i--) {
        const prevNav = hist[i];
        if (allowedNavSet.has(prevNav) && prevNav !== current) {
          setNavHistory(hist.slice(0, i));
          navigateWithoutHistoryPush(prevNav);
          clearMobileBackGuardSuspension();
          ensureMobileBackGuard(true);
          return;
        }
      }
      if (hist.length > 0) {
        setNavHistory([]);
      }

      // 3. If not on home screen yet, go back to home screen instead of exiting
      const isRootScreen = current === 'dashboard' || current === 'collections';
      if (!isRootScreen) {
        const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
        const fallbackHome: NavSection =
          isMobileViewport && allowedNavSet.has('collections')
            ? 'collections'
            : allowedNavSet.has('dashboard')
            ? 'dashboard'
            : allowedNavSet.has('collections')
            ? 'collections'
            : visibleNavItems[0]?.id || 'dashboard';
        if (fallbackHome !== current) {
          navigateWithoutHistoryPush(fallbackHome);
          clearMobileBackGuardSuspension();
          ensureMobileBackGuard(true);
          return;
        }
      }

      // 4. At home screen with empty stack:
      if (source === 'ui_button') {
        const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 1024;
        if (isMobileViewport) {
          setMobileMenuOpen(true);
        }
        return;
      }

      // Hardware Back press at root -> 2-step confirmation (never exit on single accidental press)
      if (Date.now() < exitConfirmUntilRef.current) {
        // User intentionally pressed Back a second time within 2.4s -> allow exit cleanly
        setBackExitConfirmToast(false);
        suspendMobileBackGuardBriefly(3000);
        return;
      }

      exitConfirmUntilRef.current = Date.now() + 2400;
      suspendMobileBackGuardBriefly(2450);
      setBackExitConfirmToast(true);
      if (backExitTimeoutRef.current !== null) {
        window.clearTimeout(backExitTimeoutRef.current);
      }
      backExitTimeoutRef.current = window.setTimeout(() => {
        backExitTimeoutRef.current = null;
        exitConfirmUntilRef.current = 0;
        setBackExitConfirmToast(false);
        clearMobileBackGuardSuspension();
        ensureMobileBackGuard(true);
      }, 2450);
    },
    [allowedNavSet, navigateWithoutHistoryPush, visibleNavItems]
  );

  const performAppBackRef = useRef(performAppBack);
  performAppBackRef.current = performAppBack;

  // Intercept Android / Chrome / WebView Back button via guarded history state + user-gesture arming
  useEffect(() => {
    if (typeof window === 'undefined' || mustShowStaffGate) return;
    ensureMobileBackGuard(false);

    const onPopState = () => {
      performAppBackRef.current('hardware');
    };
    const onUserInteraction = () => {
      if (Date.now() >= exitConfirmUntilRef.current) {
        ensureMobileBackGuard(false);
      }
    };
    const onDesktopBackKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowRight' || e.code === 'ArrowRight')) {
        e.preventDefault();
        performAppBackRef.current('ui_button');
      }
    };
    const onMouseBackButton = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        performAppBackRef.current('ui_button');
      }
    };

    const winAny = window as unknown as { __amhPerformAppBack?: () => void };
    winAny.__amhPerformAppBack = () => performAppBackRef.current('ui_button');

    window.addEventListener('popstate', onPopState);
    window.addEventListener('pointerdown', onUserInteraction, { passive: true });
    window.addEventListener('keydown', onUserInteraction, { passive: true });
    window.addEventListener('keydown', onDesktopBackKey, true);
    window.addEventListener('mouseup', onMouseBackButton, true);
    return () => {
      if (winAny.__amhPerformAppBack) delete winAny.__amhPerformAppBack;
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('pointerdown', onUserInteraction);
      window.removeEventListener('keydown', onUserInteraction);
      window.removeEventListener('keydown', onDesktopBackKey, true);
      window.removeEventListener('mouseup', onMouseBackButton, true);
      if (backExitTimeoutRef.current !== null) {
        window.clearTimeout(backExitTimeoutRef.current);
        backExitTimeoutRef.current = null;
      }
    };
  }, [mustShowStaffGate]);

  /**
   * Device-Role Silent WhatsApp Dispatcher:
   * - On Computer/Desktop (`canRunInvoicesVouchersAutoSendOnThisDevice() === true`):
   *   When an Invoice or Voucher is saved with `autoTriggered === true`, immediately dispatches
   *   the WhatsApp message 100% silently in the background via `/api/whatsapp-bg/send` WITHOUT
   *   popping up any modal if Background WhatsApp is connected and a customer phone exists!
   * - On Phone (`canRunInvoicesVouchersAutoSendOnThisDevice() === false`):
   *   Automatic triggers on invoice/voucher save are skipped (Phone is dedicated to Debt Collections).
   */
  const partiesRef = useRef(data.parties);
  partiesRef.current = data.parties;
  const invoicesRef = useRef(data.invoices);
  invoicesRef.current = data.invoices;
  const vouchersRef = useRef(data.vouchers);
  vouchersRef.current = data.vouchers;

  const handleWhatsAppDispatchRequest = useCallback(
    async (target: WhatsAppDispatchTarget) => {
      if (
        target.autoTriggered &&
        (target.kind === 'invoice' || target.kind === 'voucher' || target.kind === 'repair')
      ) {
        // Respect explicit user choice to restrict auto-send to desktop only when enabled in settings
        if (!canRunInvoicesVouchersAutoSendOnThisDevice()) {
          return;
        }
        const liveParties = partiesRef.current;

        // Ensure the newly saved voucher/invoice is included immediately in remaining-balance calculation
        // even before Firestore onSnapshot echoes back (critical for batch PDF voucher imports).
        if (target.kind === 'voucher') {
          vouchersRef.current = vouchersRef.current.some((v) => v.id === target.voucher.id)
            ? vouchersRef.current.map((v) => (v.id === target.voucher.id ? target.voucher : v))
            : [target.voucher, ...vouchersRef.current];
        } else if (target.kind === 'invoice') {
          invoicesRef.current = invoicesRef.current.some((inv) => inv.id === target.invoice.id)
            ? invoicesRef.current.map((inv) => (inv.id === target.invoice.id ? target.invoice : inv))
            : [target.invoice, ...invoicesRef.current];
        }
        const vouchersWithCurrent = vouchersRef.current;
        const invoicesWithCurrent = invoicesRef.current;

        // Multi-Party Voucher Support: send an individual personalized message to EVERY customer in the voucher!
        if (target.kind === 'voucher') {
          const splitTargets = splitMultiPartyVoucherForWhatsApp(
            target.voucher,
            liveParties,
            data.settings
          );
          if (splitTargets.length > 1) {
            const sendableTargets = splitTargets
              .map((item) => {
                const rawP =
                  item.partyPhone ||
                  item.party?.phone ||
                  data.settings.whatsappFallbackPhone ||
                  '';
                const cleanedP = cleanPhoneForSave(rawP, data.settings.whatsappCountryCode);
                const msg = buildVoucherWhatsAppMessage(item.scopedVoucher, data.settings, {
                  party: item.party,
                  invoices: invoicesWithCurrent,
                  vouchers: vouchersWithCurrent,
                  includeTotalsSummary: true,
                });
                return { item, cleanedP, msg };
              })
              .filter((x) => x.cleanedP && x.cleanedP.replace(/\D/g, '').length >= 8);

            if (sendableTargets.length > 0) {
              const approved = await requestSendConfirmation({
                channel: 'whatsapp',
                channelLabel: 'واتساب بالخلفية (سند متعدد)',
                title: `هل تريد إرسال السند ${target.voucher.voucherNo} عبر واتساب؟`,
                recipientLabel: `سند متعدد الأطراف (${sendableTargets.length} مستلم)`,
                recipientCount: sendableTargets.length,
                recipientsPreview: sendableTargets
                  .slice(0, 5)
                  .map((x) => `${x.item.partyName} (+${x.cleanedP})`),
                previewText: sendableTargets[0].msg,
                isAutomatic: true,
                dedupeKey: `voucher_multi_auto_${target.voucher.id}`,
              });
              if (!approved) {
                return;
              }
            }

            dispatchSystemBarNotification(
              'إرسال سند متعدد عبر واتساب — AMH',
              `جارٍ الإرسال التلقائي للسند ${target.voucher.voucherNo} إلى (${splitTargets.length}) عملاء...`,
              { kind: 'info', tag: `amh-wa-voucher-${target.voucher.id}`, silent: true }
            );
            let sentCount = 0;
            let skippedNoPhone = 0;
            let lastErr = '';
            const sentPhones: string[] = [];
            for (const item of splitTargets) {
              const rawP =
                item.partyPhone ||
                item.party?.phone ||
                data.settings.whatsappFallbackPhone ||
                '';
              const cleanedP = cleanPhoneForSave(rawP, data.settings.whatsappCountryCode);
              if (!cleanedP || cleanedP.replace(/\D/g, '').length < 8) {
                skippedNoPhone += 1;
                continue;
              }
              const msg = buildVoucherWhatsAppMessage(item.scopedVoucher, data.settings, {
                party: item.party,
                invoices: invoicesWithCurrent,
                vouchers: vouchersWithCurrent,
                includeTotalsSummary: true,
              });
              const res = await sendBackgroundWaMessage(
                cleanedP,
                msg,
                data.settings.whatsappCountryCode,
                { skipConfirm: true }
              );
              if (res.ok && res.phone) {
                sentCount += 1;
                sentPhones.push(`${item.partyName} (${res.phone})`);
              } else if (res.error) {
                lastErr = res.error;
              }
            }
            if (sentCount > 0) {
              await data.markVoucherWhatsappSent(target.voucher.id, sentPhones.join(' ، '));
              dispatchSystemBarNotification(
                'تم إرسال السند عبر واتساب — AMH',
                `تم إرسال السند المتعدد ${target.voucher.voucherNo} تلقائياً إلى (${sentCount}/${splitTargets.length}) عملاء`,
                { kind: 'success', tag: `amh-wa-voucher-${target.voucher.id}` }
              );
              return;
            }
            dispatchSystemBarNotification(
              'تعذر الإرسال التلقائي للسند — AMH',
              lastErr ||
                (skippedNoPhone === splitTargets.length
                  ? `السند ${target.voucher.voucherNo}: لم يُسجّل رقم هاتف للعملاء في هذا السند.`
                  : `تعذر الإرسال عبر واتساب بالخلفية — يمكنك الإرسال يدوياً من النافذة.`),
              { kind: 'warning', tag: `amh-wa-voucher-${target.voucher.id}` }
            );
            setWhatsappTarget(target);
            return;
          }
        }

        const normMatch = (val?: string | null) => normalizeProductSearchText(val);
        const matchedParty =
          target.kind === 'invoice'
            ? liveParties.find(
                (p) =>
                  (target.invoice.partyId && p.id === target.invoice.partyId) ||
                  (target.invoice.partyName &&
                    normMatch(p.name) === normMatch(target.invoice.partyName))
              )
            : target.kind === 'voucher'
            ? liveParties.find(
                (p) =>
                  (target.voucher.partyId && p.id === target.voucher.partyId) ||
                  (target.voucher.partyName &&
                    normMatch(p.name) === normMatch(target.voucher.partyName)) ||
                  (target.voucher.lines || []).some(
                    (l) =>
                      (l.partyId && l.partyId === p.id) ||
                      (l.partyName && normMatch(l.partyName) === normMatch(p.name))
                  )
              )
            : liveParties.find(
                (p) =>
                  (target.repair.customerId && p.id === target.repair.customerId) ||
                  (target.repair.customerName &&
                    normMatch(p.name) === normMatch(target.repair.customerName))
              );
        const singleSplit =
          target.kind === 'voucher'
            ? splitMultiPartyVoucherForWhatsApp(target.voucher, liveParties, data.settings)[0]
            : undefined;
        const singleScopedVoucher = singleSplit?.scopedVoucher || null;
        const resolvedParty = matchedParty || singleSplit?.party || null;
        const rawPhone =
          (target.kind === 'invoice'
            ? target.invoice.partyPhone
            : target.kind === 'voucher'
            ? singleSplit?.partyPhone || singleScopedVoucher?.partyPhone || target.voucher.partyPhone
            : target.repair.customerPhone) ||
          resolvedParty?.phone ||
          data.settings.whatsappFallbackPhone ||
          '';
        const cleanedPhone = cleanPhoneForSave(rawPhone, data.settings.whatsappCountryCode);
        const docLabel =
          target.kind === 'invoice'
            ? `الفاتورة ${target.invoice.invoiceNo}`
            : target.kind === 'voucher'
            ? `السند ${target.voucher.voucherNo}`
            : `فاتورة الصيانة ${target.repair.ticketNo}`;

        if (cleanedPhone && cleanedPhone.replace(/\D/g, '').length >= 8) {
          const messageOverrides = {
            party: resolvedParty,
            invoices: invoicesWithCurrent,
            vouchers: vouchersWithCurrent,
            includeTotalsSummary: true,
          };
          const msg =
            target.kind === 'invoice'
              ? buildInvoiceWhatsAppMessage(target.invoice, data.settings, messageOverrides)
              : target.kind === 'voucher'
              ? buildVoucherWhatsAppMessage(
                  singleScopedVoucher || target.voucher,
                  data.settings,
                  messageOverrides
                )
              : buildRepairWhatsAppMessage(target.repair, data.settings, messageOverrides);

          const recipientNameForConfirm =
            resolvedParty?.name ||
            (target.kind === 'invoice'
              ? target.invoice.partyName
              : target.kind === 'voucher'
              ? singleScopedVoucher?.partyName || target.voucher.partyName || 'العميل / المستلم'
              : target.repair.customerName);
          const confirmDocId =
            target.kind === 'invoice'
              ? target.invoice.id
              : target.kind === 'voucher'
              ? target.voucher.id
              : target.repair.id;
          const approvedSingle = await requestSendConfirmation({
            channel: target.kind === 'invoice' ? 'whatsapp_image' : 'whatsapp',
            channelLabel:
              target.kind === 'invoice'
                ? 'واتساب (صورة الفاتورة + النص)'
                : 'واتساب بالخلفية',
            title: `هل تريد إرسال ${docLabel} عبر واتساب؟`,
            recipientLabel: recipientNameForConfirm,
            recipientPhone: `+${cleanedPhone}`,
            previewText: msg,
            attachmentLabel: target.kind === 'invoice' ? `صورة ${docLabel}` : undefined,
            isAutomatic: true,
            dedupeKey: `doc_auto_${target.kind}_${confirmDocId}`,
          });
          if (!approvedSingle) {
            return;
          }

          dispatchSystemBarNotification(
            'إرسال واتساب بالخلفية — AMH',
            target.kind === 'invoice'
              ? `جارٍ تجهيز وإرسال صورة الفاتورة الكاملة مع النص التفصيلي لـ ${docLabel}...`
              : `جارٍ الإرسال التلقائي الصامت لـ ${docLabel} عبر واتساب...`,
            { kind: 'info', tag: `amh-wa-doc-${docLabel}`, silent: true }
          );

          let res: { ok: boolean; phone: string; messageId?: string; error?: string };
          let sentWithImage = false;
          if (target.kind === 'invoice') {
            let invoiceBlob: Blob | null = null;
            try {
              const invoiceImg = await Promise.race([
                generateInvoiceImageBlob(
                  target.invoice,
                  data.settings,
                  data.settings.invoiceTemplate,
                  {
                    parties: liveParties,
                    invoices: invoicesWithCurrent,
                    vouchers: vouchersWithCurrent,
                  }
                ),
                new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 12_000)),
              ]);
              invoiceBlob = invoiceImg?.blob || null;
            } catch {
              invoiceBlob = null;
            }
            if (invoiceBlob) {
              res = await sendBackgroundWaImage(
                cleanedPhone,
                invoiceBlob,
                msg,
                data.settings.whatsappCountryCode,
                { skipConfirm: true }
              );
              sentWithImage = res.ok;
              if (!res.ok) {
                // Automatic text fallback when image upload/CDN fails
                res = await sendBackgroundWaMessage(
                  cleanedPhone,
                  msg,
                  data.settings.whatsappCountryCode,
                  { skipConfirm: true }
                );
              }
            } else {
              res = await sendBackgroundWaMessage(
                cleanedPhone,
                msg,
                data.settings.whatsappCountryCode,
                { skipConfirm: true }
              );
            }
          } else {
            res = await sendBackgroundWaMessage(
              cleanedPhone,
              msg,
              data.settings.whatsappCountryCode,
              { skipConfirm: true }
            );
          }

          if (res.ok && res.phone) {
            if (target.kind === 'invoice') {
              await data.markInvoiceWhatsappSent(target.invoice.id, res.phone);
            } else if (target.kind === 'voucher') {
              await data.markVoucherWhatsappSent(target.voucher.id, res.phone);
            } else {
              await data.markRepairWhatsappSent(target.repair.id, res.phone);
            }
            dispatchSystemBarNotification(
              'تم الإرسال عبر واتساب — AMH',
              sentWithImage
                ? `تم إرسال صورة ${docLabel} الكاملة مع النص التفصيلي تلقائياً إلى ${res.phone}`
                : `تم إرسال ${docLabel} تلقائياً إلى ${res.phone}`,
              { kind: 'success', tag: `amh-wa-doc-${docLabel}` }
            );
            return;
          }

          dispatchSystemBarNotification(
            'تعذر الإرسال التلقائي عبر واتساب — AMH',
            res.error || `تعذر إرسال ${docLabel} عبر واتساب بالخلفية — تم فتح نافذة الإرسال اليدوي.`,
            { kind: 'warning', tag: `amh-wa-doc-${docLabel}` }
          );
        } else {
          dispatchSystemBarNotification(
            'لا يوجد رقم هاتف للإرسال التلقائي — AMH',
            `${docLabel}: العميل غير مسجل له رقم هاتف — أدخل الرقم في نافذة الإرسال.`,
            { kind: 'warning', tag: `amh-wa-doc-${docLabel}` }
          );
        }
      }
      setWhatsappTarget(target);
    },
    [data]
  );

  const handleSignOut = async () => {
    onSignedOut();
    try {
      await signOutUser();
    } catch {
      // Already cleared local session
    }
  };

  // Lock background scroll when mobile navigation drawer is open
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen]);

  if (mustShowStaffGate) {
    return (
      <StaffLoginGate
        companyName={data.settings.companyName || 'AMH للمحاسبة'}
        googleEmail={user.email || ''}
        googleUid={user.uid}
        accounts={staffAccounts}
        onUnlocked={(acc) => {
          saveActiveStaffSessionId(user.uid, acc.id);
          setActiveStaffId(acc.id);
          setManualLockRequested(false);
        }}
        onSaveSettings={data.saveSettings}
        onSignOutGoogle={() => void handleSignOut()}
      />
    );
  }

  const shortNavLabel: Record<NavSection, string> = {
    dashboard: 'الرئيسية',
    invoices: 'الفواتير',
    inventory: 'المخزون',
    imeis: 'IMEI',
    maintenance: 'الصيانة',
    installments: 'التقسيط',
    collections: 'الديون',
    parties: 'الحسابات والعملاء',
    statement: 'كشف الحساب',
    accounting: 'السندات والخزينة',
    reports: 'التقارير',
    smart_accountant: 'المحاسب الذكي',
    downloads: 'التطبيقات',
    staff: 'الموظفون',
    settings: 'الإعدادات',
  };

  // Native-Feel Real Mobile Bottom Tabs (4 Core Daily Persistent Tabs + 5th "المزيد" Launcher)
  const mobilePrimaryTabCandidates: {
    id: NavSection;
    label: string;
    ariaLabel: string;
    icon: typeof LayoutDashboard;
  }[] = [
    { id: 'dashboard', label: 'الرئيسية', ariaLabel: 'الرئيسية', icon: LayoutDashboard },
    { id: 'accounting', label: 'السندات', ariaLabel: 'السندات والخزينة', icon: BookOpen },
    { id: 'invoices', label: 'المبيعات', ariaLabel: 'المبيعات والفواتير', icon: FileText },
    { id: 'collections', label: 'الحسابات', ariaLabel: 'الحسابات والديون', icon: BellRing },
  ];
  const mobilePrimaryTabs = mobilePrimaryTabCandidates.filter((t) => allowedNavSet.has(t.id));

  const mobilePrimaryIdSet = new Set(mobilePrimaryTabs.map((t) => t.id));
  const isMobileMoreActive = mobileMenuOpen || !mobilePrimaryIdSet.has(activeNav);

  const isTabMounted = (tabId: NavSection) =>
    activeNav === tabId || mountedPrimaryTabs.includes(tabId);

  // Smooth horizontal RTL swipe gesture between primary mobile tabs (< lg only)
  const handleMainTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
    if (e.touches.length !== 1) return;
    if (
      mobileMenuOpen ||
      previewInvoice ||
      whatsappTarget ||
      autoReminderOpen ||
      groupBotModalOpen ||
      trashModalOpen ||
      selfAuditModalOpen ||
      shortcutsGuideOpen ||
      hardwareScannerOpen ||
      activeBackOverlayCount > 0 ||
      !mobilePrimaryIdSet.has(activeNav)
    ) {
      mainSwipeStartRef.current = null;
      return;
    }

    const target = e.target as HTMLElement | null;
    let blocked = false;
    if (target) {
      if (target.closest('input, textarea, select, [contenteditable="true"], [data-no-tab-swipe]')) {
        blocked = true;
      } else {
        let el: HTMLElement | null = target;
        while (el && el !== e.currentTarget) {
          if (el.scrollWidth > el.clientWidth + 6) {
            const overflowX = window.getComputedStyle(el).overflowX;
            if (overflowX === 'auto' || overflowX === 'scroll') {
              blocked = true;
              break;
            }
          }
          el = el.parentElement;
        }
      }
    }

    const touch = e.touches[0];
    mainSwipeStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
      blocked,
    };
  };

  const handleMainTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = mainSwipeStartRef.current;
    mainSwipeStartRef.current = null;
    if (!start || start.blocked || e.changedTouches.length !== 1) return;

    const dt = Date.now() - start.time;
    if (dt > 450) return;

    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.65) return;

    const currentIdx = mobilePrimaryTabs.findIndex((t) => t.id === activeNav);
    if (currentIdx === -1) return;

    // RTL visual order: tab 0 is rightmost, tab N is leftmost.
    // Swiping right (dx > 0) reveals the next tab on the left (currentIdx + 1);
    // swiping left (dx < 0) reveals the previous tab on the right (currentIdx - 1).
    const nextIdx = dx > 0 ? currentIdx + 1 : currentIdx - 1;
    if (nextIdx < 0 || nextIdx >= mobilePrimaryTabs.length) return;

    setActiveNav(mobilePrimaryTabs[nextIdx].id);
  };

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-clip bg-[#0B0D11] flex flex-col text-[#F8F9FA]" dir="rtl">
      {/* Backdrop for Desktop Slide-Out Menu OR Mobile Native App Launcher Sheet */}
      {mobileMenuOpen && (
        <div
          className="amh-backdrop-fade fixed inset-0 z-40 bg-black/70 backdrop-blur-[2px] no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* DESKTOP ON-DEMAND FULL SLIDE-OUT MENU (lg+) */}
      <aside
        className={`no-print ${
          mobileMenuOpen
            ? 'amh-drawer-right hidden lg:flex fixed inset-y-0 right-0 z-50 w-72 shadow-2xl'
            : 'hidden'
        } h-dvh shrink-0 bg-[#181A1E] text-[#F8F9FA] border-l border-[#D4AF37]/30 flex-col`}
      >
        <div className="px-4 py-3.5 border-b border-[#343842] flex items-center justify-between bg-[#14161A]">
          <button
            type="button"
            onClick={() => {
              setActiveNav('dashboard');
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2.5 text-right whitespace-nowrap shrink-0"
          >
            <div className="w-8 h-8 rounded-lg btn-gold flex items-center justify-center font-mono font-extrabold text-xs tracking-tight shrink-0">
              AMH
            </div>
            <div className="min-w-0">
              <span className="font-display text-xs font-extrabold text-[#ECCB5F] flex items-center gap-1.5 leading-tight">
                <span>عبدالرحمن ظافر للهواتف الذكية</span>
                <span
                  className="px-1.5 py-0.5 rounded bg-[#D9B23B]/20 border border-[#D9B23B]/45 text-[#F4D87B] font-mono text-[9.5px] font-bold leading-none shrink-0"
                  dir="ltr"
                  title="رقم الإصدار الحالي — يرتفع تلقائياً مع كل تحديث"
                >
                  v{displayAppVersion}
                </span>
              </span>
              <span className="text-[10px] text-slate-400 font-medium block truncate">
                {data.settings.companyName || 'النظام المحاسبي السحابي'}
              </span>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="w-10 h-10 flex items-center justify-center text-slate-400 hover:text-[#ECCB5F] rounded-xl touch-manipulation"
            aria-label="إغلاق القائمة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.id;
            const countHint =
              item.id === 'inventory' && lowStockCount > 0
                ? `${lowStockCount}`
                : item.id === 'maintenance' && activeRepairsCount > 0
                ? `${activeRepairsCount}`
                : item.id === 'staff'
                ? `${staffAccounts.length}`
                : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveNav(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition-colors whitespace-nowrap touch-manipulation ${
                  isActive
                    ? 'bg-[#D9B23B]/15 text-[#F4D87B] border border-[#D9B23B]/45'
                    : 'text-[#D5D9E2] hover:bg-white/5 hover:text-white border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#F4D87B]' : 'text-slate-400'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {countHint && (
                  <span className="font-mono-num text-[11px] font-bold text-[#F4D87B]">
                    {countHint}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#343842] bg-[#14161A]">
          <div className="px-2.5 py-2 rounded-xl bg-[#202329] border border-[#343842] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {currentStaff.role === 'manager' ? (
                <ShieldCheck className="w-4 h-4 text-[#D9B23B] shrink-0" />
              ) : (
                <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">{currentStaff.name}</div>
                <div className="text-[10px] text-slate-400 truncate" dir="ltr">
                  {user.email}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              title="تسجيل الخروج"
              className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-white/5 shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* MOBILE NATIVE APP LAUNCHER BOTTOM SHEET (Muhasib Soft Style — < lg ONLY) */}
      {mobileMenuOpen && (
        <div
          className="amh-sheet-up no-print lg:hidden fixed inset-x-0 bottom-0 z-50 amh-mobile-sheet rounded-t-3xl max-h-[84dvh] flex flex-col shadow-2xl overflow-hidden"
          dir="rtl"
        >
          {/* Native Drag Handle + Sheet Header */}
          <div
            onTouchStart={(e) => {
              if (e.touches.length === 1) {
                mobileMenuSwipeStartYRef.current = e.touches[0].clientY;
              }
            }}
            onTouchEnd={(e) => {
              const startY = mobileMenuSwipeStartYRef.current;
              mobileMenuSwipeStartYRef.current = null;
              if (startY !== null && e.changedTouches.length === 1) {
                const deltaY = e.changedTouches[0].clientY - startY;
                if (deltaY > 65) setMobileMenuOpen(false);
              }
            }}
            className="pt-2.5 pb-2 px-4 border-b border-slate-200 shrink-0 touch-pan-y"
          >
            <div className="w-10 h-1 rounded-full bg-slate-400/50 mx-auto mb-2.5" />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl btn-gold flex items-center justify-center font-mono font-extrabold text-xs shrink-0">
                  AMH
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm font-extrabold text-slate-900 flex items-center gap-1.5 truncate">
                    <span>أقسام تطبيق AMH</span>
                    <span
                      className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-mono text-[10px] font-bold leading-none shrink-0"
                      dir="ltr"
                    >
                      v{displayAppVersion}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {currentStaff.name} · {user.email}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"
                aria-label="إغلاق القائمة"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 3-Column Native App Icon Grid */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="grid grid-cols-3 gap-2.5">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeNav === item.id;
                const badge =
                  item.id === 'inventory' && lowStockCount > 0
                    ? lowStockCount
                    : item.id === 'maintenance' && activeRepairsCount > 0
                    ? activeRepairsCount
                    : 0;
                return (
                  <button
                    key={`m-tile-${item.id}`}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`relative min-h-[78px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1.5 text-center transition-colors ${
                      isActive
                        ? 'bg-[#D9B23B]/15 border-[#D9B23B] text-[#D9B23B]'
                        : 'bg-slate-50 border-slate-200 text-slate-800 active:bg-slate-100'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                        isActive ? 'btn-gold' : 'bg-white border border-slate-200 text-[#D9B23B]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[11px] font-extrabold leading-tight line-clamp-1">
                      {shortNavLabel[item.id] || item.label}
                    </span>
                    {badge > 0 && (
                      <span className="absolute top-1.5 left-1.5 min-w-[18px] h-[18px] px-1 rounded-full btn-gold font-mono-num text-[10px] flex items-center justify-center">
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Mobile Quick System Controls */}
            <div className="pt-2 border-t border-slate-200 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={toggleThemeMode}
                className="min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                {themeMode === 'dark-gold' ? (
                  <>
                    <Sun className="w-4 h-4 text-[#D9B23B]" />
                    <span>مظهر فاتح ذهبي</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-4 h-4 text-[#D9B23B]" />
                    <span>مظهر رمادي ذهبي</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={cycleUiScaleMode}
                className="min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <span>
                  حجم: {uiScaleMode === 'compact' ? 'مدمج' : uiScaleMode === 'normal' ? 'متوازن' : 'كبير'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleDirectBixolonTestPrint();
                }}
                className="min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Printer className="w-4 h-4 text-[#D9B23B]" />
                <span>طباعة بكسولون</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setManualLockRequested(true);
                }}
                className="min-h-[42px] px-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Lock className="w-4 h-4 text-slate-500" />
                <span>قفل / تبديل مستخدم</span>
              </button>
              <button
                type="button"
                disabled={dailyBackup.runningBackup || dailyBackup.restoring}
                onClick={async () => {
                  const res = await dailyBackup.uploadBackupToGoogleAccountNow();
                  if (res.needsAuth) {
                    setMobileMenuOpen(false);
                    setReconnectingCloud(true);
                    void onReconnectCloud().finally(() => setReconnectingCloud(false));
                  }
                }}
                className="col-span-2 min-h-[44px] px-3 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <CloudUpload className={`w-4 h-4 ${dailyBackup.runningBackup ? 'animate-bounce' : ''}`} />
                <span>
                  {dailyBackup.runningBackup
                    ? 'جارٍ رفع النسخة إلى حساب جوجل...'
                    : 'رفع نسخة احتياطية إلى حساب جوجل'}
                </span>
              </button>
              {dailyBackup.backupUploadProgress && (
                <div className="col-span-2 px-3 py-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 text-[11px] space-y-1.5">
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span className="truncate">{dailyBackup.backupUploadProgress.currentStageLabel}</span>
                    <span className="font-mono-num shrink-0" dir="ltr">
                      {Math.round(dailyBackup.backupUploadProgress.percent)}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-white border border-sky-100 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        dailyBackup.backupUploadProgress.status === 'error'
                          ? 'bg-rose-600'
                          : dailyBackup.backupUploadProgress.status === 'done'
                          ? 'bg-emerald-600'
                          : 'bg-sky-600'
                      }`}
                      style={{
                        width: `${Math.max(
                          dailyBackup.backupUploadProgress.active ? 5 : 0,
                          Math.min(100, Math.round(dailyBackup.backupUploadProgress.percent))
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              {dailyBackup.statusMessage && (
                <div className="col-span-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold leading-relaxed">
                  {dailyBackup.statusMessage}
                </div>
              )}
              {dailyBackup.errorMessage && (
                <div className="col-span-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold leading-relaxed">
                  {dailyBackup.errorMessage}
                </div>
              )}
              {!bgWaStatus.connected && (
                <button
                  type="button"
                  disabled={reconnectingWa}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void handleQuickReconnectWhatsApp();
                  }}
                  className="col-span-2 min-h-[42px] px-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{reconnectingWa ? 'جارٍ ربط واتساب...' : 'إعادة ربط واتساب بالخلفية'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignOut();
                }}
                className="col-span-2 min-h-[42px] px-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج من الحساب السحابي</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MOBILE NATIVE APP TOP BAR (< lg ONLY — Clean, Compact Muhasib Soft Bar)
          ===================================================================== */}
      <header className="no-print lg:hidden sticky top-0 z-30 h-14 px-2.5 sm:px-3 amh-top-header border-b flex items-center justify-between gap-2 w-full max-w-full">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {activeBackOverlayCount > 0 ||
          navHistory.length > 0 ||
          (activeNav !== 'collections' && activeNav !== 'dashboard') ? (
            <button
              type="button"
              onClick={() => performAppBack('ui_button')}
              className="w-10 h-10 rounded-xl amh-header-btn border flex items-center justify-center shrink-0 active:scale-95 transition-transform touch-manipulation"
              aria-label="رجوع للشاشة السابقة"
              title="رجوع للشاشة السابقة"
            >
              <ArrowRight className="w-4 h-4 amh-gold-ink" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="w-10 h-10 rounded-xl btn-gold flex items-center justify-center font-mono font-extrabold text-xs shrink-0 touch-manipulation"
              aria-label="القائمة الرئيسية AMH"
            >
              AMH
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="font-display text-[15px] sm:text-sm font-extrabold amh-gold-ink whitespace-nowrap truncate leading-tight">
              {activeNavLabel}
            </div>
            <div className="hidden sm:flex text-[10px] opacity-75 items-center gap-1.5 truncate leading-tight mt-0.5">
              <span className="truncate">{data.settings.companyName || 'AMH السحابي'}</span>
              <span
                className="amh-version-badge px-1.5 py-px rounded-md font-mono text-[9.5px] font-bold leading-none shrink-0"
                dir="ltr"
              >
                v{displayAppVersion}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <NotificationBarWidget
            dueDebtorsCount={dueDebtors.length}
            allDebtorsCount={allDebtors.length}
            overdueInstallmentsCount={overdueInstallmentsCount}
            lowStockCount={lowStockCount}
            readyRepairsCount={readyRepairsCount}
            scheduler={autoTextScheduler}
            onNavigate={(nav) => {
              if (allowedNavSet.has(nav)) setActiveNav(nav);
            }}
            onOpenDueReminders={() => {
              if (dueDebtors.length > 0 || allDebtors.length > 0) {
                setAutoReminderOpen(true);
              } else if (allowedNavSet.has('collections')) {
                setActiveNav('collections');
              }
            }}
            onSendReminderAllNow={handleSendAllRemindersToBar}
          />

          {firebaseAuthChecked && !data.syncState.isCloudAuthenticated && data.syncState.isOnline && (
            <button
              type="button"
              disabled={reconnectingCloud}
              onClick={() => {
                setReconnectingCloud(true);
                void onReconnectCloud().finally(() => setReconnectingCloud(false));
              }}
              className="h-8 px-2 text-[11px] font-bold border rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 bg-amber-500/15 border-[#D9B23B] text-amber-700"
              title="ربط السحابة للمزامنة بين الهاتف والكمبيوتر"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${reconnectingCloud ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{reconnectingCloud ? 'ربط...' : 'ربط السحابة'}</span>
            </button>
          )}
          <SyncStatusWidget
            compact
            userEmail={user.email || ''}
            workspaceUid={user.uid}
            currentPlatform={data.syncState.currentDevice.platform}
            syncState={data.syncState}
            onTriggerSyncNow={() =>
              data.triggerManualSyncNow().then(() => data.runNumberConflictCheck())
            }
            onPushLocalDataNow={data.pushLocalDataToCloudNow}
            onWipePhoneAndPullFromPc={data.wipePhoneAndPullFromComputerOnly}
            onUploadBackupToGoogle={dailyBackup.uploadBackupToGoogleAccountNow}
            backupUploadProgress={dailyBackup.backupUploadProgress}
            onDismissBackupProgress={dailyBackup.dismissBackupUploadProgress}
            latestPhoneCloudBackup={
              dailyBackup.cloudBackups.find((m) => m.platform === 'apk') ||
              dailyBackup.cloudBackups[0] ||
              null
            }
            latestAnyCloudBackup={dailyBackup.cloudBackups[0] || null}
            onRestoreCloudBackup={dailyBackup.restoreFromCloud}
            restoringBackup={dailyBackup.restoring}
            onReconnectCloud={onReconnectCloud}
            onForceFullCloudRecovery={data.forceFullCloudRecovery}
            onAdoptOtherLocalData={data.adoptOtherLocalOwnerData}
            onOpenBackups={
              allowedNavSet.has('settings') ? () => setActiveNav('settings') : undefined
            }
            onDismissToast={data.dismissSyncToast}
            onExportEmergencyBackup={dailyBackup.exportCurrentToFile}
          />

          <button
            type="button"
            onClick={() => {
              setHardwareScannerInit(null);
              setHardwareScannerOpen(true);
            }}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl amh-header-btn border flex items-center justify-center shrink-0 touch-manipulation"
            title="قارئ الباركود"
            aria-label="قارئ الباركود"
          >
            <ScanBarcode className="w-4 h-4 amh-gold-ink" />
          </button>
        </div>
      </header>

      {/* =====================================================================
          DESKTOP PRECISION-WEIGHTED COMPUTER HEADER (lg+ ONLY)
          ===================================================================== */}
      <header className="no-print hidden lg:block sticky top-0 z-30 amh-top-header border-b w-full max-w-full">
        {/* Tier 1: Balanced Computer Navigation, Quick Search & Utilities */}
        <div
          onMouseDown={startDesktopWindowDrag}
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement | null;
            if (!target?.closest('button, a, input, select, textarea, [data-no-drag]')) {
              toggleDesktopWindowMaximize();
            }
          }}
          className="h-[52px] px-3 flex items-center justify-between gap-2.5"
        >
          {/* Right: Back + Sidebar Toggle + Brand + Active Screen + Sleek Ctrl+K Search */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {(() => {
              const canDesktopBack =
                activeBackOverlayCount > 0 || navHistory.length > 0 || activeNav !== 'dashboard';
              return (
                <button
                  type="button"
                  disabled={!canDesktopBack}
                  onClick={() => performAppBack('ui_button')}
                  className={`h-8 px-2.5 amh-header-btn border rounded-lg inline-flex items-center gap-1.5 text-xs font-extrabold shrink-0 transition-opacity ${
                    canDesktopBack ? 'hover:border-[#D4AF37]/70' : 'opacity-45 cursor-not-allowed'
                  }`}
                  title={
                    canDesktopBack
                      ? 'رجوع إلى الجهة السابقة (Alt+→)'
                      : 'أنت الآن في الواجهة الرئيسية'
                  }
                >
                  <ArrowRight className="w-3.5 h-3.5 amh-gold-ink shrink-0" />
                  <span>رجوع</span>
                </button>
              );
            })()}

            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              className="h-8 w-8 amh-header-btn border rounded-lg inline-flex items-center justify-center shrink-0"
              title={sidebarCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
              aria-label={sidebarCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            >
              {sidebarCollapsed ? (
                <PanelRightOpen className="w-4 h-4 amh-gold-ink" />
              ) : (
                <PanelRightClose className="w-4 h-4 amh-gold-ink" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('dashboard')}
              className="h-8 inline-flex items-center gap-2 px-2 rounded-lg amh-header-btn border shrink-0"
              title="AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها"
            >
              <span className="px-1.5 py-0.5 rounded btn-gold font-mono font-extrabold text-[10px] leading-none">
                AMH
              </span>
              <span className="font-display text-xs font-extrabold amh-gold-ink whitespace-nowrap hidden xl:inline">
                عبدالرحمن ظافر للهواتف
              </span>
              <span
                className="amh-version-badge px-1.5 py-0.5 rounded font-mono text-[10px] font-bold leading-none shrink-0"
                dir="ltr"
                title="إصدار النظام الحالي"
              >
                v{displayAppVersion}
              </span>
            </button>

            <div className="w-px h-4 amh-header-divider mx-0.5 shrink-0" />

            <div className="hidden xl:inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-[#D4AF37]/10 border border-[#D4AF37]/30 text-xs font-extrabold amh-gold-ink whitespace-nowrap shrink-0">
              <span>{activeNavLabel}</span>
            </div>

            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="flex-1 max-w-xs h-8 px-2.5 rounded-lg amh-header-btn border flex items-center justify-between gap-2 text-xs hover:border-[#D4AF37]/60 min-w-0"
              title="لوحة الأوامر والبحث السريع (Ctrl+K)"
            >
              <span className="flex items-center gap-2 min-w-0 text-slate-400 truncate">
                <Search className="w-3.5 h-3.5 amh-gold-ink shrink-0" />
                <span className="truncate font-semibold">بحث سريع في النظام أو الحسابات...</span>
              </span>
              <kbd
                className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.1] amh-gold-ink shrink-0"
                dir="ltr"
              >
                Ctrl+K
              </kbd>
            </button>
          </div>

          {/* Left: Precision-Grouped Desktop Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <NotificationBarWidget
              dueDebtorsCount={dueDebtors.length}
              allDebtorsCount={allDebtors.length}
              overdueInstallmentsCount={overdueInstallmentsCount}
              lowStockCount={lowStockCount}
              readyRepairsCount={readyRepairsCount}
              scheduler={autoTextScheduler}
              onNavigate={(nav) => {
                if (allowedNavSet.has(nav)) setActiveNav(nav);
              }}
              onOpenDueReminders={() => {
                if (dueDebtors.length > 0 || allDebtors.length > 0) {
                  setAutoReminderOpen(true);
                } else if (allowedNavSet.has('collections')) {
                  setActiveNav('collections');
                }
              }}
              onSendReminderAllNow={handleSendAllRemindersToBar}
            />

            {firebaseAuthChecked && !data.syncState.isCloudAuthenticated && data.syncState.isOnline && (
              <button
                type="button"
                disabled={reconnectingCloud}
                onClick={() => {
                  setReconnectingCloud(true);
                  void onReconnectCloud().finally(() => setReconnectingCloud(false));
                }}
                className="h-8 px-2.5 text-xs font-bold border rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 bg-amber-500/15 border-[#D9B23B] text-amber-700 hover:bg-amber-500/25"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${reconnectingCloud ? 'animate-spin' : ''}`} />
                <span>{reconnectingCloud ? 'جارٍ الربط...' : 'ربط السحابة'}</span>
              </button>
            )}
            <SyncStatusWidget
              userEmail={user.email || ''}
              workspaceUid={user.uid}
              currentPlatform={data.syncState.currentDevice.platform}
              syncState={data.syncState}
              onTriggerSyncNow={() =>
                data.triggerManualSyncNow().then(() => data.runNumberConflictCheck())
              }
              onPushLocalDataNow={data.pushLocalDataToCloudNow}
              onWipePhoneAndPullFromPc={data.wipePhoneAndPullFromComputerOnly}
              onUploadBackupToGoogle={dailyBackup.uploadBackupToGoogleAccountNow}
              backupUploadProgress={dailyBackup.backupUploadProgress}
              onDismissBackupProgress={dailyBackup.dismissBackupUploadProgress}
              latestPhoneCloudBackup={
                dailyBackup.cloudBackups.find((m) => m.platform === 'apk') || null
              }
              latestAnyCloudBackup={dailyBackup.cloudBackups[0] || null}
              onRestoreCloudBackup={dailyBackup.restoreFromCloud}
              restoringBackup={dailyBackup.restoring}
              onReconnectCloud={onReconnectCloud}
              onForceFullCloudRecovery={data.forceFullCloudRecovery}
              onAdoptOtherLocalData={data.adoptOtherLocalOwnerData}
              onOpenBackups={
                allowedNavSet.has('settings') ? () => setActiveNav('settings') : undefined
              }
              onDismissToast={data.dismissSyncToast}
              onExportEmergencyBackup={dailyBackup.exportCurrentToFile}
            />

            {!bgWaStatus.connected && (
              <button
                type="button"
                disabled={reconnectingWa}
                onClick={() => void handleQuickReconnectWhatsApp()}
                className="h-8 px-2.5 text-xs font-bold border rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 amh-wa-warn-btn disabled:opacity-60"
                title="إعادة ربط واتساب بالخلفية"
              >
                {reconnectingWa ? (
                  <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden 2xl:inline">واتساب</span>
              </button>
            )}

            <div className="w-px h-4 amh-header-divider mx-0.5 shrink-0 hidden xl:block" />

            <button
              type="button"
              onClick={toggleThemeMode}
              className="h-8 w-8 border rounded-lg inline-flex items-center justify-center shrink-0 amh-header-btn"
              title={themeMode === 'dark-gold' ? 'تبديل إلى المظهر الفاتح الذهبي' : 'تبديل إلى المظهر الداكن الذهبي'}
              aria-label={themeMode === 'dark-gold' ? 'تبديل إلى المظهر الفاتح الذهبي' : 'تبديل إلى المظهر الداكن الذهبي'}
            >
              {themeMode === 'dark-gold' ? (
                <Sun className="w-3.5 h-3.5 amh-gold-ink" />
              ) : (
                <Moon className="w-3.5 h-3.5 amh-gold-ink" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleDirectBixolonTestPrint()}
              className="h-8 w-8 border rounded-lg inline-flex items-center justify-center shrink-0 amh-header-btn"
              title="اختبار طابعة بكسولون الحرارية"
              aria-label="اختبار طابعة بكسولون الحرارية"
            >
              <Printer className="w-3.5 h-3.5 amh-gold-ink" />
            </button>

            {allowedNavSet.has('reports') && (
              <button
                type="button"
                onClick={() => {
                  setActiveNav('reports');
                  setQuickDailyReportNonce(Date.now());
                }}
                className="hidden xl:inline-flex h-8 px-2.5 text-[11px] font-bold border rounded-lg items-center gap-1 whitespace-nowrap shrink-0 amh-header-btn"
                title="التقرير اليومي الشامل PDF"
              >
                <FileText className="w-3.5 h-3.5 amh-gold-ink" />
                <span>تقرير اليوم</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setCashboxCloseOpen(true)}
              className="hidden xl:inline-flex h-8 px-2 text-[11px] font-bold border rounded-lg items-center gap-1 whitespace-nowrap shrink-0 amh-header-btn"
              title="إقفال الصندوق اليومي السريع (مطابقة الدرج)"
            >
              <Wallet className="w-3.5 h-3.5 text-[#ECCB5F]" />
              <span className="hidden 2xl:inline">إقفال الصندوق</span>
            </button>

            <button
              type="button"
              onClick={() => setSelfAuditModalOpen(true)}
              className={`hidden xl:inline-flex h-8 px-2 text-[11px] font-bold border rounded-lg items-center gap-1 whitespace-nowrap shrink-0 ${
                selfAuditReport.criticalCount + selfAuditReport.warningCount > 0
                  ? 'bg-amber-500/15 border-amber-400/60 text-amber-300 hover:bg-amber-500/25'
                  : 'amh-header-btn'
              }`}
              title="مدقق المطابقة الذاتي اليومي للأرصدة والصناديق والمخزون"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#ECCB5F]" />
              <span className="hidden 2xl:inline">المطابقة</span>
              {selfAuditReport.criticalCount + selfAuditReport.warningCount > 0 && (
                <span className="px-1 rounded bg-amber-500 text-slate-950 font-mono-num text-[10px] font-extrabold">
                  {selfAuditReport.criticalCount + selfAuditReport.warningCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTrashModalOpen(true)}
              className="hidden xl:inline-flex h-8 px-2 text-[11px] font-bold border rounded-lg items-center gap-1 whitespace-nowrap shrink-0 amh-header-btn"
              title="سلة المحذوفات (استرجاع خلال 30 يوماً)"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
              {data.trashItems.length > 0 && (
                <span className="px-1 rounded bg-rose-500/25 text-rose-200 font-mono-num text-[10px] font-extrabold">
                  {data.trashItems.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setHardwareScannerInit(null);
                setHardwareScannerOpen(true);
              }}
              className="h-8 w-8 border rounded-lg inline-flex items-center justify-center shrink-0 amh-header-btn"
              title="قارئ الباركود"
            >
              <ScanBarcode className="w-3.5 h-3.5 text-[#ECCB5F]" />
            </button>

            <button
              type="button"
              onClick={() => setManualLockRequested(true)}
              className="h-8 px-2.5 text-[11px] font-bold border rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 amh-header-btn"
              title="تبديل المستخدم أو قفل الشاشة"
            >
              {currentStaff.role === 'manager' ? (
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#ECCB5F]" />
              ) : (
                <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="max-w-[72px] truncate hidden xl:inline">{currentStaff.name}</span>
              <Lock className="w-3 h-3 shrink-0 opacity-70" />
            </button>

            {allowedNavSet.has('downloads') && (
              <div className="hidden 2xl:block">
                <PWAInstallButton
                  compact
                  onOpenDownloadsCenter={() => setActiveNav('downloads')}
                />
              </div>
            )}

            {allowedNavSet.has('invoices') && (
              <button
                type="button"
                onClick={() => triggerCrystalAction('new_sale')}
                className="h-8 px-3 text-xs btn-gold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs"
                title="فاتورة مبيعات جديدة (F2)"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>فاتورة F2</span>
              </button>
            )}

            <DesktopWindowControls />
          </div>
        </div>

        {/* Tier 2: Executive Computer-Only F1–F12 Shortcut Tabs */}
        <div className="h-[36px] px-3 amh-shortcut-strip border-t flex items-center gap-1 overflow-x-auto no-scrollbar text-[11px]">
          {(
            [
              { key: 'F1', label: 'الاختصارات', action: 'shortcuts_help' as const, nav: null },
              { key: 'F2', label: 'مبيعات', action: 'new_sale' as const, nav: 'invoices' as const },
              { key: 'F3', label: 'مشتريات', action: 'new_purchase' as const, nav: null },
              { key: 'F4', label: 'مرتجع بيع', action: 'new_sale_return' as const, nav: null },
              { key: 'F5', label: 'مرتجع شراء', action: 'new_purchase_return' as const, nav: null },
              { key: 'F6', label: 'صيانة', action: 'new_repair' as const, nav: 'maintenance' as const },
              { key: 'F7', label: 'الديون', action: 'open_collections' as const, nav: 'collections' as const },
              { key: 'F8', label: 'كشف حساب', action: 'open_statement' as const, nav: 'statement' as const },
              { key: 'F9', label: 'سند قبض', action: 'new_receipt' as const, nav: 'accounting' as const },
              { key: 'F10', label: 'سند صرف', action: 'new_payment' as const, nav: null },
              {
                key: 'F11',
                label:
                  activeNav === 'invoices' || activeNav === 'accounting'
                    ? 'حفظ وطباعة'
                    : 'عميل جديد',
                action: 'new_party' as const,
                nav: null,
              },
              { key: 'F12', label: 'المخزون', action: 'open_inventory' as const, nav: 'inventory' as const },
            ] as const
          ).map((sc) => {
            const isTabActive = sc.nav !== null && activeNav === sc.nav;
            return (
              <button
                key={sc.key}
                type="button"
                aria-current={isTabActive ? 'page' : undefined}
                onClick={() => {
                  if (
                    sc.key === 'F11' &&
                    (activeNav === 'invoices' || activeNav === 'accounting')
                  ) {
                    window.dispatchEvent(
                      new KeyboardEvent('keydown', {
                        key: 'F11',
                        code: 'F11',
                        bubbles: true,
                        cancelable: true,
                      })
                    );
                    return;
                  }
                  triggerCrystalAction(sc.action);
                }}
                className={`h-[26px] px-2 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 amh-shortcut-tab ${
                  isTabActive ? 'amh-shortcut-tab-active font-extrabold' : 'font-semibold'
                }`}
                title={`اختصار ${sc.key}: ${sc.label}`}
              >
                <span className="amh-shortcut-key px-1 py-[1px] rounded font-mono text-[9.5px] font-extrabold leading-none">
                  {sc.key}
                </span>
                <span>{sc.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* BODY: COLLAPSIBLE LUXURY RIGHT SIDEBAR + FULL-WIDTH WORKSPACE */}
      <div className="flex-1 min-h-0 flex w-full max-w-full bg-[#0B0D11]">
        {/* Collapsible Luxury Desktop Sidebar (الشريط الجانبي الذكي — Desktop lg+ ONLY) */}
        <aside
          className={`no-print hidden lg:flex flex-col shrink-0 bg-[#12161F] border-l border-white/[0.07] select-none transition-[width] duration-200 ease-out sticky top-[89px] h-[calc(100dvh-117px)] ${
            sidebarCollapsed ? 'w-[64px]' : 'w-[228px]'
          }`}
        >
          {!sidebarCollapsed && (
            <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-extrabold text-[#E5C158] tracking-wide truncate inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF37]" />
                الأقسام والوحدات
              </span>
              <span className="text-[9.5px] font-mono-num font-bold text-slate-400">
                {visibleNavItems.length}
              </span>
            </div>
          )}

          <nav className="flex-1 overflow-y-auto px-2 py-2 space-y-2.5 no-scrollbar" aria-label="القائمة الرئيسية">
            {DESKTOP_SIDEBAR_GROUPS.map((group) => {
              const groupItems = group.ids
                .map((id) => visibleNavItems.find((n) => n.id === id))
                .filter((x): x is (typeof visibleNavItems)[number] => Boolean(x));
              if (groupItems.length === 0) return null;

              return (
                <div key={group.title} className="space-y-0.5">
                  {!sidebarCollapsed ? (
                    <div className="px-2.5 pt-1 pb-1 text-[10px] font-bold text-slate-400/75 tracking-wide">
                      {group.title}
                    </div>
                  ) : (
                    <div className="mx-3 my-1.5 h-px bg-white/[0.07]" />
                  )}

                  {groupItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeNav === item.id;
                    const badgeCount =
                      item.id === 'inventory' && lowStockCount > 0
                        ? lowStockCount
                        : item.id === 'maintenance' && activeRepairsCount > 0
                        ? activeRepairsCount
                        : item.id === 'collections' && dueDebtors.length > 0
                        ? dueDebtors.length
                        : null;

                    return (
                      <button
                        key={`side-${item.id}`}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => setActiveNav(item.id)}
                        title={item.label}
                        className={`group relative w-full h-9.5 rounded-xl flex items-center ${
                          sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-2.5'
                        } text-xs font-bold border transition-all duration-150 ${
                          isActive
                            ? 'bg-[#D4AF37]/14 border-[#D4AF37]/40 text-[#E5C158] shadow-[0_0_16px_-6px_rgba(212,175,55,0.45)]'
                            : 'border-transparent text-[#D5D9E2] hover:bg-white/[0.045] hover:border-white/[0.06] hover:text-white'
                        }`}
                      >
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute right-0 inset-y-1.5 w-[3px] rounded-l-full bg-[#D4AF37]"
                          />
                        )}
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 transition-colors ${
                              isActive
                                ? 'text-[#E5C158]'
                                : 'text-slate-400 group-hover:text-[#E5C158]'
                            }`}
                          />
                          {!sidebarCollapsed && (
                            <span className="truncate">{shortNavLabel[item.id] || item.label}</span>
                          )}
                        </span>
                        {badgeCount !== null &&
                          (sidebarCollapsed ? (
                            <span className="absolute -top-1 -left-1 min-w-[16px] h-[16px] px-0.5 rounded-full btn-gold text-[9px] font-mono-num font-extrabold flex items-center justify-center">
                              {badgeCount}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded-md bg-[#D4AF37]/18 border border-[#D4AF37]/35 text-[#E5C158] font-mono-num text-[10px] font-extrabold leading-none shrink-0">
                              {badgeCount}
                            </span>
                          ))}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="p-2 border-t border-white/[0.07] bg-[#0B0D11]/60">
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                title="تسجيل الخروج"
                className="w-full h-9 rounded-xl flex items-center justify-center amh-header-btn text-rose-400 hover:border-rose-500/60"
              >
                <LogOut className="w-4 h-4" />
              </button>
            ) : (
              <div className="px-2 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold text-[#F8F9FA] truncate">
                    {currentStaff.name}
                  </div>
                  <div className="text-[9.5px] text-slate-400 truncate" dir="ltr">
                    {user.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  title="تسجيل الخروج"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-white/[0.06] shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Sleek Auto-Hiding Vertical Side Scroll Progress Bar (بروقرس بار عمودي مخفي وأنيق) */}
        <SideScrollProgressBar />

        {/* Main Workspace Viewport (Extra safe-area bottom padding on mobile for Persistent Bottom Tab Bar) */}
        <main
          className="flex-1 min-w-0 w-full p-3 pl-5 sm:p-4 sm:pl-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] lg:pb-5"
          onTouchStart={handleMainTouchStart}
          onTouchEnd={handleMainTouchEnd}
        >
          <ErrorBoundary inline resetKey={activeNav}>
            {phoneReadOnly && (
              <div className="no-print mb-3 px-3 py-2 rounded-xl bg-amber-950/85 border border-[#D9B23B]/50 text-[#F4D87B] text-xs font-bold flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 shrink-0 text-[#F4D87B]" />
                  <span className="truncate">
                    وضع العرض فقط على الهاتف — جلب البيانات فقط (بدون إضافة أو تعديل)
                  </span>
                </div>
                <button
                  type="button"
                  disabled={phoneRefreshing}
                  onClick={() => {
                    setPhoneRefreshing(true);
                    void data
                      .triggerManualSyncNow()
                      .finally(() => setPhoneRefreshing(false));
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#D9B23B]/20 hover:bg-[#D9B23B]/30 border border-[#D9B23B]/50 text-[#F4D87B] text-[11px] font-bold inline-flex items-center gap-1 shrink-0 whitespace-nowrap disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${phoneRefreshing ? 'animate-spin' : ''}`} />
                  <span>{phoneRefreshing ? 'جارٍ الجلب...' : 'تحديث'}</span>
                </button>
              </div>
            )}
            <div className="w-full">
              <Suspense
                fallback={
                  <div className="space-y-4 py-2" aria-label={`جارٍ فتح ${activeNavLabel}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="h-7 w-48 rounded-xl amh-skeleton" />
                      <div className="h-7 w-32 rounded-xl amh-skeleton" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="h-24 rounded-2xl amh-skeleton border border-white/[0.06]" />
                      <div className="h-24 rounded-2xl amh-skeleton border border-white/[0.06]" />
                      <div className="h-24 rounded-2xl amh-skeleton border border-white/[0.06]" />
                      <div className="h-24 rounded-2xl amh-skeleton border border-white/[0.06]" />
                    </div>
                    <div className="h-64 rounded-2xl amh-skeleton border border-white/[0.06]" />
                  </div>
                }
              >
              {/* Persistent Primary Tab 1: الرئيسية */}
              {isTabMounted('dashboard') && (
                <div
                  className={activeNav === 'dashboard' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'dashboard'}
                >
                  <ErrorBoundary inline sectionLabel="الرئيسية" resetKey={activeNav}>
                  <KeepAliveTab active={activeNav === 'dashboard'}>
                    <DashboardView
                      accounts={data.accounts}
                      parties={data.parties}
                      products={data.products}
                      imeis={data.imeis}
                      invoices={data.invoices}
                      repairs={data.repairs}
                      installments={data.installments}
                      vouchers={data.vouchers}
                      settings={data.settings}
                      seeding={data.seeding}
                      onSeedDemo={data.runSeedDemo}
                      onSeedAccountsOnly={data.runSeedAccountsOnly}
                      onNavigate={setActiveNav}
                      onQuickAction={triggerCrystalAction}
                      onQuickReorder={handleQuickReorder}
                      onPreviewInvoice={setPreviewInvoice}
                      canViewCostAndProfit={activeStaffPermissions.canViewCostAndProfit}
                      canAccessReports={allowedNavSet.has('reports')}
                    />
                  </KeepAliveTab>
                  </ErrorBoundary>
                </div>
              )}

              {activeNav === 'smart_accountant' && (
                <div className="amh-tab-reveal">
                <ErrorBoundary inline sectionLabel="المحاسب الذكي" resetKey={activeNav}>
                <SmartAccountantView
                  accounts={data.accounts}
                  parties={data.parties}
                  products={data.products}
                  imeis={data.imeis}
                  invoices={data.invoices}
                  repairs={data.repairs}
                  installments={data.installments}
                  vouchers={data.vouchers}
                  settings={data.settings}
                  operatorName={activeOperatorName}
                  isManager={currentStaff.role === 'manager'}
                  staffPermissions={activeStaffPermissions}
                  isOnline={data.syncState.isOnline}
                  onNavigate={setActiveNav}
                  onOpenVouchersList={() => {
                    setQuickAccountingAction({ kind: 'vouchers_list', nonce: Date.now() });
                    setActiveNav('accounting');
                  }}
                  onCreateRepair={data.createRepairCard}
                  onUpdateRepair={data.updateRepairCard}
                  onCreateInvoice={data.createInvoiceWithPosting}
                  onCreateVoucher={data.createManualVoucher}
                  onCreateParty={data.createParty}
                  onUpdateParty={data.updateParty}
                  onCreateProduct={data.createProduct}
                  onUpdateProduct={data.updateProduct}
                  onCreateInstallment={data.createInstallmentContract}
                  onPayInstallment={data.payInstallmentItem}
                  onAddImei={data.addImeiRecord}
                  onPreviewInvoice={setPreviewInvoice}
                  onWhatsAppInvoice={(invoice, autoTriggered) =>
                    handleWhatsAppDispatchRequest({
                      kind: 'invoice',
                      invoice,
                      autoTriggered,
                    })
                  }
                  onWhatsAppVoucher={(voucher, autoTriggered) =>
                    handleWhatsAppDispatchRequest({
                      kind: 'voucher',
                      voucher,
                      autoTriggered,
                    })
                  }
                  onSaveWhatsappGroupBot={(whatsappGroupBot) =>
                    data.saveSettings({ whatsappGroupBot })
                  }
                />
                </ErrorBoundary>
                </div>
              )}

              {/* Persistent Primary Tab 3: الفواتير */}
              {isTabMounted('invoices') && (
                <div
                  className={activeNav === 'invoices' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'invoices'}
                >
                  <ErrorBoundary inline sectionLabel="الفواتير والمبيعات" resetKey={activeNav}>
                  <KeepAliveTab active={activeNav === 'invoices'}>
                    <InvoicesView
                      invoices={data.invoices}
                      quotations={data.quotations}
                      products={data.products}
                      parties={data.parties}
                      accounts={data.accounts}
                      vouchers={data.vouchers}
                      imeis={data.imeis}
                      settings={data.settings}
                      staffPermissions={activeStaffPermissions}
                      prefillPurchaseProduct={reorderProduct}
                      onClearPrefill={() => setReorderProduct(null)}
                      onCreateInvoice={data.createInvoiceWithPosting}
                      onUpdateInvoice={data.updateInvoiceWithPosting}
                      onDeleteInvoice={data.deleteInvoiceWithReversal}
                      onCreateQuotation={data.createQuotation}
                      onUpdateQuotationStatus={data.updateQuotationStatus}
                      onDeleteQuotation={data.deleteQuotation}
                      onQuickCreateParty={data.createParty}
                      onUpdateParty={data.updateParty}
                      onQuickCreateProduct={data.createProduct}
                      onUpdateProduct={data.updateProduct}
                      onPreviewInvoice={(inv) => {
                        setPreviewInvoiceAutoPrint(false);
                        setPreviewInvoice(inv);
                      }}
                      onPrintInvoiceDirect={(inv) => {
                        const remAccountLabel = formatInvoiceRemainingAccountBalanceLabel(
                          inv,
                          data.parties,
                          data.invoices,
                          data.vouchers,
                          data.settings
                        );
                        void printInvoiceThermalBixolon(inv, data.settings, {
                          remainingAccountBalanceText: remAccountLabel,
                        })
                          .then((res) => {
                            dispatchSystemBarNotification(
                              `طباعة الفاتورة ${inv.invoiceNo}`,
                              res?.modeUsed === 'auto_driver'
                                ? 'تم الإرسال إلى الطابعة الحرارية بصفحة واحدة — فعّل AMH-Direct-Print.bat للطباعة الصامتة بدون نافذة.'
                                : res?.message || 'تم إرسال الفاتورة إلى الطابعة الحرارية بنجاح.',
                              {
                                kind: !res.ok
                                  ? 'warning'
                                  : res.modeUsed === 'auto_driver'
                                  ? 'info'
                                  : 'success',
                              }
                            );
                          })
                          .catch((err) => {
                            dispatchSystemBarNotification(
                              `تعذر طباعة الفاتورة ${inv.invoiceNo}`,
                              err instanceof Error
                                ? err.message
                                : 'حدث خطأ أثناء إرسال الفاتورة للطباعة المباشرة.',
                              { kind: 'error' }
                            );
                          });
                      }}
                      onWhatsAppInvoice={(invoice, autoTriggered) => {
                        void handleWhatsAppDispatchRequest({
                          kind: 'invoice',
                          invoice,
                          autoTriggered,
                        });
                      }}
                      onSaveSettings={data.saveSettings}
                      quickAction={quickInvoiceAction}
                      openInvoiceAction={openInvoiceEditAction}
                      scannedBarcodeAction={scannedInvoiceAction}
                    />
                  </KeepAliveTab>
                  </ErrorBoundary>
                </div>
              )}

              {isTabMounted('inventory') && (
                <div
                  className={activeNav === 'inventory' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'inventory'}
                >
                <ErrorBoundary inline sectionLabel="المخزون" resetKey={activeNav}>
                <KeepAliveTab active={activeNav === 'inventory'}>
                <InventoryView
                  products={data.products}
                  parties={data.parties}
                  settings={data.settings}
                  staffPermissions={activeStaffPermissions}
                  scannedInventoryAction={scannedInventoryAction}
                  onCreateProduct={data.createProduct}
                  onUpdateProduct={data.updateProduct}
                  onDeleteProduct={data.deleteProduct}
                  onCommitStocktake={data.commitStocktakeAudit}
                  onTransferStock={data.transferProductBetweenWarehouses}
                  onTransferStockBatch={data.transferProductsBatch}
                  onQuickReorder={handleQuickReorder}
                  onRecalculateWeightedAverageCost={data.recalculateAllProductsWeightedAverageCost}
                />
                </KeepAliveTab>
                </ErrorBoundary>
                </div>
              )}

              {activeNav === 'imeis' && (
                <div className="amh-tab-reveal">
                <ErrorBoundary inline sectionLabel="أرقام IMEI" resetKey={activeNav}>
                <ImeiView
                  imeis={data.imeis}
                  products={data.products}
                  invoices={data.invoices}
                  repairs={data.repairs}
                  settings={data.settings}
                  onAddImei={data.addImeiRecord}
                  onUpdateImeiStatus={data.updateImeiStatus}
                />
                </ErrorBoundary>
                </div>
              )}

              {isTabMounted('maintenance') && (
                <div
                  className={activeNav === 'maintenance' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'maintenance'}
                >
                <ErrorBoundary inline sectionLabel="الصيانة" resetKey={activeNav}>
                <KeepAliveTab active={activeNav === 'maintenance'}>
                <MaintenanceView
                  repairs={data.repairs}
                  products={data.products}
                  parties={data.parties}
                  settings={data.settings}
                  onCreateRepair={data.createRepairCard}
                  onUpdateRepair={data.updateRepairCard}
                  onDeleteRepair={
                    activeStaffPermissions.canDelete ? data.deleteRepairCard : undefined
                  }
                  onCreateParty={data.createParty}
                  onWhatsAppRepair={(repair, autoTriggered) => {
                    void handleWhatsAppDispatchRequest({
                      kind: 'repair',
                      repair,
                      autoTriggered,
                    });
                  }}
                  onOpenMaintenanceCosts={() => {
                    setActiveNav('accounting');
                    setQuickAccountingAction({ kind: 'expenses', nonce: Date.now() });
                  }}
                  quickOpenNewRepairNonce={quickRepairNonce}
                  scannedTicketAction={scannedTicketAction}
                  openRepairAction={openRepairEditAction}
                />
                </KeepAliveTab>
                </ErrorBoundary>
                </div>
              )}

              {isTabMounted('installments') && (
                <div
                  className={activeNav === 'installments' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'installments'}
                >
                <ErrorBoundary inline sectionLabel="التقسيط" resetKey={activeNav}>
                <KeepAliveTab active={activeNav === 'installments'}>
                <InstallmentsView
                  installments={data.installments}
                  parties={data.parties}
                  imeis={data.imeis}
                  settings={data.settings}
                  onCreateContract={data.createInstallmentContract}
                  onPayInstallment={data.payInstallmentItem}
                />
                </KeepAliveTab>
                </ErrorBoundary>
                </div>
              )}

              {/* Persistent Primary Tab 4: العملاء والديون */}
              {isTabMounted('collections') && (
                <div
                  className={activeNav === 'collections' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'collections'}
                >
                  <ErrorBoundary inline sectionLabel="تحصيل الديون" resetKey={activeNav}>
                  <KeepAliveTab active={activeNav === 'collections'}>
                    <DebtCollectionsView
                      parties={data.parties}
                      accounts={data.accounts}
                      invoices={data.invoices}
                      vouchers={data.vouchers}
                      repairs={data.repairs}
                      installments={data.installments}
                      imeis={data.imeis}
                      products={data.products}
                      dailyBackup={dailyBackup}
                      settings={data.settings}
                      scheduler={autoTextScheduler}
                      syncState={data.syncState}
                      onTriggerSyncNow={() =>
                        data.triggerManualSyncNow().then(() => data.runNumberConflictCheck())
                      }
                      onWipePhoneAndPullFromPc={data.wipePhoneAndPullFromComputerOnly}
                      onDismissSyncToast={data.dismissSyncToast}
                      onCreateParty={data.createParty}
                      onUpdateParty={data.updateParty}
                      onCreateAccount={data.createAccount}
                      onUpdateAccount={data.updateAccount}
                      onRecordQuickExpense={data.recordQuickExpense}
                      onSaveSettings={data.saveSettings}
                      onCollectVoucher={data.createManualVoucher}
                      onUpdateVoucher={data.updateManualVoucher}
                      onWhatsAppVoucher={(voucher, autoTriggered) =>
                        handleWhatsAppDispatchRequest({
                          kind: 'voucher',
                          voucher,
                          autoTriggered,
                        })
                      }
                      onOpenAutoQueue={() => {
                        if (dueDebtors.length > 0 || allDebtors.length > 0) {
                          setAutoReminderOpen(true);
                        }
                      }}
                    />
                  </KeepAliveTab>
                  </ErrorBoundary>
                </div>
              )}

              {isTabMounted('parties') && (
                <div
                  className={activeNav === 'parties' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'parties'}
                >
                <ErrorBoundary inline sectionLabel="العملاء والموردون" resetKey={activeNav}>
                <KeepAliveTab active={activeNav === 'parties'}>
                <PartiesView
                  parties={data.parties}
                  invoices={data.invoices}
                  repairs={data.repairs}
                  vouchers={data.vouchers}
                  settings={data.settings}
                  canDelete={activeStaffPermissions.canDelete}
                  isManager={currentStaff.role === 'manager'}
                  quickOpenNewPartyNonce={quickPartyNonce}
                  onCreateParty={data.createParty}
                  onUpdateParty={data.updateParty}
                  onDeleteParty={data.deleteParty}
                  onTransferInvoicesToParty={data.transferInvoicesToParty}
                  onSaveSettings={data.saveSettings}
                />
                </KeepAliveTab>
                </ErrorBoundary>
                </div>
              )}

              {/* Persistent Primary Tab 2: السندات */}
              {isTabMounted('accounting') && (
                <div
                  className={activeNav === 'accounting' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'accounting'}
                >
                  <ErrorBoundary inline sectionLabel="السندات والحسابات" resetKey={activeNav}>
                  <KeepAliveTab active={activeNav === 'accounting'}>
                    <AccountingView
                      accounts={data.accounts}
                      vouchers={data.vouchers}
                      invoices={data.invoices}
                      parties={data.parties}
                      shiftCloses={data.shiftCloses}
                      settings={data.settings}
                      staffPermissions={activeStaffPermissions}
                      isManager={currentStaff.role === 'manager'}
                      onCreateAccount={data.createAccount}
                      onUpdateAccount={data.updateAccount}
                      onVerifyChartOfAccounts={data.verifyAndSyncChartOfAccounts}
                      onDeleteAccount={
                        activeStaffPermissions.canDelete ? data.deleteAccount : undefined
                      }
                      onCreateVoucher={data.createManualVoucher}
                      onUpdateVoucher={data.updateManualVoucher}
                      onDeleteVoucher={data.deleteVoucherWithReversal}
                      onSetCashboxOpeningBalance={data.setCashboxOpeningBalance}
                      onSetAccountOpeningBalances={data.setAccountOpeningBalances}
                      onTransferBetweenAccounts={data.transferBetweenAccounts}
                      onCloseShift={data.closeCashierShift}
                      onRecordQuickExpense={data.recordQuickExpense}
                      onSaveDailyAutoExpenses={data.saveDailyAutoExpenses}
                      onRunDailyAutoExpensesNow={data.runDailyAutoExpensesNow}
                      onSaveShareholders={(shareholders) => data.saveSettings({ shareholders })}
                      onTriggerSyncNow={data.triggerManualSyncNow}
                      isSyncingNow={data.syncState.syncingNow}
                      onMarkVoucherWhatsappSent={data.markVoucherWhatsappSent}
                      onWhatsAppVoucher={(voucher, autoTriggered) =>
                        handleWhatsAppDispatchRequest({
                          kind: 'voucher',
                          voucher,
                          autoTriggered,
                        })
                      }
                      onUpdateParty={data.updateParty}
                      onQuickCreateParty={data.createParty}
                      onOpenCollections={() => setActiveNav('collections')}
                      quickAction={quickAccountingAction}
                      openVoucherAction={openVoucherEditAction}
                      sharedPartyMultiCurrencyMap={autoTextScheduler.partyMultiCurrencyMap}
                    />
                  </KeepAliveTab>
                  </ErrorBoundary>
                </div>
              )}

              {isTabMounted('statement') && (
                <div
                  className={activeNav === 'statement' ? 'amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'statement'}
                >
                  <ErrorBoundary inline sectionLabel="كشف الحساب" resetKey={activeNav}>
                  <KeepAliveTab active={activeNav === 'statement'}>
                    <AccountStatementTabView
                      parties={data.parties}
                      accounts={data.accounts}
                      invoices={data.invoices}
                      vouchers={data.vouchers}
                      repairs={data.repairs}
                      products={data.products}
                      settings={data.settings}
                      readOnly={phoneReadOnly}
                      onUpdateInvoice={phoneReadOnly ? undefined : data.updateInvoiceWithPosting}
                      onUpdateVoucher={phoneReadOnly ? undefined : data.updateManualVoucher}
                      onUpdateRepair={phoneReadOnly ? undefined : data.updateRepairCard}
                      onOpenInvoiceInModule={
                        phoneReadOnly
                          ? undefined
                          : (inv) => {
                              setOpenInvoiceEditAction({ invoice: inv, nonce: Date.now() });
                              setActiveNav('invoices');
                            }
                      }
                      onPreviewInvoice={(inv) => {
                        setPreviewInvoiceAutoPrint(false);
                        setPreviewInvoice(inv);
                      }}
                      onOpenVoucherInModule={
                        phoneReadOnly
                          ? undefined
                          : (v) => {
                              setOpenVoucherEditAction({ voucher: v, nonce: Date.now() });
                              setActiveNav('accounting');
                            }
                      }
                      onOpenRepairInModule={
                        phoneReadOnly
                          ? undefined
                          : (rep) => {
                              setOpenRepairEditAction({ repair: rep, nonce: Date.now() });
                              setActiveNav('maintenance');
                            }
                      }
                    />
                  </KeepAliveTab>
                  </ErrorBoundary>
                </div>
              )}

              {isTabMounted('reports') && (
                <div
                  className={activeNav === 'reports' ? 'block amh-tab-reveal' : 'hidden'}
                  aria-hidden={activeNav !== 'reports'}
                >
                <ErrorBoundary inline sectionLabel="التقارير المالية" resetKey={activeNav}>
                <KeepAliveTab active={activeNav === 'reports'}>
                <ReportsView
                  accounts={data.accounts}
                  invoices={data.invoices}
                  repairs={data.repairs}
                  vouchers={data.vouchers}
                  installments={data.installments}
                  products={data.products}
                  parties={data.parties}
                  settings={data.settings}
                  dailyReportController={dailyReport}
                  openDailyTabNonce={quickDailyReportNonce}
                  onOpenSelfAudit={() => setSelfAuditModalOpen(true)}
                  onOpenTrashBin={() => setTrashModalOpen(true)}
                  auditIssueCount={selfAuditReport.criticalCount + selfAuditReport.warningCount}
                  trashCount={data.trashItems.length}
                  onOpenInvoiceInModule={(inv) => {
                    setOpenInvoiceEditAction({ invoice: inv, nonce: Date.now() });
                    setActiveNav('invoices');
                  }}
                  onOpenVoucherInModule={(v) => {
                    setOpenVoucherEditAction({ voucher: v, nonce: Date.now() });
                    setActiveNav('accounting');
                  }}
                  onOpenRepairInModule={(rep) => {
                    setOpenRepairEditAction({ repair: rep, nonce: Date.now() });
                    setActiveNav('maintenance');
                  }}
                  onPreviewInvoice={(inv) => {
                    setPreviewInvoiceAutoPrint(false);
                    setPreviewInvoice(inv);
                  }}
                />
                </KeepAliveTab>
                </ErrorBoundary>
                </div>
              )}

              {activeNav === 'downloads' && (
                <div className="amh-tab-reveal">
                <ErrorBoundary inline sectionLabel="المزامنة والنسخ الاحتياطي" resetKey={activeNav}>
                <AppDownloadsView
                  settings={data.settings}
                  userEmail={user.email || ''}
                  invoices={data.invoices}
                  vouchers={data.vouchers}
                  repairs={data.repairs}
                  installments={data.installments}
                  parties={data.parties}
                  products={data.products}
                  imeis={data.imeis}
                  syncState={data.syncState}
                  dailyBackup={dailyBackup}
                  conflictEvents={data.conflictEvents}
                  onSyncNow={async () => {
                    await data.triggerManualSyncNow();
                    await data.runNumberConflictCheck();
                  }}
                  onFullReconcileNow={async () => {
                    await data.triggerFullReconcileNow();
                    await data.runNumberConflictCheck();
                  }}
                  onClearPendingQueue={data.clearStuckPendingQueue}
                  onPushLocalDataNow={data.pushLocalDataToCloudNow}
                  onReconnectCloud={onReconnectCloud}
                  onRemoveSyncedDevice={data.removeSyncedDevice}
                  onSaveSettings={data.saveSettings}
                  onOpenDebtCollectorApp={() => setActiveNav('collections')}
                />
                </ErrorBoundary>
                </div>
              )}

              {activeNav === 'staff' && currentStaff.role === 'manager' && (
                <div className="amh-tab-reveal">
                <ErrorBoundary inline sectionLabel="المدير والموظفون" resetKey={activeNav}>
                <StaffManagementView
                  settings={data.settings}
                  activeStaff={currentStaff}
                  auditLogs={data.auditLogs}
                  onSaveSettings={data.saveSettings}
                  onLockAndSwitchUser={() => setManualLockRequested(true)}
                />
                </ErrorBoundary>
                </div>
              )}

              {activeNav === 'settings' && (
                <div className="amh-tab-reveal">
                <ErrorBoundary inline sectionLabel="الإعدادات والقوالب" resetKey={activeNav}>
                <SettingsView
                  settings={data.settings}
                  seeding={data.seeding}
                  syncingNow={data.syncState.syncingNow}
                  dailyBackup={dailyBackup}
                  onSyncNow={async () => {
                    await data.triggerManualSyncNow();
                    await data.runNumberConflictCheck();
                  }}
                  onSaveSettings={data.saveSettings}
                  onSeedDemo={data.runSeedDemo}
                  onOpenGroupBotModal={() => setGroupBotModalOpen(true)}
                  onOpenTrashBin={() => setTrashModalOpen(true)}
                  onOpenSelfAudit={() => setSelfAuditModalOpen(true)}
                  trashCount={data.trashItems.length}
                  auditIssueCount={selfAuditReport.criticalCount + selfAuditReport.warningCount}
                />
                </ErrorBoundary>
                </div>
              )}
            </Suspense>
            </div>
          </ErrorBoundary>
        </main>
      </div>

      {/* =====================================================================
          NATIVE-FEEL REAL PERSISTENT MOBILE BOTTOM TAB BAR (< lg ONLY)
          ===================================================================== */}
      <nav
        role="tablist"
        aria-label="تبويبات تطبيق الهاتف"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 amh-mobile-tabbar pb-[env(safe-area-inset-bottom)] shadow-2xl"
      >
        <div className="grid grid-cols-5 h-[66px] max-w-xl mx-auto px-1.5 gap-0.5">
          {mobilePrimaryTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = !mobileMenuOpen && activeNav === tab.id;
            const tabBadge =
              tab.id === 'collections' && dueDebtors.length > 0 ? dueDebtors.length : 0;
            return (
              <button
                key={`mb-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={tab.ariaLabel}
                onClick={() => {
                  if (isActive) {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                  }
                  setMobileMenuOpen(false);
                  setActiveNav(tab.id);
                }}
                className={`relative flex flex-col items-center justify-center gap-1 rounded-2xl transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] select-none touch-manipulation active:scale-95 ${
                  isActive ? 'text-[#D9B23B]' : 'opacity-75 hover:opacity-100'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-gradient-to-l from-[#F4D87B] via-[#D9B23B] to-[#C2941D] shadow-[0_2px_10px_rgba(217,178,59,0.7)]" />
                )}
                <span
                  className={`relative flex items-center justify-center w-12 h-8 rounded-2xl transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isActive
                      ? 'bg-[#D9B23B]/18 border border-[#D9B23B]/35 shadow-[0_2px_8px_-2px_rgba(217,178,59,0.35),inset_0_1px_0_rgba(255,245,200,0.35)] -translate-y-[1px]'
                      : 'border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-[19px] h-[19px] transition-transform duration-200 ${
                      isActive ? 'stroke-[2.35] scale-105' : 'stroke-[1.8]'
                    }`}
                  />
                  {tabBadge > 0 && (
                    <span className="absolute -top-2 -left-2.5 min-w-[18px] h-[16px] px-1 rounded-full bg-[#D9B23B] text-[#111214] font-mono-num text-[9.5px] font-extrabold flex items-center justify-center leading-none shadow-md ring-2 ring-[#16181C]">
                      {tabBadge > 99 ? '99+' : tabBadge}
                    </span>
                  )}
                </span>
                <span
                  className={`text-[10px] leading-tight truncate max-w-full px-0.5 transition-all duration-200 ${
                    isActive ? 'font-extrabold tracking-tight' : 'font-bold'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}

          {/* 5th Tab: Native App Grid Launcher ("المزيد") */}
          <button
            type="button"
            role="tab"
            aria-selected={isMobileMoreActive}
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`relative flex flex-col items-center justify-center gap-1 rounded-2xl transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] select-none touch-manipulation active:scale-95 ${
              isMobileMoreActive ? 'text-[#D9B23B]' : 'opacity-75 hover:opacity-100'
            }`}
          >
            {isMobileMoreActive && (
              <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-gradient-to-l from-[#F4D87B] via-[#D9B23B] to-[#C2941D] shadow-[0_2px_10px_rgba(217,178,59,0.7)]" />
            )}
            <span
              className={`relative flex items-center justify-center w-12 h-8 rounded-2xl transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isMobileMoreActive
                  ? 'bg-[#D9B23B]/18 border border-[#D9B23B]/35 shadow-[0_2px_8px_-2px_rgba(217,178,59,0.35),inset_0_1px_0_rgba(255,245,200,0.35)] -translate-y-[1px]'
                  : 'border border-transparent'
              }`}
            >
              <LayoutGrid
                className={`w-[19px] h-[19px] transition-transform duration-200 ${
                  isMobileMoreActive ? 'stroke-[2.35] scale-105' : 'stroke-[1.8]'
                }`}
              />
            </span>
            <span
              className={`text-[10px] leading-tight transition-all duration-200 ${
                isMobileMoreActive ? 'font-extrabold tracking-tight' : 'font-bold'
              }`}
            >
              المزيد
            </span>
          </button>
        </div>
      </nav>

      {/* Desktop-Only 28px Obsidian-Gold Bottom Status Bar */}
      <DesktopStatusBar
        isHydrated={data.hydrated}
        isLoading={data.loading}
        syncState={data.syncState}
        auditIssuesCount={selfAuditReport.criticalCount + selfAuditReport.warningCount}
        auditCriticalCount={selfAuditReport.criticalCount}
        driveConnected={dailyBackup.driveConnected}
        driveMeta={dailyBackup.driveMeta}
        settings={data.settings}
        pinnedDateState={pinnedDateState}
        todayDate={todayISO()}
        appVersion={displayAppVersion}
        companyName={data.settings.companyName || 'AMH للمحاسبة'}
        operatorName={currentStaff.name}
        onOpenAudit={() => setSelfAuditModalOpen(true)}
        onOpenSettings={() => {
          if (allowedNavSet.has('settings')) setActiveNav('settings');
        }}
        onUnpinDate={() => {
          savePinnedTransactionDateState({ enabled: false, date: realTodayISO() });
          void data.saveSettings({
            pinnedDateEnabled: false,
            pinnedDate: realTodayISO(),
          });
        }}
      />

      {/* On-Demand Debt Reminder Queue Modal (opened explicitly from Notification Bar or Collections) */}
      {autoReminderOpen && (dueDebtors.length > 0 || allDebtors.length > 0) && (
        <AutoDebtReminderModal
          dueCustomers={dueDebtors.length > 0 ? dueDebtors : allDebtors}
          parties={data.parties}
          invoices={data.invoices}
          vouchers={data.vouchers}
          settings={data.settings}
          onMarkDispatched={async (party) => {
            const today = realTodayISO();
            const freq = party.debtReminderFrequency || 'daily';
            await data.updateParty(party.id, {
              lastReminderSentAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
              nextReminderDate:
                party.debtReminderEnabled && freq !== 'none'
                  ? computeNextReminderDate(today, freq)
                  : party.nextReminderDate || '',
            });
          }}
          onSnoozeTomorrow={async (party) => {
            await data.updateParty(party.id, {
              nextReminderDate: addDaysISO(realTodayISO(), 1),
            });
          }}
          onOpenCollections={() => {
            setAutoReminderOpen(false);
            if (allowedNavSet.has('collections')) setActiveNav('collections');
          }}
          onClose={() => setAutoReminderOpen(false)}
        />
      )}

      {/* Customizable Invoice Preview Modal */}
      {livePreviewInvoice && (
        <InvoicePreviewModal
          invoice={livePreviewInvoice}
          parties={data.parties}
          invoices={data.invoices}
          vouchers={data.vouchers}
          settings={data.settings}
          autoPrint={previewInvoiceAutoPrint}
          onClose={() => {
            setPreviewInvoice(null);
            setPreviewInvoiceAutoPrint(false);
          }}
          onOpenWhatsApp={(invoice) => {
            setPreviewInvoice(null);
            setPreviewInvoiceAutoPrint(false);
            setWhatsappTarget({ kind: 'invoice', invoice, autoTriggered: false });
          }}
        />
      )}

      {/* Automatic & Manual WhatsApp Dispatch Modal */}
      {whatsappTarget && (
        <WhatsAppDispatchModal
          target={whatsappTarget}
          parties={data.parties}
          invoices={data.invoices}
          vouchers={data.vouchers}
          settings={data.settings}
          onClose={() => setWhatsappTarget(null)}
          onOpenInvoicePreview={(inv) => setPreviewInvoice(inv)}
          onMarkSent={async (phone) => {
            if (whatsappTarget.kind === 'invoice') {
              await data.markInvoiceWhatsappSent(whatsappTarget.invoice.id, phone);
            } else if (whatsappTarget.kind === 'voucher') {
              await data.markVoucherWhatsappSent(whatsappTarget.voucher.id, phone);
            } else {
              await data.markRepairWhatsappSent(whatsappTarget.repair.id, phone);
            }
          }}
        />
      )}

      {/* Hardware USB / Bluetooth Barcode Scanner Modal */}
      <HardwareBarcodeModal
        open={hardwareScannerOpen}
        initialCode={hardwareScannerInit?.code}
        initialNonce={hardwareScannerInit?.nonce}
        products={data.products}
        imeis={data.imeis}
        repairs={data.repairs}
        settings={data.settings}
        globalAutoScan={globalAutoScan}
        onToggleGlobalAutoScan={handleToggleGlobalAutoScan}
        onClose={() => setHardwareScannerOpen(false)}
        onAddToInvoice={(code, kind) => {
          if (!allowedNavSet.has('invoices')) return;
          setActiveNav('invoices');
          setScannedInvoiceAction({ code, kind, nonce: Date.now() });
        }}
        onOpenInInventory={(code, mode) => {
          if (!allowedNavSet.has('inventory')) return;
          setActiveNav('inventory');
          setScannedInventoryAction({ code, mode, nonce: Date.now() });
        }}
        onOpenInMaintenance={(ticketNo) => {
          if (!allowedNavSet.has('maintenance')) return;
          setActiveNav('maintenance');
          setScannedTicketAction({ ticketNo, nonce: Date.now() });
        }}
      />

      {/* F1–F12 Quick Keyboard Shortcuts Reference Modal */}
      {shortcutsGuideOpen && (
        <div
          className="amh-backdrop-fade fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto no-print"
          dir="rtl"
          onClick={() => setShortcutsGuideOpen(false)}
        >
          <div
            className="amh-popover-enter amh-card border rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#090C12] border-b border-[#252E40] flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-[#F0CF65]">
                  دليل اختصارات لوحة المفاتيح السريعة (F1 إلى F12)
                </h3>
                <p className="text-[11px] text-slate-400">
                  اضغط على المفتاح من لوحة المفاتيح مباشرة أو انقر على أي زر أدناه للانتقال الفوري
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsGuideOpen(false)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs flex-1 overflow-y-auto">
              {(
                [
                  { key: 'F1', title: 'دليل الاختصارات / المحاسب الذكي', desc: 'فتح نافذة الاختصارات أو المحاسب الذكي الصوتي', action: 'open_smart_accountant' as const },
                  { key: 'F2', title: 'فاتورة مبيعات جديدة', desc: 'فتح شاشة فاتورة المبيعات مباشرةً', action: 'new_sale' as const },
                  { key: 'F3', title: 'فاتورة مشتريات جديدة', desc: 'فتح شاشة فاتورة المشتريات وتوريد المخزون', action: 'new_purchase' as const },
                  { key: 'F4', title: 'فاتورة مرتجع مبيعات', desc: 'فتح شاشة مرتجع المبيعات مباشرةً', action: 'new_sale_return' as const },
                  { key: 'F5', title: 'فاتورة مرتجع مشتريات', desc: 'فتح شاشة مرتجع المشتريات مباشرةً', action: 'new_purchase_return' as const },
                  { key: 'F6', title: 'بطاقة صيانة جديدة (ورشة الصيانة)', desc: 'فتح استمارة استلام جهاز صيانة جديد فوراً', action: 'new_repair' as const },
                  { key: 'F7', title: 'تحصيل الديون و AutoText', desc: 'فتح شاشة متابعة وتحصيل الديون والعملاء المتأخرين', action: 'open_collections' as const },
                  { key: 'F8', title: 'كشف حساب تفصيلي', desc: 'فتح كشف حساب عميل أو مورد بجميع العملات', action: 'open_statement' as const },
                  { key: 'F9', title: 'سند قبض / بحث الأصناف بالفاتورة', desc: 'إنشاء سند قبض مالي (وداخل الفاتورة: فتح نافذة بحث الأصناف)', action: 'new_receipt' as const },
                  { key: 'F10', title: 'سند صرف / حفظ وترحيل الفاتورة', desc: 'إنشاء سند صرف مالي (وداخل الفاتورة: حفظ وترحيل الفاتورة)', action: 'new_payment' as const },
                  { key: 'F11', title: 'حفظ وترحيل وطباعة / عميل جديد', desc: 'داخل الفواتير والسندات: حفظ وترحيل وطباعة مباشرة (وباقي الشاشات: عميل/مورد جديد)', action: 'new_party' as const },
                  { key: 'F12', title: 'المخزون والأصناف الافتتاحية PDF', desc: 'فتح المخزون وإضافة الأصناف الافتتاحية من PDF بتحليل ذكي', action: 'open_inventory' as const },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => triggerCrystalAction(item.action)}
                  className="p-3 rounded-xl bg-[#161C28] hover:bg-[#1E2638] border border-[#252E40] hover:border-[#D4AF37] text-right flex items-start gap-3 transition-all"
                >
                  <span className="px-2.5 py-1 rounded-lg btn-gold font-mono-num text-xs font-extrabold shrink-0">
                    {item.key}
                  </span>
                  <div className="min-w-0">
                    <div className="font-bold text-[#F3EFE6]">{item.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{item.desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <GlobalAutoTextFloatingBar
        scheduler={autoTextScheduler}
        isViewingCollectionsTab={activeNav === 'collections'}
        onOpenCollections={
          allowedNavSet.has('collections') ? () => setActiveNav('collections') : undefined
        }
      />

      {groupBotModalOpen && (
        <Suspense fallback={null}>
          <WhatsAppGroupBotModal
            accounts={data.accounts}
            parties={data.parties}
            products={data.products}
            invoices={data.invoices}
            vouchers={data.vouchers}
            repairs={data.repairs}
            installments={data.installments}
            settings={data.settings}
            onSaveSettings={(whatsappGroupBot) => data.saveSettings({ whatsappGroupBot })}
            onClose={() => setGroupBotModalOpen(false)}
          />
        </Suspense>
      )}

      {/* 30-Day Soft-Delete Trash Bin Modal (سلة المحذوفات) */}
      <TrashBinModal
        open={trashModalOpen}
        trashItems={data.trashItems}
        onClose={() => setTrashModalOpen(false)}
        onRestoreItem={async (item) => {
          if (phoneReadOnly) return;
          await data.restoreTrashItem(item);
        }}
        onPermanentDeleteItem={async (trashId) => {
          if (phoneReadOnly) return;
          await data.permanentlyDeleteTrashItem(trashId);
        }}
        onEmptyTrash={async () => {
          if (phoneReadOnly) return;
          await data.emptyTrashBin();
        }}
      />

      {/* Daily Self-Reconciliation Auditor Modal (مدقق المطابقة الذاتي اليومي) */}
      <SelfAuditModal
        open={selfAuditModalOpen}
        report={selfAuditReport}
        onClose={() => setSelfAuditModalOpen(false)}
        onReRunAudit={() => {}}
        onAutoFixFindings={phoneReadOnly ? undefined : data.autoFixSelfAuditFindings}
      />

      {/* Cross-Device Edit Conflict Prevention Modal (منع تضارب التعديلات بين الأجهزة) */}
      <EditConflictModal
        conflict={data.pendingEditConflict}
        resolving={data.resolvingEditConflict}
        onResolve={data.resolveEditConflict}
      />

      {phoneReadOnlyToast && (
        <div
          role="alert"
          className="no-print fixed bottom-20 left-3 right-3 sm:left-auto sm:right-5 sm:max-w-md z-[160] px-4 py-3 rounded-xl bg-[#111214] border border-[#D9B23B] text-[#F4D87B] text-xs font-bold shadow-2xl flex items-center justify-between gap-3"
        >
          <span>{phoneReadOnlyToast}</span>
          <button
            type="button"
            onClick={() => setPhoneReadOnlyToast(null)}
            className="text-slate-300 hover:text-white shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Global Ctrl+K Command Palette (بحث وأوامر فورية للكمبيوتر) */}
      <CommandPaletteModal
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        navItems={visibleNavItems.map((i) => ({ id: i.id, label: i.label }))}
        parties={data.parties}
        products={data.products}
        invoices={data.invoices}
        vouchers={data.vouchers}
        baseCurrency={data.settings.baseCurrency || 'YER'}
        onNavigate={(navId) => {
          if (allowedNavSet.has(navId as typeof activeNav)) {
            setActiveNav(navId as typeof activeNav);
          }
        }}
        onQuickAction={(action) => {
          if (action === 'open_audit') {
            setSelfAuditModalOpen(true);
          } else if (action === 'open_cashbox_close') {
            setCashboxCloseOpen(true);
          } else {
            triggerCrystalAction(action);
          }
        }}
      />

      {/* Quick Daily Cashbox Close Modal (إقفال الصندوق اليومي السريع) */}
      <QuickCashboxCloseModal
        open={cashboxCloseOpen}
        onClose={() => setCashboxCloseOpen(false)}
        accounts={data.accounts}
        invoices={data.invoices}
        vouchers={data.vouchers}
        settings={data.settings}
        staffName={currentStaff.name}
        onOpenFullReport={
          allowedNavSet.has('reports') ? () => setActiveNav('reports') : undefined
        }
      />

      {backExitConfirmToast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-20 lg:bottom-6 inset-x-0 z-50 flex justify-center px-4 pointer-events-none"
        >
          <div className="px-4 py-2.5 rounded-full bg-slate-950/95 border border-[#D4AF37]/60 text-[#F8F9FA] text-xs font-bold shadow-2xl">
            اضغط «رجوع» مرة أخرى للخروج من التطبيق
          </div>
        </div>
      )}

      <AmhToastStack />
      <OfflineIndicator hasPendingWrites={data.syncState.hasPendingWrites} />
    </div>
  );
}

const LEGACY_LOCAL_UIDS = new Set([
  'amh_mobile_owner_workspace',
  'amh_desktop_owner_workspace',
]);

function getValidCloudCachedSession(): CachedUserSession | null {
  const cached = getCachedUserSession();
  if (!cached || LEGACY_LOCAL_UIDS.has(cached.uid)) {
    if (cached && LEGACY_LOCAL_UIDS.has(cached.uid)) {
      clearCachedUserSession();
    }
    return null;
  }
  return cached;
}

export default function App() {
  const [bridgeMode] = useState<boolean>(() => isAuthBridgeMode());
  const [bridgeAuthBusy, setBridgeAuthBusy] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const h = window.location.hash || '';
    return h.includes('amh_id_token=') || h.includes('amh_access_token=');
  });
  const [bridgeAuthError, setBridgeAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(() => {
    if (auth.currentUser) return auth.currentUser;
    const cached = getValidCloudCachedSession();
    return cached ? toSessionUser(cached) : null;
  });
  const [authReady, setAuthReady] = useState<boolean>(() => Boolean(auth.currentUser));
  const [cloudAuthUid, setCloudAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);
  const [firebaseAuthChecked, setFirebaseAuthChecked] = useState<boolean>(false);
  const [explicitSignOut, setExplicitSignOut] = useState(false);
  const explicitSignOutRef = useRef(false);
  explicitSignOutRef.current = explicitSignOut;

  const reconnectPollCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      reconnectPollCleanupRef.current?.();
      reconnectPollCleanupRef.current = null;
    };
  }, []);

  const handleReconnectCloud = useCallback(async () => {
    const isDesktopSetup = !isNativeMobileWebView() && isSetupDesktopExeRuntime();
    if (isDesktopSetup && !isCppWebView2Host()) {
      try {
        const cred = await signInWithGoogleAndExtractTokens(true);
        if (cred?.user) {
          saveCachedUserSession(cred.user);
          setUser(cred.user);
          setCloudAuthUid(cred.user.uid);
          setExplicitSignOut(false);
          setBridgeAuthError(null);
          void focusDesktopExeWindow();
          dispatchSystemBarNotification(
            'تم ربط السحابة بنجاح — AMH',
            `تم تفعيل المزامنة السحابية لحساب ${cred.user.email || 'Google'} بنجاح.`,
            { kind: 'success', tag: 'amh-cloud-reconnect' }
          );
          return;
        }
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        const msg = err instanceof Error ? err.message : String(err || '');
        const isRecoverablePopupFailure =
          /unauthorized-domain|operation-not-allowed|internal-error|missing-initial-state|disallowed_useragent|popup-blocked|operation-not-supported|web-storage-unsupported/i.test(
            `${code} ${msg}`
          );
        if (!isRecoverablePopupFailure) {
          return;
        }
        const candidates = await resolveDesktopAuthBridgeCandidates().catch(() => []);
        if (!candidates[0] || isPreviewAuthGateOrigin(candidates[0])) {
          return;
        }
      }
    }

    // Inside Android APK WebView or C++ WebView2 EXE (or popup-blocked fallback), use the HTTPS Cloud Auth Bridge
    if (isNativeMobileWebView() || isSetupDesktopExeRuntime()) {
      let desktopPopup: Window | null = null;
      try {
        reconnectPollCleanupRef.current?.();
        const session = isDesktopSetup
          ? await startDesktopAuthBridgeSession(true)
          : await startMobileAuthBridgeSession(true);
        dispatchSystemBarNotification(
          isDesktopSetup ? 'ربط السحابة عبر المتصفح' : 'ربط السحابة عبر متصفح Chrome',
          isDesktopSetup
            ? 'أكمل اختيار حساب Google في المتصفح المفتوح لتفعيل المزامنة السحابية تلقائياً.'
            : 'أكمل تسجيل الدخول في Chrome ثم ارجع للتطبيق لتفعيل المزامنة السحابية تلقائياً.',
          { kind: 'info', tag: 'amh-cloud-reconnect' }
        );
        if (isDesktopSetup) {
          const openedExternally = await launchExternalDesktopBrowserAuth(
            session.chromeFallbackUrl
          );
          if (!openedExternally) {
            try {
              desktopPopup = window.open(
                session.chromeFallbackUrl,
                'amh_desktop_google_auth',
                'width=540,height=700,menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes'
              );
            } catch {
              desktopPopup = null;
            }
            if (desktopPopup && !desktopPopup.closed) {
              desktopPopup.focus();
            } else {
              suppressBeforeUnloadTemporarily(6000);
              window.location.href = session.chromeFallbackUrl;
              return;
            }
          }
        } else {
          launchExternalChromeAuth(session);
        }

        let stopped = false;
        let handlingTokens = false;
        const stop = () => {
          if (stopped) return;
          stopped = true;
          window.clearInterval(timerId);
          window.removeEventListener('focus', onResume);
          window.removeEventListener('message', onBridgeMessage);
          document.removeEventListener('visibilitychange', onResume);
        };
        const applyTokens = async (tokens: {
          idToken?: string;
          accessToken?: string;
          expiresInSec?: number;
        }) => {
          if (stopped || handlingTokens) return;
          if (!tokens.idToken && !tokens.accessToken) return;
          handlingTokens = true;
          stop();
          try {
            const cred = await signInWithGoogleTokens(
              tokens.idToken || null,
              tokens.accessToken || null,
              tokens.expiresInSec || 3600
            );
            saveCachedUserSession(cred.user);
            setUser(cred.user);
            setCloudAuthUid(cred.user.uid);
            setExplicitSignOut(false);
            setBridgeAuthError(null);
            if (isDesktopSetup) {
              void focusDesktopExeWindow();
            }
            try {
              desktopPopup?.close();
            } catch {
              // Ignore
            }
            dispatchSystemBarNotification(
              'تم ربط السحابة بنجاح — AMH',
              `تم تفعيل المزامنة السحابية لحساب ${cred.user.email || 'Google'} بنجاح.`,
              { kind: 'success', tag: 'amh-cloud-reconnect' }
            );
          } catch {
            handlingTokens = false;
          }
        };
        const onBridgeMessage = (event: MessageEvent) => {
          const data = event.data as
            | { type?: string; idToken?: string; accessToken?: string; expiresInSec?: number }
            | null
            | undefined;
          if (!data || data.type !== 'AMH_AUTH_BRIDGE_TOKENS') return;
          try {
            const parsedOrigin = new URL(event.origin);
            const matchesSession =
              event.origin.replace(/\/+$/, '') === session.bridgeOrigin.replace(/\/+$/, '');
            const isTrustedRunApp =
              parsedOrigin.protocol === 'https:' && parsedOrigin.hostname.endsWith('.run.app');
            if (!matchesSession && !isTrustedRunApp) return;
          } catch {
            return;
          }
          void applyTokens({
            idToken: data.idToken,
            accessToken: data.accessToken,
            expiresInSec: Number(data.expiresInSec) || 3600,
          });
        };
        const check = async () => {
          if (stopped || handlingTokens) return;
          if (Date.now() > session.expiresAt) {
            stop();
            return;
          }
          if (!session.sid || !session.pollSecret) return;
          try {
            const res = await pollMobileAuthBridgeSession(session);
            if (stopped || handlingTokens) return;
            if (res.status === 'expired') {
              stop();
              return;
            }
            if (res.status === 'ready' && res.tokens) {
              await applyTokens(res.tokens);
            }
          } catch {
            // Keep polling on transient network error
          }
        };
        const onResume = () => {
          if (document.visibilityState === 'visible') {
            void check();
          }
        };
        const timerId = window.setInterval(() => void check(), 1500);
        window.addEventListener('focus', onResume);
        window.addEventListener('message', onBridgeMessage);
        document.addEventListener('visibilitychange', onResume);
        reconnectPollCleanupRef.current = stop;
        return;
      } catch (err) {
        try {
          desktopPopup?.close();
        } catch {
          // Ignore
        }
        const msg = err instanceof Error ? err.message : '';
        dispatchSystemBarNotification(
          'تعذر بدء ربط السحابة',
          msg || 'تحقق من اتصال الإنترنت ثم أعد المحاولة.',
          { kind: 'warning', tag: 'amh-cloud-reconnect' }
        );
        return;
      }
    }

    try {
      const cred = await signInWithGoogleAndExtractTokens(true);
      if (!cred) return;
      saveCachedUserSession(cred.user);
      setUser(cred.user);
      setCloudAuthUid(cred.user.uid);
      setExplicitSignOut(false);
      setBridgeAuthError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/unauthorized-domain/i.test(msg)) {
        setBridgeAuthError(
          'استخدم رمز الربط السحابي (AMH-PAIR) من شاشة تسجيل الدخول لتفعيل حساب Google السحابي على هذا الجهاز.'
        );
      }
    }
  }, []);

  // Consume Google OAuth tokens returned from the authorized Auth Bridge (mount, hashchange, and Android APK onNewIntent)
  useEffect(() => {
    if (typeof window === 'undefined' || bridgeMode) return;

    const consumeAuthHash = (explicitFragment?: string) => {
      const rawHash = String(explicitFragment ?? window.location.hash ?? '').replace(/^#/, '');
      if (!rawHash.includes('amh_id_token=') && !rawHash.includes('amh_access_token=')) {
        return;
      }
      const params = new URLSearchParams(rawHash);
      const idToken = params.get('amh_id_token');
      const accessToken = params.get('amh_access_token');

      if (explicitFragment === undefined) {
        try {
          const cleanUrl = `${window.location.pathname}${window.location.search}`;
          window.history.replaceState({}, '', cleanUrl);
        } catch {
          // Ignore history error
        }
      }

      if (!idToken && !accessToken) {
        setBridgeAuthBusy(false);
        return;
      }

      try {
        window.dispatchEvent(
          new CustomEvent('amh-mobile-auth-tokens', {
            detail: { idToken: idToken || '', accessToken: accessToken || '', expiresInSec: 3600 },
          })
        );
      } catch {
        // Ignore event dispatch errors
      }

      setBridgeAuthBusy(true);
      setBridgeAuthError(null);
      void signInWithGoogleTokens(idToken, accessToken)
        .then((cred) => {
          saveCachedUserSession(cred.user);
          setUser(cred.user);
          setCloudAuthUid(cred.user.uid);
          setExplicitSignOut(false);
          setAuthReady(true);
        })
        .catch((err) => {
          setBridgeAuthError(
            err instanceof Error
              ? `تعذر إتمام ربط الحساب السحابي: ${err.message}`
              : 'تعذر إتمام ربط الحساب السحابي. يرجى المحاولة مرة أخرى.'
          );
        })
        .finally(() => {
          setBridgeAuthBusy(false);
        });
    };

    (window as unknown as { __AMH_CONSUME_AUTH_HASH__?: (fragment: string) => void }).__AMH_CONSUME_AUTH_HASH__ =
      consumeAuthHash;
    consumeAuthHash();

    const onHashChange = () => consumeAuthHash();
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      const w = window as unknown as { __AMH_CONSUME_AUTH_HASH__?: (fragment: string) => void };
      if (w.__AMH_CONSUME_AUTH_HASH__ === consumeAuthHash) {
        delete w.__AMH_CONSUME_AUTH_HASH__;
      }
    };
  }, [bridgeMode]);

  useEffect(() => {
    let cancelled = false;
    let authHydrated = false;

    void consumeGoogleRedirectResult()
      .then((redirectCred) => {
        if (cancelled || !redirectCred?.user) return;
        const u = redirectCred.user;
        saveCachedUserSession(u);
        setCloudAuthUid(u.uid);
        setUser((prev) => (prev && prev.uid === u.uid ? prev : u));
        setExplicitSignOut(false);
        setFirebaseAuthChecked(true);
        setAuthReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg) {
          setBridgeAuthError(`تعذر إتمام تسجيل الدخول عبر المتصفح: ${msg}`);
        }
      });

    const readyPromise =
      typeof auth.authStateReady === 'function' ? auth.authStateReady() : Promise.resolve();
    void readyPromise.finally(() => {
      if (cancelled) return;
      authHydrated = true;
      setFirebaseAuthChecked(true);
      if (auth.currentUser) {
        const u = auth.currentUser;
        saveCachedUserSession(u);
        setCloudAuthUid(u.uid);
        setUser((prev) => (prev && prev.uid === u.uid ? prev : u));
      } else {
        const offlineCached =
          isDesktopLocalExe() &&
          !explicitSignOutRef.current &&
          typeof navigator !== 'undefined' &&
          navigator.onLine === false
            ? getValidCloudCachedSession()
            : null;
        if (offlineCached) {
          setCloudAuthUid(offlineCached.uid);
          setUser((prev) => (prev && prev.uid === offlineCached.uid ? prev : toSessionUser(offlineCached)));
        } else {
          // Cloud-Only Policy: no live Firebase Cloud user -> require Google Cloud sign-in
          clearCachedUserSession();
          setCloudAuthUid(null);
          setUser(null);
        }
      }
      setAuthReady(true);
    });

    const fastFallback = window.setTimeout(() => {
      if (!cancelled) setAuthReady(true);
    }, 1800);

    const unsub = onAuthStateChanged(auth, (u) => {
      if (cancelled) return;
      window.clearTimeout(fastFallback);
      if (u) {
        setFirebaseAuthChecked(true);
        saveCachedUserSession(u);
        setCloudAuthUid(u.uid);
        setUser((prev) => (prev && prev.uid === u.uid ? prev : u));
        setExplicitSignOut(false);
        setAuthReady(true);
      } else if (authHydrated || explicitSignOutRef.current) {
        const offlineCached =
          isDesktopLocalExe() &&
          !explicitSignOutRef.current &&
          typeof navigator !== 'undefined' &&
          navigator.onLine === false
            ? getValidCloudCachedSession()
            : null;
        setFirebaseAuthChecked(true);
        if (offlineCached) {
          setCloudAuthUid(offlineCached.uid);
          setUser((prev) => (prev && prev.uid === offlineCached.uid ? prev : toSessionUser(offlineCached)));
        } else {
          clearCachedUserSession();
          setCloudAuthUid(null);
          setUser(null);
        }
        setAuthReady(true);
      }
    });

    const keepTokenFresh = () => {
      if (auth.currentUser && navigator.onLine) {
        void auth.currentUser.getIdToken(false).catch(() => {
          // Non-fatal
        });
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') keepTokenFresh();
    };
    window.addEventListener('online', keepTokenFresh);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearTimeout(fastFallback);
      window.removeEventListener('online', keepTokenFresh);
      document.removeEventListener('visibilitychange', handleVisibility);
      unsub();
    };
  }, []);

  if (bridgeMode) {
    return (
      <ErrorBoundary>
        <DesktopAuthBridge />
      </ErrorBoundary>
    );
  }

  if (!authReady || bridgeAuthBusy) {
    return (
      <div className="min-h-dvh bg-[#0B0D11] flex items-center justify-center" dir="rtl">
        <div className="flex items-center gap-3 text-sm text-[#ECCB5F]">
          <div className="w-5 h-5 rounded-full border-2 border-[#D9B23B] border-t-transparent animate-spin" />
          <span>
            {bridgeAuthBusy
              ? 'جارٍ تفعيل حسابك السحابي ومزامنة البيانات...'
              : 'جارٍ تشغيل AMH السحابي...'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {user ? (
        <AmhShell
          user={user}
          cloudAuthUid={cloudAuthUid}
          firebaseAuthChecked={firebaseAuthChecked}
          onReconnectCloud={handleReconnectCloud}
          onSignedOut={() => {
            try {
              if (user?.uid) {
                window.localStorage.removeItem(`amh_last_remote_sync_stamp_${user.uid}`);
                window.localStorage.removeItem(`amh_last_remote_delete_stamp_${user.uid}`);
              }
            } catch {
              // ignore
            }
            setExplicitSignOut(true);
            setCloudAuthUid(null);
            clearCachedUserSession();
            setUser(null);
          }}
        />
      ) : (
        <AuthGate bridgeAuthError={bridgeAuthError} />
      )}
      <PreSendConfirmModal />
    </ErrorBoundary>
  );
}
