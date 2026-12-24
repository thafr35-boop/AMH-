import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BellRing,
  Check,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Laptop,
  Link2,
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  WifiOff,
  Zap,
} from 'lucide-react';
import { signInWithGoogleAndExtractTokens } from '../../lib/firebase';
import { encodeDesktopPairingCode } from '../../lib/desktopPairing';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import {
  buildBuiltInDirectUrl,
  buildGitHubReleaseDirectUrls,
  buildPwaBuilderUrl,
  DEFAULT_DIRECT_APK_PATH,
  DEFAULT_DIRECT_EXE_PATH,
  downloadAndroidApkBuilderZip,
  downloadCloudApkExeAutoBuilderZip,
  downloadCppDesktopZip,
  downloadWindowsDirectInstallerBat,
  downloadWindowsExeBuilderZip,
  getPreferredProductionUrl,
  normalizeDirectDownloadUrl,
  PERMANENT_SHARED_APP_URL,
} from '../../lib/appPackager';
import { APP_VERSION } from '../../lib/version';
import {
  buildAutoSyncPairingUrl,
  getSyncSafetyPreferences,
  PLATFORM_LABELS,
  saveSyncSafetyPreferences,
  subscribeSyncSafetyPreferences,
  SYNC_INTERVAL_OPTIONS,
  type SyncSafetyPreferences,
  type SyncSafetyTelemetry,
} from '../../lib/syncEngine';
import {
  buildAppDownloadShareMessage,
  buildWhatsAppUrl,
} from '../../lib/whatsapp';
import { DailyBackupPanel } from '../DailyBackupPanel';
import { DevicePermissionsPanel } from '../DevicePermissionsPanel';
import type { DailyBackupController } from '../../hooks/useDailyBackup';
import type { PushLocalToCloudResult } from '../../hooks/useAmhData';
import {
  AppUpdateEntry,
  BUILTIN_APP_UPDATES,
  exportToCsv,
  formatMoney,
  ImeiRecord,
  InstallmentContract,
  INVOICE_TYPE_LABELS,
  Invoice,
  LATEST_APP_VERSION,
  makeId,
  NumberConflictEvent,
  Party,
  Product,
  REPAIR_STATUS_LABELS,
  RepairCard,
  resolveLatestAppVersion,
  SyncedDeviceEntry,
  todayISO,
  triggerSafeBrowserDownload,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WorkspaceSettings,
} from '../../types/amh';

interface SyncStateView {
  isOnline: boolean;
  syncingNow: boolean;
  hasPendingWrites: boolean;
  pendingSyncCount?: number;
  lastSyncedAt: string;
  currentDevice: SyncedDeviceEntry;
  effectivePlatformAutoSync: boolean;
  isCloudAuthenticated?: boolean;
  syncError?: string | null;
  lastSyncFailureReason?: string | null;
  safety?: SyncSafetyTelemetry;
}

interface Props {
  settings: WorkspaceSettings;
  userEmail?: string;
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  syncState?: SyncStateView;
  dailyBackup?: DailyBackupController;
  conflictEvents?: NumberConflictEvent[];
  onSyncNow?: () => Promise<void>;
  onFullReconcileNow?: () => Promise<void>;
  onClearPendingQueue?: () => number | void;
  onPushLocalDataNow?: () => Promise<PushLocalToCloudResult>;
  onReconnectCloud?: () => Promise<void> | void;
  onRemoveSyncedDevice?: (deviceId: string) => Promise<void>;
  onOpenDebtCollectorApp?: () => void;
  onSaveSettings: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
}

interface UnifiedMovement {
  id: string;
  module: 'invoice' | 'voucher' | 'repair' | 'installment' | 'collection' | 'imei';
  moduleLabel: string;
  date: string;
  refNo: string;
  title: string;
  party: string;
  amountText: string;
  statusText: string;
  recordedBy: string;
}

const TARGET_LABELS: Record<AppUpdateEntry['target'], string> = {
  all: 'الكل (APK + EXE + ويب)',
  apk: 'أندرويد (APK)',
  exe: 'ويندوز (EXE)',
  web: 'الويب السحابي',
};

function triggerTextDownload(filename: string, content: string, mime = 'application/json') {
  triggerSafeBrowserDownload(filename, content, mime);
}

export function AppDownloadsView({
  settings,
  userEmail,
  invoices,
  vouchers,
  repairs,
  installments,
  parties,
  products,
  imeis,
  syncState,
  dailyBackup,
  conflictEvents = [],
  onSyncNow,
  onFullReconcileNow,
  onClearPendingQueue,
  onPushLocalDataNow,
  onReconnectCloud,
  onRemoveSyncedDevice,
  onOpenDebtCollectorApp,
  onSaveSettings,
}: Props) {
  const currentOrigin = getPreferredProductionUrl();
  const pwa = usePWAInstall();

  const [activeHubTab, setActiveHubTab] = useState<'downloads' | 'cloud' | 'history'>('downloads');
  const [savingSyncToggle, setSavingSyncToggle] = useState(false);
  const [safetyPrefs, setSafetyPrefs] = useState<SyncSafetyPreferences>(() =>
    getSyncSafetyPreferences()
  );
  useEffect(() => subscribeSyncSafetyPreferences(setSafetyPrefs), []);

  const handleToggleSafetyPref = (key: keyof SyncSafetyPreferences, value: boolean) => {
    const next = saveSyncSafetyPreferences({ [key]: value });
    setSafetyPrefs(next);
  };

  const [buildingApkZip, setBuildingApkZip] = useState(false);
  const [buildingExeZip, setBuildingExeZip] = useState(false);
  const [buildingCppZip, setBuildingCppZip] = useState(false);
  const [cppZipError, setCppZipError] = useState('');
  const [buildingCloudZip, setBuildingCloudZip] = useState(false);
  const [githubRepoInput, setGithubRepoInput] = useState('');
  const [githubLinkFeedback, setGithubLinkFeedback] = useState('');
  const [showInstallSteps, setShowInstallSteps] = useState<'none' | 'android' | 'windows'>('none');
  const [packageTargetUrl, setPackageTargetUrl] = useState(currentOrigin);
  const [desktopPairingCode, setDesktopPairingCode] = useState('');
  const [desktopPairingBusy, setDesktopPairingBusy] = useState(false);
  const [desktopPairingError, setDesktopPairingError] = useState('');
  const [pushingLocalNow, setPushingLocalNow] = useState(false);
  const [pushLocalBanner, setPushLocalBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const handleGenerateDesktopPairingCode = async () => {
    setDesktopPairingBusy(true);
    setDesktopPairingError('');
    try {
      const { user, idToken, accessToken } = await signInWithGoogleAndExtractTokens(false);
      if (!idToken && !accessToken) {
        setDesktopPairingError('تعذر استخراج رمز الدخول من Google. يرجى المحاولة مرة أخرى.');
        return;
      }
      const code = encodeDesktopPairingCode({
        idToken,
        accessToken,
        email: user.email || undefined,
      });
      setDesktopPairingCode(code);
    } catch (err) {
      setDesktopPairingError(
        err instanceof Error
          ? err.message
          : 'تعذر إنشاء رمز الربط. تأكد من السماح بالنافذة المنبثقة ثم أعد المحاولة.'
      );
    } finally {
      setDesktopPairingBusy(false);
    }
  };

  const autoSyncEnabled = settings.autoSyncEnabled ?? true;
  const autoSyncApk = settings.autoSyncApk ?? true;
  const autoSyncExe = settings.autoSyncExe ?? true;
  const autoSyncOfflineCache = settings.autoSyncOfflineCache ?? true;
  const autoSyncIntervalSec = Number(settings.autoSyncIntervalSec) || 0;
  const syncedDevices = settings.syncedDevices || [];

  const handleToggleAutoSyncPatch = async (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => {
    setSavingSyncToggle(true);
    try {
      await onSaveSettings(patch);
    } finally {
      setSavingSyncToggle(false);
    }
  };

  const handleDownloadAutoSyncConfig = () => {
    const cfg = {
      app: settings.companyName,
      version: appVersion || LATEST_APP_VERSION,
      cloudOrigin: packageTargetUrl,
      autoSyncEnabled,
      autoSyncApk,
      autoSyncExe,
      autoSyncOfflineCache,
      autoSyncIntervalSec,
      apkPairingUrl: buildAutoSyncPairingUrl(packageTargetUrl, 'apk'),
      exePairingUrl: buildAutoSyncPairingUrl(packageTargetUrl, 'exe'),
      exportedAt: new Date().toISOString(),
    };
    triggerTextDownload(
      `AMH-AutoSync-EXE-APK-Config.json`,
      JSON.stringify(cfg, null, 2),
      'application/json'
    );
  };

  const [apkUrl, setApkUrl] = useState(settings.apkDownloadUrl || '');
  const [exeUrl, setExeUrl] = useState(settings.exeDownloadUrl || '');
  const [appVersion, setAppVersion] = useState(resolveLatestAppVersion(settings.appVersion));
  const [savingLinks, setSavingLinks] = useState(false);
  const [savedLinksNotice, setSavedLinksNotice] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setApkUrl(settings.apkDownloadUrl || '');
    setExeUrl(settings.exeDownloadUrl || '');
    setAppVersion(resolveLatestAppVersion(settings.appVersion));
  }, [settings.apkDownloadUrl, settings.exeDownloadUrl, settings.appVersion]);

  const normalizedApk = useMemo(() => normalizeDirectDownloadUrl(apkUrl), [apkUrl]);
  const normalizedExe = useMemo(() => normalizeDirectDownloadUrl(exeUrl), [exeUrl]);
  const builtInApkFullUrl = useMemo(
    () => buildBuiltInDirectUrl(packageTargetUrl, 'apk'),
    [packageTargetUrl]
  );
  const builtInExeFullUrl = useMemo(
    () => buildBuiltInDirectUrl(packageTargetUrl, 'exe'),
    [packageTargetUrl]
  );
  const effectiveApkHref = normalizedApk.url || `${DEFAULT_DIRECT_APK_PATH}?v=${encodeURIComponent(appVersion || LATEST_APP_VERSION)}-r3`;
  const effectiveApkShareUrl = normalizedApk.url || builtInApkFullUrl;
  const effectiveExeHref = normalizedExe.url || `${DEFAULT_DIRECT_EXE_PATH}?v=${encodeURIComponent(appVersion || LATEST_APP_VERSION)}-setup-v9-complete`;
  const effectiveExeShareUrl = normalizedExe.url || builtInExeFullUrl;
  const pwaBuilderUrl = useMemo(() => buildPwaBuilderUrl(packageTargetUrl), [packageTargetUrl]);

  const handleDownloadApkBuilder = async () => {
    setBuildingApkZip(true);
    try {
      await downloadAndroidApkBuilderZip({
        companyName: settings.companyName,
        appVersion: appVersion || LATEST_APP_VERSION,
        targetUrl: packageTargetUrl,
        companyPhone: settings.companyPhone,
      });
    } finally {
      setBuildingApkZip(false);
    }
  };

  const handleDownloadExeBuilder = async () => {
    setBuildingExeZip(true);
    try {
      await downloadWindowsExeBuilderZip({
        companyName: settings.companyName,
        appVersion: appVersion || LATEST_APP_VERSION,
        targetUrl: packageTargetUrl,
        companyPhone: settings.companyPhone,
      });
    } finally {
      setBuildingExeZip(false);
    }
  };

  const handleDownloadCppDesktopZip = async () => {
    setBuildingCppZip(true);
    setCppZipError('');
    try {
      await downloadCppDesktopZip(APP_VERSION);
    } catch (err) {
      setCppZipError(err instanceof Error ? err.message : 'تعذر تحميل مشروع C++');
    } finally {
      setBuildingCppZip(false);
    }
  };

  const handleDownloadCloudAutoBuilder = async () => {
    setBuildingCloudZip(true);
    try {
      await downloadCloudApkExeAutoBuilderZip({
        companyName: settings.companyName,
        appVersion: appVersion || LATEST_APP_VERSION,
        targetUrl: packageTargetUrl,
        companyPhone: settings.companyPhone,
      });
    } finally {
      setBuildingCloudZip(false);
    }
  };

  const handleApplyGitHubRepo = async () => {
    const parsed = buildGitHubReleaseDirectUrls(githubRepoInput);
    if (!parsed.valid) {
      setGithubLinkFeedback('يرجى إدخال اسم المستودع بصيغة صحيحة مثل: username/amh-accounting');
      return;
    }
    setGithubLinkFeedback('');
    setApkUrl(parsed.apkUrl);
    setExeUrl(parsed.exeUrl);
    setSavingLinks(true);
    try {
      await onSaveSettings({
        apkDownloadUrl: parsed.apkUrl,
        exeDownloadUrl: parsed.exeUrl,
        appVersion: appVersion.trim() || LATEST_APP_VERSION,
      });
      setGithubLinkFeedback(
        `تم ربط وحفظ روابط التحميل المباشرة لملفي AMH-Accounting.apk و AMH-Accounting-Setup.exe من ${parsed.slug} بنجاح ✓`
      );
      setSavedLinksNotice(true);
      setTimeout(() => setSavedLinksNotice(false), 3000);
    } finally {
      setSavingLinks(false);
    }
  };

  const handleDownloadWindowsDirectInstaller = () => {
    downloadWindowsDirectInstallerBat({
      companyName: settings.companyName,
      appVersion: appVersion || LATEST_APP_VERSION,
      targetUrl: packageTargetUrl,
      companyPhone: settings.companyPhone,
    });
  };

  // Add New Release / Update Form
  const [updVersion, setUpdVersion] = useState(resolveLatestAppVersion(settings.appVersion));
  const [updTarget, setUpdTarget] = useState<AppUpdateEntry['target']>('all');
  const [updTitle, setUpdTitle] = useState('');
  const [updDetails, setUpdDetails] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);

  // Movement Feed Filters
  const [moduleFilter, setModuleFilter] = useState<'all' | UnifiedMovement['module']>('all');
  const [moveSearch, setMoveSearch] = useState('');

  const allUpdates = useMemo(() => {
    const custom = settings.appUpdates || [];
    const seen = new Set(custom.map((u) => u.id));
    return [...custom, ...BUILTIN_APP_UPDATES.filter((b) => !seen.has(b.id))];
  }, [settings.appUpdates]);

  // Unified real-time movement feed across ALL modules
  const movements = useMemo<UnifiedMovement[]>(() => {
    const list: UnifiedMovement[] = [];

    for (const inv of invoices) {
      list.push({
        id: `inv-${inv.id}`,
        module: 'invoice',
        moduleLabel: INVOICE_TYPE_LABELS[inv.invoiceType],
        date: inv.date || '',
        refNo: inv.invoiceNo,
        title: `${INVOICE_TYPE_LABELS[inv.invoiceType]} (${inv.items.length} صنف)`,
        party: inv.partyName,
        amountText: formatMoney(inv.total, inv.currency),
        statusText: inv.remainingAmount > 0 ? `آجل / متبقي ${formatMoney(inv.remainingAmount, inv.currency)}` : 'مدفوع بالكامل',
        recordedBy: inv.recordedBy || 'المدير',
      });
    }

    for (const v of vouchers) {
      list.push({
        id: `vch-${v.id}`,
        module: 'voucher',
        moduleLabel: VOUCHER_TYPE_LABELS[v.voucherType],
        date: v.date || '',
        refNo: v.voucherNo,
        title: v.description,
        party: v.partyName || 'حساب عام',
        amountText: formatMoney(v.totalAmount, v.currency),
        statusText: v.status === 'posted' ? 'مرحّل محاسبياً' : 'معكوس',
        recordedBy: v.recordedBy || 'المدير',
      });
    }

    for (const r of repairs) {
      list.push({
        id: `rep-${r.id}`,
        module: 'repair',
        moduleLabel: 'ورشة الصيانة',
        date: r.deliveredAt || r.expectedDeliveryDate || todayISO(),
        refNo: r.ticketNo,
        title: `${r.deviceModel} — ${r.reportedFault}`,
        party: r.customerName,
        amountText: formatMoney(r.totalCost, settings.baseCurrency),
        statusText: REPAIR_STATUS_LABELS[r.status],
        recordedBy: r.recordedBy || 'المدير',
      });
    }

    for (const ins of installments) {
      list.push({
        id: `ins-${ins.id}`,
        module: 'installment',
        moduleLabel: 'عقود التقسيط',
        date: ins.nextDueDate || todayISO(),
        refNo: ins.contractNo,
        title: `تقسيط ${ins.deviceName} (${ins.monthsCount} شهر)`,
        party: ins.customerName,
        amountText: formatMoney(ins.remainingTotal, settings.baseCurrency),
        statusText:
          ins.status === 'completed'
            ? 'مكتمل'
            : ins.status === 'overdue'
            ? 'قسط متأخر'
            : 'نشط',
        recordedBy: ins.recordedBy || 'المدير',
      });
    }

    for (const p of parties) {
      if (p.lastReminderSentAt || (p.balance > 0 && p.debtReminderEnabled)) {
        list.push({
          id: `col-${p.id}`,
          module: 'collection',
          moduleLabel: 'تحصيل الديون',
          date: (p.lastReminderSentAt || p.nextReminderDate || todayISO()).slice(0, 10),
          refNo: p.accountCode || '1201',
          title: p.lastReminderSentAt
            ? `تذكير تحصيل مرسل (${p.lastReminderSentAt})`
            : `جدول تحصيل تلقائي (${p.nextReminderDate || 'نشط'})`,
          party: p.name,
          amountText: formatMoney(Math.max(0, p.balance), settings.baseCurrency),
          statusText: p.debtReminderEnabled ? 'تذكير مفعّل' : 'متابعة يدوية',
          recordedBy: 'تطبيق التحصيل',
        });
      }
    }

    for (const im of imeis) {
      list.push({
        id: `imei-${im.id}`,
        module: 'imei',
        moduleLabel: 'حركة IMEI',
        date: im.saleDate || im.purchaseDate || todayISO(),
        refNo: im.imei,
        title: `${im.productName}${im.color ? ` (${im.color})` : ''}`,
        party: im.customerName || im.supplierName || 'المخزون',
        amountText: formatMoney(im.salePrice ?? im.purchasePrice, settings.baseCurrency),
        statusText: im.status,
        recordedBy: 'المدير',
      });
    }

    return list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [invoices, vouchers, repairs, installments, parties, imeis, settings.baseCurrency]);

  const filteredMovements = useMemo(() => {
    const q = moveSearch.trim().toLowerCase();
    return movements.filter((m) => {
      if (moduleFilter !== 'all' && m.module !== moduleFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.party.toLowerCase().includes(q) ||
        m.refNo.toLowerCase().includes(q) ||
        m.recordedBy.toLowerCase().includes(q) ||
        m.moduleLabel.toLowerCase().includes(q)
      );
    });
  }, [movements, moduleFilter, moveSearch]);

  const handleSaveLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLinks(true);
    try {
      const cleanApk = normalizeDirectDownloadUrl(apkUrl).url;
      const cleanExe = normalizeDirectDownloadUrl(exeUrl).url;
      await onSaveSettings({
        apkDownloadUrl: cleanApk,
        exeDownloadUrl: cleanExe,
        appVersion: appVersion.trim() || LATEST_APP_VERSION,
      });
      setApkUrl(cleanApk);
      setExeUrl(cleanExe);
      setSavedLinksNotice(true);
      setTimeout(() => setSavedLinksNotice(false), 3000);
    } finally {
      setSavingLinks(false);
    }
  };

  const handleAddUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updTitle.trim()) return;
    setSavingUpdate(true);
    try {
      const nextEntry: AppUpdateEntry = {
        id: makeId('upd'),
        version: updVersion.trim() || appVersion || LATEST_APP_VERSION,
        date: todayISO(),
        title: updTitle.trim(),
        details: updDetails.trim() || 'تحديث شامل ومزامنة كافة الحركات تلقائياً.',
        target: updTarget,
      };
      const nextList = [nextEntry, ...(settings.appUpdates || [])].slice(0, 30);
      await onSaveSettings({
        appVersion: nextEntry.version,
        appUpdates: nextList,
      });
      setAppVersion(nextEntry.version);
      setUpdTitle('');
      setUpdDetails('');
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleDeleteCustomUpdate = async (id: string) => {
    const nextList = (settings.appUpdates || []).filter((u) => u.id !== id);
    await onSaveSettings({ appUpdates: nextList });
  };

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleDownloadFullSyncBundle = () => {
    const bundle = {
      app: settings.companyName,
      version: appVersion || LATEST_APP_VERSION,
      syncedAt: new Date().toISOString(),
      cloudWebUrl: packageTargetUrl,
      apkDownloadUrl: normalizedApk.url || null,
      exeDownloadUrl: normalizedExe.url || null,
      updates: allUpdates,
      summary: {
        invoicesCount: invoices.length,
        vouchersCount: vouchers.length,
        repairsCount: repairs.length,
        installmentsCount: installments.length,
        customersAndSuppliersCount: parties.length,
        productsCount: products.length,
        imeisCount: imeis.length,
        totalMovementsCount: movements.length,
      },
      movements,
    };
    triggerTextDownload(
      `AMH-App-Updates-Movements-v${appVersion || LATEST_APP_VERSION}.json`,
      JSON.stringify(bundle, null, 2),
      'application/json'
    );
  };

  const handleExportMovementsCsv = () => {
    exportToCsv(
      `AMH-All-Movements-${todayISO()}.csv`,
      ['التاريخ', 'القسم', 'المرجع', 'التفاصيل', 'الطرف / العميل', 'المبلغ', 'الحالة'],
      filteredMovements.map((m) => [
        m.date,
        m.moduleLabel,
        m.refNo,
        m.title,
        m.party,
        m.amountText,
        m.statusText,
      ])
    );
  };

  const countryCode = settings.whatsappCountryCode || '967';
  const sharePhone = settings.managerReminderPhone || settings.companyPhone || '+967771418679';
  const shareBothWaUrl = buildWhatsAppUrl(
    sharePhone,
    buildAppDownloadShareMessage(
      'both',
      {
        ...settings,
        apkDownloadUrl: effectiveApkShareUrl,
        exeDownloadUrl: effectiveExeShareUrl,
        appVersion,
      },
      packageTargetUrl
    ),
    countryCode
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            مركز تحميل التطبيق (APK و EXE) وسجل التحديثات والحركات
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            روابط تحميل مباشرة لتطبيق الأندرويد (APK) وبرنامج الويندوز (EXE) مع مزامنة سحابية فورية تضيف كل تحديث وكل حركة تلقائياً
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadFullSyncBundle}
            className="px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5" />
            <span>تحميل حزمة التحديثات والحركات (JSON)</span>
          </button>
          <a
            href={shareBothWaUrl}
            className="px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>مشاركة روابط التطبيق واتساب</span>
          </a>
        </div>
      </div>

      {/* Unified Segmented Tabs */}
      <div className="amh-seg-track amh-seg-scroll">
        <button
          type="button"
          onClick={() => setActiveHubTab('downloads')}
          className={`amh-seg-btn-base ${
            activeHubTab === 'downloads' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>التحميل والتثبيت (Setup EXE و APK)</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveHubTab('cloud')}
          className={`amh-seg-btn-base ${
            activeHubTab === 'cloud' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Cloud className="w-3.5 h-3.5 shrink-0" />
          <span>الربط السحابي والمزامنة والأذونات</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveHubTab('history')}
          className={`amh-seg-btn-base ${
            activeHubTab === 'history' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>النسخ الاحتياطي وسجل التحديثات والحركات ({allUpdates.length})</span>
        </button>
      </div>

      {/* Embedded Local UI & Permissions Architecture Highlight */}
      {activeHubTab === 'cloud' && (
      <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 border border-indigo-200 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-indigo-700" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-sm font-bold text-indigo-950">
              الواجهات والتبويبات والأزرار والأذونات مدمجة 100% داخل التطبيق — البيانات فقط سحابية
            </h2>
            <p className="text-xs text-indigo-900/90 leading-relaxed">
              جميع التبويبات والأزرار والنوافذ وأذونات الجهاز (الكاميرا، التخزين الدائم، الإشعارات،
              مشاركة PDF) تعمل محلياً من داخل التطبيق نفسه بسرعة 0 مللي ثانية حتى بدون إنترنت، بينما
              تتزامن <strong>البيانات المحاسبية فقط</strong> (الفواتير، السندات، العملاء، المخزون، الصيانة)
              تلقائياً مع السحابة.
            </p>
          </div>
        </div>
      </div>
      )}

      {/* Built-in App Device Permissions Manager */}
      {activeHubTab === 'cloud' && <DevicePermissionsPanel compact />}

      {/* Interactive Cross-Platform Auto-Sync Control Center (Web + APK + EXE) */}
      {activeHubTab === 'cloud' && (
      <div className="bg-white border-2 border-sky-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-200">
          <div className="flex items-start gap-3">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                autoSyncEnabled
                  ? 'bg-sky-50 border-sky-200 text-sky-700'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              {syncState && !syncState.isOnline ? (
                <WifiOff className="w-6 h-6 text-amber-600" />
              ) : (
                <Cloud className="w-6 h-6" />
              )}
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                المزامنة التلقائية بين التطبيق والنظام (EXE و APK)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                ربط فوري ومستمر بين نسخة الويندوز (EXE) وتطبيق الأندرويد (APK) والويب السحابي — مع حفظ تلقائي عند انقطاع الإنترنت ورفع فوري فور عودة الشبكة
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingSyncToggle}
              onClick={() =>
                void handleToggleAutoSyncPatch({ autoSyncEnabled: !autoSyncEnabled })
              }
              className={`px-3.5 py-2 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
                autoSyncEnabled
                  ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                  : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
              }`}
            >
              {autoSyncEnabled ? 'المزامنة التلقائية: مفعّلة ✓' : 'المزامنة التلقائية: متوقفة'}
            </button>

            {syncState?.isCloudAuthenticated === false && onReconnectCloud && (
              <button
                type="button"
                onClick={() => void onReconnectCloud()}
                className="px-3.5 py-2 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CloudOff className="w-3.5 h-3.5" />
                <span>ربط السحابة بحساب Google</span>
              </button>
            )}

            {onPushLocalDataNow && (
              <button
                type="button"
                disabled={syncState?.syncingNow || pushingLocalNow}
                onClick={async () => {
                  setPushingLocalNow(true);
                  setPushLocalBanner(null);
                  try {
                    const res = await onPushLocalDataNow();
                    if (res.error) {
                      setPushLocalBanner({ kind: 'error', text: res.error });
                    } else if (res.pushedCount > 0) {
                      setPushLocalBanner({
                        kind: 'success',
                        text: `تم رفع ${res.pushedCount} سجل بنجاح من هذا الجهاز إلى السحابة وسيظهر الآن على الكمبيوتر والهاتف ✓`,
                      });
                    } else {
                      setPushLocalBanner({
                        kind: 'success',
                        text: `جميع السجلات المحلية (${res.alreadySyncedCount} سجل) متطابقة ومرفوعة على السحابة ✓`,
                      });
                    }
                  } finally {
                    setPushingLocalNow(false);
                  }
                }}
                className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-indigo-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CloudUpload className={`w-3.5 h-3.5 ${pushingLocalNow ? 'animate-bounce' : ''}`} />
                <span>{pushingLocalNow ? 'جارٍ الرفع للسحابة...' : 'رفع بيانات هذا الجهاز للسحابة الآن'}</span>
              </button>
            )}

            {onSyncNow && (
              <button
                type="button"
                disabled={syncState?.syncingNow || pushingLocalNow}
                onClick={() => void onSyncNow()}
                className="px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncState?.syncingNow ? 'animate-spin' : ''}`}
                />
                <span>{syncState?.syncingNow ? 'جارٍ المزامنة...' : 'مزامنة فورية الآن'}</span>
              </button>
            )}
          </div>
        </div>

        {pushLocalBanner && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold ${
              pushLocalBanner.kind === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            {pushLocalBanner.text}
          </div>
        )}

        {/* Auto-Sync Platform Switches & Cadence */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-emerald-300">
            <input
              type="checkbox"
              disabled={!autoSyncEnabled || savingSyncToggle}
              checked={autoSyncApk}
              onChange={(e) =>
                void handleToggleAutoSyncPatch({ autoSyncApk: e.target.checked })
              }
              className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
            />
            <div>
              <div className="font-bold text-slate-900">مزامنة تطبيق الأندرويد (APK)</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                تحديث الفواتير والأرصدة تلقائياً على الهاتف
              </div>
            </div>
          </label>

          <label className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-sky-300">
            <input
              type="checkbox"
              disabled={!autoSyncEnabled || savingSyncToggle}
              checked={autoSyncExe}
              onChange={(e) =>
                void handleToggleAutoSyncPatch({ autoSyncExe: e.target.checked })
              }
              className="w-4 h-4 mt-0.5 accent-sky-700 shrink-0"
            />
            <div>
              <div className="font-bold text-slate-900">مزامنة برنامج الويندوز (EXE)</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                مزامنة فورية مع أجهزة الكمبيوتر والكاشير
              </div>
            </div>
          </label>

          <label className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-indigo-300">
            <input
              type="checkbox"
              disabled={!autoSyncEnabled || savingSyncToggle}
              checked={autoSyncOfflineCache}
              onChange={(e) =>
                void handleToggleAutoSyncPatch({ autoSyncOfflineCache: e.target.checked })
              }
              className="w-4 h-4 mt-0.5 accent-indigo-700 shrink-0"
            />
            <div>
              <div className="font-bold text-slate-900">العمل أوفلاين + رفع تلقائي</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                حفظ العمليات محلياً ورفعها فور عودة الإنترنت
              </div>
            </div>
          </label>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
            <label className="block font-bold text-slate-900">وتيرة المزامنة التلقائية</label>
            <select
              disabled={!autoSyncEnabled || savingSyncToggle}
              value={autoSyncIntervalSec}
              onChange={(e) =>
                void handleToggleAutoSyncPatch({
                  autoSyncIntervalSec: Number(e.target.value) || 0,
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              {SYNC_INTERVAL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Auto-Sync Pairing Links & Config File for EXE / APK */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
          <div className="text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              الجهاز الحالي:{' '}
              <strong className="text-slate-900">
                {syncState ? PLATFORM_LABELS[syncState.currentDevice.platform] : 'الويب السحابي'}
              </strong>
            </span>
            <span>·</span>
            <span>
              آخر مزامنة:{' '}
              <strong className="font-mono-num text-slate-900" dir="ltr">
                {syncState?.lastSyncedAt || settings.lastCloudSyncAt || '—'}
              </strong>
            </span>
            <span>·</span>
            <span className="font-mono-num text-sky-900 font-semibold">
              {movements.length} حركة متزامنة
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                void handleCopy('pair-apk', buildAutoSyncPairingUrl(currentOrigin, 'apk'))
              }
              className="px-2.5 py-1.5 font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md hover:bg-emerald-100 inline-flex items-center gap-1 whitespace-nowrap"
            >
              {copiedKey === 'pair-apk' ? <Check className="w-3 h-3" /> : <Smartphone className="w-3 h-3" />}
              <span>{copiedKey === 'pair-apk' ? 'تم النسخ' : 'نسخ رابط الربط التلقائي APK'}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void handleCopy('pair-exe', buildAutoSyncPairingUrl(currentOrigin, 'exe'))
              }
              className="px-2.5 py-1.5 font-semibold bg-sky-50 text-sky-800 border border-sky-200 rounded-md hover:bg-sky-100 inline-flex items-center gap-1 whitespace-nowrap"
            >
              {copiedKey === 'pair-exe' ? <Check className="w-3 h-3" /> : <Laptop className="w-3 h-3" />}
              <span>{copiedKey === 'pair-exe' ? 'تم النسخ' : 'نسخ رابط الربط التلقائي EXE'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadAutoSyncConfig}
              className="px-2.5 py-1.5 font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <FileJson className="w-3 h-3" />
              <span>ملف الربط (EXE/APK)</span>
            </button>
          </div>
        </div>

        {/* Connected Devices List */}
        {syncedDevices.length > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-bold text-slate-800">
              الأجهزة المرتبطة والمزامنة تلقائياً ({syncedDevices.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {syncedDevices.map((dev) => {
                const isCurrent = syncState?.currentDevice.deviceId === dev.deviceId;
                return (
                  <div
                    key={dev.deviceId}
                    className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      isCurrent
                        ? 'bg-sky-50/70 border-sky-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {dev.platform === 'apk' ? (
                        <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : dev.platform === 'exe' ? (
                        <Laptop className="w-4 h-4 text-sky-700 shrink-0" />
                      ) : (
                        <Globe className="w-4 h-4 text-slate-600 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {dev.deviceName}
                          {isCurrent ? ' (هذا الجهاز)' : ''}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono-num" dir="ltr">
                          {dev.platform.toUpperCase()} · v{dev.appVersion} · {dev.lastSyncedAt}
                        </div>
                      </div>
                    </div>
                    {!isCurrent && onRemoveSyncedDevice && (
                      <button
                        type="button"
                        onClick={() => void onRemoveSyncedDevice(dev.deviceId)}
                        className="p-1 text-slate-400 hover:text-red-600 shrink-0"
                        title="إزالة الجهاز من قائمة المزامنة"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {/* Smart & Safe Phone ↔ Computer Sync Protection Panel */}
        <div className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl text-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-emerald-200/80">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-100 border border-emerald-200 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-emerald-700" />
              </div>
              <div>
                <div className="font-display font-bold text-sm text-emerald-950 flex flex-wrap items-center gap-2">
                  <span>المزامنة الذكية والآمنة بين الهاتف والكمبيوتر</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-600 text-white">
                    {syncState?.isCloudAuthenticated !== false
                      ? 'قفل الحساب الموثّق ✓'
                      : 'الوضع المحلي الآمن'}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-900 mt-0.5">
                  {userEmail ? (
                    <>
                      مربوط حصرياً بحساب{' '}
                      <strong className="font-mono-num" dir="ltr">
                        {userEmail}
                      </strong>{' '}
                      — لا يمكن مزامنة أي جهاز إلا بعد التحقق من تطابق الحساب.
                    </>
                  ) : (
                    'تحقق مستمر من الهوية السحابية ومنع الكتابة العكسية أو المسح المفاجئ.'
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onSyncNow && (
                <button
                  type="button"
                  disabled={syncState?.syncingNow}
                  onClick={() => void onSyncNow()}
                  className="px-3 py-1.5 text-[11px] font-bold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncState?.syncingNow ? 'animate-spin' : ''}`}
                  />
                  <span>{syncState?.syncingNow ? 'جارٍ المزامنة...' : 'مزامنة الآن'}</span>
                </button>
              )}
              {onFullReconcileNow && (
                <button
                  type="button"
                  disabled={syncState?.syncingNow}
                  onClick={() => void onFullReconcileNow()}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-white text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>فحص كامل</span>
                </button>
              )}
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-semibold">
            وضع المزامنة الحالي:{' '}
            <span className="font-bold">
              مزامنة لحظية عبر الخادم الوسيط (Relay) + مطابقة سحابية ({autoSyncIntervalSec === 0 ? 'يدوي عند الضغط' : autoSyncIntervalSec < 60 ? `كل ${autoSyncIntervalSec} ثانية` : autoSyncIntervalSec === 60 ? 'كل دقيقة' : 'كل ساعة تلقائياً'})
            </span>{' '}
            — الكمبيوتر هو المرجع الأساسي، والهاتف يجلب جميع التحديثات تلقائياً عند التشغيل وعند عودة الإنترنت أو الضغط على «مزامنة الآن».
          </div>

          {/* Smart Sync Safety Status Chips */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="bg-white/90 border border-emerald-200 rounded-lg px-2.5 py-2">
              <div className="text-slate-500">عمليات بانتظار الرفع</div>
              <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                {syncState?.pendingSyncCount ?? 0} عملية
              </div>
            </div>
            <div className="bg-white/90 border border-emerald-200 rounded-lg px-2.5 py-2">
              <div className="text-slate-500">سجلات محمية بالتوقيت</div>
              <div className="font-mono-num font-bold text-emerald-800 mt-0.5">
                {syncState?.safety?.protectedDocsCount ?? 0} سجل
              </div>
            </div>
            <div className="bg-white/90 border border-emerald-200 rounded-lg px-2.5 py-2">
              <div className="text-slate-500">محاولات مسح تم صدّها</div>
              <div className="font-mono-num font-bold text-amber-800 mt-0.5">
                {syncState?.safety?.antiWipeBlockedCount ?? 0} حالة
              </div>
            </div>
            <div className="bg-white/90 border border-emerald-200 rounded-lg px-2.5 py-2">
              <div className="text-slate-500">حالة آخر تطابق</div>
              <div className="font-mono-num font-bold text-slate-900 mt-0.5 truncate">
                {syncState?.safety?.lastSyncSummary || (syncState?.lastSyncedAt ? `✓ ${syncState.lastSyncedAt}` : 'جاهز')}
              </div>
            </div>
          </div>

          {syncState?.safety?.lastGuardNotice && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-semibold flex items-start justify-between gap-2">
              <span>{syncState.safety.lastGuardNotice}</span>
              {syncState.safety.lastGuardAt && (
                <span className="font-mono-num text-[10px] text-amber-700 shrink-0" dir="ltr">
                  {syncState.safety.lastGuardAt}
                </span>
              )}
            </div>
          )}

          {(syncState?.syncError || (syncState?.pendingSyncCount ?? 0) > 0) && (
            <div className="px-3 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-[11px] flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">
                {syncState?.syncError ||
                  syncState?.lastSyncFailureReason ||
                  `يوجد ${syncState?.pendingSyncCount ?? 0} سجل محلي بانتظار الرفع عند المزامنة القادمة.`}
              </div>
              {onClearPendingQueue && (syncState?.pendingSyncCount ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => onClearPendingQueue()}
                  className="px-2.5 py-1 text-[10px] font-bold bg-white text-rose-700 border border-rose-300 rounded-md hover:bg-rose-100 whitespace-nowrap"
                >
                  تفريغ الطابور العالق ({syncState?.pendingSyncCount ?? 0})
                </button>
              )}
            </div>
          )}

          {/* Interactive Smart Protection Switches */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
            <label className="p-2.5 bg-white border border-emerald-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-emerald-400">
              <input
                type="checkbox"
                checked={safetyPrefs.antiWipeGuard}
                onChange={(e) => handleToggleSafetyPref('antiWipeGuard', e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-emerald-700 shrink-0"
              />
              <div>
                <div className="font-bold text-slate-900">درع منع المسح المفاجئ (Anti-Wipe Shield)</div>
                <div className="text-slate-600 mt-0.5">
                  يمنع السحب الفارغ أو النقص الجماعي المفاجئ من حذف الفواتير والسندات المحلية عن طريق الخطأ.
                </div>
              </div>
            </label>

            <label className="p-2.5 bg-white border border-emerald-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-emerald-400">
              <input
                type="checkbox"
                checked={safetyPrefs.timestampConflictGuard}
                onChange={(e) => handleToggleSafetyPref('timestampConflictGuard', e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-emerald-700 shrink-0"
              />
              <div>
                <div className="font-bold text-slate-900">حماية التعديلات الأحدث بالتوقيت (Smart Merge)</div>
                <div className="text-slate-600 mt-0.5">
                  لا تستبدل السحابة أي فاتورة أو سند تم تعديله محلياً قبل ثوانٍ، وتعيد جدولته للرفع بأمان.
                </div>
              </div>
            </label>

            <label className="p-2.5 bg-white border border-emerald-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-emerald-400">
              <input
                type="checkbox"
                checked={safetyPrefs.autoResolveNumberConflicts}
                onChange={(e) => handleToggleSafetyPref('autoResolveNumberConflicts', e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-emerald-700 shrink-0"
              />
              <div>
                <div className="font-bold text-slate-900">حل تعارض أرقام الهاتف والكمبيوتر تلقائياً</div>
                <div className="text-slate-600 mt-0.5">
                  عند العمل أوفلاين على الجهازين معاً، يحتفظ الكمبيوتر برقمه وتُعاد ترقيم فاتورة/سند الهاتف تلقائياً مع القيود والـ IMEI.
                </div>
              </div>
            </label>

            <label className="p-2.5 bg-white border border-emerald-200 rounded-lg flex items-start gap-2.5 cursor-pointer hover:border-emerald-400">
              <input
                type="checkbox"
                checked={safetyPrefs.crossTabCoordination}
                onChange={(e) => handleToggleSafetyPref('crossTabCoordination', e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-emerald-700 shrink-0"
              />
              <div>
                <div className="font-bold text-slate-900">تحديث النوافذ المفتوحة لحظياً (Cross-Tab Sync)</div>
                <div className="text-slate-600 mt-0.5">
                  ينسق أي حفظ أو مزامنة بين نوافذ المتصفح وتطبيق سطح المكتب فوراً لمنع التضارب.
                </div>
              </div>
            </label>
          </div>

          {syncState?.safety?.lastGuardNotice && (
            <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg text-[11px] text-amber-950 font-semibold flex items-center justify-between gap-2">
              <span>{syncState.safety.lastGuardNotice}</span>
              {syncState.safety.lastGuardAt && (
                <span className="font-mono-num text-[10px] opacity-80" dir="ltr">
                  {syncState.safety.lastGuardAt}
                </span>
              )}
            </div>
          )}

          {conflictEvents.length > 0 && (
            <div className="pt-2 border-t border-emerald-200/80 flex flex-wrap gap-x-4 gap-y-1 font-mono-num text-[11px] text-sky-900 bg-sky-50/80 rounded-lg p-2.5 border border-sky-200">
              {conflictEvents.slice(0, 5).map((ev) => (
                <span key={ev.id}>
                  تم إعادة ترقيم {ev.entityType === 'invoice' ? 'فاتورة' : 'سند'} الهاتف: {ev.oldNo}{' '}
                  ← <strong>{ev.newNo}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      )}

      {/* Automatic Daily Dual-Vault Backup (Local Device + Google Account Cloud) */}
      {activeHubTab === 'history' && dailyBackup && <DailyBackupPanel backup={dailyBackup} />}

      {/* Direct Ready-to-Install Native APK & EXE Download Cards */}
      {activeHubTab === 'downloads' && (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Android APK Card */}
        <div className="bg-white border-2 border-emerald-300 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-xs">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                  <Smartphone className="w-6 h-6 text-emerald-700" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    التطبيق الموحّد للأندرويد (AMH-Accounting.apk)
                  </h2>
                  <p className="text-xs text-slate-500">
                    تطبيق واحد متكامل يجمع المحاسبة + تحصيل الديون + وضع المحاسب سوفت + محرك Auto-Text SMS المدمج + إشعارات وتذكيرات شريط الإشعارات (أندرويد 5.0 – 16)
                  </p>
                </div>
              </div>
              <span className="font-mono-num text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md shrink-0">
                UNIFIED APK · v{appVersion || LATEST_APP_VERSION}
              </span>
            </div>

            {/* Direct APK URL Display */}
            <div className="text-[11px] text-slate-600 bg-emerald-50/50 border border-emerald-200 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-950">رابط التحميل المباشر للتطبيق الموحّد (.APK):</span>
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded">
                  شامل المحاسبة + تحصيل الديون + Auto-Text ✓
                </span>
              </div>
              <div className="font-mono-num break-all text-emerald-900 font-medium select-all" dir="ltr">
                {effectiveApkShareUrl}
              </div>
            </div>

            {/* Primary Direct APK Download Button */}
            <div className="space-y-2">
              <a
                href={effectiveApkHref}
                download="AMH-Accounting.apk"
                className="w-full px-4 py-3 text-sm font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center justify-center gap-2 whitespace-nowrap shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>تحميل ملف AMH-Accounting.apk الموحّد مباشرة الآن</span>
              </a>

              {onOpenDebtCollectorApp && (
                <button
                  type="button"
                  onClick={onOpenDebtCollectorApp}
                  className="w-full px-3 py-2.5 text-xs font-bold bg-amber-50 text-amber-950 border border-amber-300 rounded-lg hover:bg-amber-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <BellRing className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>فتح شاشة تحصيل الديون والمحاسب سوفت الآن</span>
                </button>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setShowInstallSteps(showInstallSteps === 'android' ? 'none' : 'android')
                  }
                  className="px-3 py-2 text-xs font-semibold bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-lg hover:bg-emerald-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span>خطوات التثبيت اليدوي على الهاتف</span>
                </button>
                <button
                  type="button"
                  disabled={buildingApkZip}
                  onClick={() => void handleDownloadApkBuilder()}
                  className="px-3 py-2 text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <FileArchive className="w-3.5 h-3.5 shrink-0" />
                  <span>{buildingApkZip ? 'جارٍ التجهيز...' : 'تحميل كود المشروع SEND_SMS (.ZIP)'}</span>
                </button>
              </div>

              {showInstallSteps === 'android' && (
                <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-lg text-[11px] text-emerald-950 space-y-1.5 leading-relaxed">
                  <div className="font-bold">طريقة تثبيت AMH-Accounting.apk الموحّد يدوياً على الأندرويد:</div>
                  <div>
                    1. اضغط على الزر الأخضر <strong>«تحميل ملف AMH-Accounting.apk الموحّد مباشرة الآن»</strong>.
                  </div>
                  <div>
                    2. افتح الملف المُنزَّل من الإشعارات أو من <strong>مدير الملفات ← التنزيلات (Downloads)</strong>.
                  </div>
                  <div>
                    3. إذا طلب الهاتف إذن التثبيت من مصادر خارجية، فعّل خيار <strong>«السماح من هذا المصدر»</strong> ثم اضغط <strong>تثبيت (Install)</strong>، ثم وافق على إذن الإشعارات والرسائل النصية ليصل التذكير إلى شريط الإشعارات مباشرة.
                  </div>
                </div>
              )}

              {pwa.isInstallable && (
                <button
                  type="button"
                  onClick={() => void pwa.install()}
                  className="w-full py-1.5 text-[11px] font-medium text-slate-500 hover:text-emerald-700 hover:underline flex items-center justify-center gap-1"
                >
                  <Zap className="w-3 h-3" />
                  <span>خيار إضافي: تثبيت مباشر عبر المتصفح (WebAPK)</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => void handleCopy('apk', effectiveApkShareUrl)}
              className="flex-1 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 flex items-center justify-center gap-1 whitespace-nowrap"
            >
              {copiedKey === 'apk' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === 'apk' ? 'تم نسخ رابط APK ✓' : 'نسخ رابط APK المباشر'}</span>
            </button>

            <a
              href={buildWhatsAppUrl(
                sharePhone,
                buildAppDownloadShareMessage(
                  'apk',
                  {
                    ...settings,
                    apkDownloadUrl: effectiveApkShareUrl,
                    exeDownloadUrl: effectiveExeShareUrl,
                    appVersion,
                  },
                  packageTargetUrl
                ),
                countryCode
              )}
              className="flex-1 px-3 py-2 text-xs font-medium bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg hover:bg-emerald-100 flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>إرسال رابط APK واتساب</span>
            </a>
          </div>
        </div>

        {/* Windows EXE Setup Card */}
        <div className="bg-white border-2 border-sky-300 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-xs">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
                  <Laptop className="w-6 h-6 text-sky-700" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    حزمة التثبيت الشاملة لويندوز (AMH-Accounting-Setup.exe)
                  </h2>
                  <p className="text-xs text-slate-500">
                    معالج تثبيت احترافي مطوّر من 4 تبويبات (التثبيت السريع · الربط السحابي وفحص الاتصال · التحديثات والمميزات · الفحص والصيانة) — يحزم كامل النظام v{appVersion || LATEST_APP_VERSION} مع المزامنة السحابية والإرسال التلقائي للواتساب ومجموعة النظام وجسر الطباعة الحرارية الصامتة BIXOLON
                  </p>
                </div>
              </div>
              <span className="font-mono-num text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-md shrink-0">
                SETUP EXE · v{appVersion || LATEST_APP_VERSION}
              </span>
            </div>

            {/* Direct EXE URL Display */}
            <div className="text-[11px] text-slate-600 bg-sky-50/50 border border-sky-200 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-950">رابط التحميل المباشر لملف التثبيت Setup.exe:</span>
                <span className="text-[10px] font-bold text-sky-800 bg-sky-100 border border-sky-300 px-2 py-0.5 rounded">
                  إصدار الناشر معتمد (Windows 10/11) ✓
                </span>
              </div>
              <div className="font-mono-num break-all text-sky-900 font-medium select-all" dir="ltr">
                {effectiveExeShareUrl}
              </div>
            </div>

            {/* Primary Direct EXE Download Button */}
            <div className="space-y-2">
              <a
                href={effectiveExeHref}
                download="AMH-Accounting-Setup.exe"
                className="w-full px-4 py-3 text-sm font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 flex items-center justify-center gap-2 whitespace-nowrap shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>تحميل ملف التثبيت الكامل AMH-Accounting-Setup.exe الآن</span>
              </a>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setShowInstallSteps(showInstallSteps === 'windows' ? 'none' : 'windows')
                  }
                  className="px-3 py-2 text-xs font-semibold bg-sky-50 text-sky-900 border border-sky-200 rounded-lg hover:bg-sky-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Laptop className="w-3.5 h-3.5 shrink-0" />
                  <span>طريقة التثبيت والتشغيل</span>
                </button>
                <button
                  type="button"
                  disabled={buildingExeZip}
                  onClick={() => void handleDownloadExeBuilder()}
                  className="px-3 py-2 text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <FileArchive className="w-3.5 h-3.5 shrink-0" />
                  <span>{buildingExeZip ? 'جارٍ التجهيز...' : 'حزمة Electron Setup (.ZIP)'}</span>
                </button>
              </div>

              <button
                type="button"
                disabled={buildingCppZip}
                onClick={() => void handleDownloadCppDesktopZip()}
                className="w-full px-3 py-2.5 text-xs font-bold bg-amber-50 text-amber-950 border border-amber-300 rounded-lg hover:bg-amber-100 disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <FileArchive className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  {buildingCppZip
                    ? 'جارٍ تجميع مشروع C++ الأصلي (Win32 + WebView2)...'
                    : `مشروع C++ سطح المكتب الأصلي (نفس الواجهة الرئيسية الكاملة + بيانات موحدة) v${APP_VERSION} (.ZIP)`}
                </span>
              </button>
              {cppZipError && (
                <div className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                  {cppZipError}
                </div>
              )}

              {showInstallSteps === 'windows' && (
                <div className="p-3 bg-sky-50/80 border border-sky-200 rounded-lg text-[11px] text-sky-950 space-y-1.5 leading-relaxed">
                  <div className="font-bold">طريقة تثبيت وتشغيل AMH-Accounting-Setup.exe (الإصدار v{appVersion || LATEST_APP_VERSION}) على ويندوز 10 / 11:</div>
                  <div>
                    1. اضغط <strong>«تحميل ملف التثبيت الكامل AMH-Accounting-Setup.exe الآن»</strong> ثم شغّل الملف.
                  </div>
                  <div>
                    2. يحتوي المعالج الجديد على <strong>4 تبويبات متكاملة</strong>: التثبيت السريع، الربط السحابي (لفحص الاتصال بالسحابة وتخصيص الرابط)، التحديثات والمميزات، والفحص والصيانة الشامل.
                  </div>
                  <div>
                    3. اضغط <strong>«تثبيت وتشغيل البرنامج الآن»</strong> ليثبّت تلقائياً جميع الشاشات والتعديلات الأخيرة، والربط السحابي، وجسر الطباعة الحرارية الصامتة، واختصارات سطح المكتب.
                  </div>
                </div>
              )}

              {/* Instant VPN-Free Desktop EXE Pairing Code Generator */}
              <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2">
                <div className="flex items-start gap-2">
                  <KeyRound className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-indigo-950 leading-relaxed">
                    <strong>ربط برنامج الكمبيوتر (EXE) بدون VPN:</strong> اضغط الزر بالأسفل لإنشاء
                    رمز دخول آمن لمرة واحدة، ثم انسخه أو أرسله واتساب لنفسك والصقه داخل برنامج
                    AMH-Accounting.exe على اللابتوب.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={desktopPairingBusy}
                  onClick={() => void handleGenerateDesktopPairingCode()}
                  className="w-full px-3 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {desktopPairingBusy
                      ? 'جارٍ إنشاء رمز الربط...'
                      : 'إنشاء رمز ربط لبرنامج الكمبيوتر الآن'}
                  </span>
                </button>
                {desktopPairingError && (
                  <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5">
                    {desktopPairingError}
                  </div>
                )}
                {desktopPairingCode && (
                  <div className="space-y-2 pt-1">
                    <div
                      className="p-2 bg-white border border-indigo-200 rounded-md font-mono-num text-[10px] break-all max-h-20 overflow-y-auto select-all text-slate-700"
                      dir="ltr"
                    >
                      {desktopPairingCode}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy('desktop-pair-code', desktopPairingCode)}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-md inline-flex items-center justify-center gap-1"
                      >
                        {copiedKey === 'desktop-pair-code' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedKey === 'desktop-pair-code' ? 'تم نسخ الرمز ✓' : 'نسخ الرمز'}
                        </span>
                      </button>
                      <a
                        href={buildWhatsAppUrl('', desktopPairingCode, countryCode)}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md inline-flex items-center justify-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>إرسال عبر واتساب</span>
                      </a>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleDownloadWindowsDirectInstaller}
                className="w-full py-1.5 text-[11px] font-medium text-slate-500 hover:text-sky-700 hover:underline flex items-center justify-center gap-1"
              >
                <Zap className="w-3 h-3" />
                <span>خيار إضافي: سكربت إنشاء اختصار سطح المكتب وقائمة ابدأ (.BAT)</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => void handleCopy('exe', effectiveExeShareUrl)}
              className="flex-1 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 flex items-center justify-center gap-1 whitespace-nowrap"
            >
              {copiedKey === 'exe' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === 'exe' ? 'تم نسخ رابط EXE ✓' : 'نسخ رابط EXE المباشر'}</span>
            </button>

            <a
              href={buildWhatsAppUrl(
                sharePhone,
                buildAppDownloadShareMessage(
                  'exe',
                  {
                    ...settings,
                    apkDownloadUrl: effectiveApkShareUrl,
                    exeDownloadUrl: effectiveExeShareUrl,
                    appVersion,
                  },
                  packageTargetUrl
                ),
                countryCode
              )}
              className="flex-1 px-3 py-2 text-xs font-medium bg-sky-50 border border-sky-200 text-sky-800 rounded-lg hover:bg-sky-100 flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>إرسال رابط EXE واتساب</span>
            </a>
          </div>
        </div>

      </div>
      )}

      {/* Optional Advanced Cloud Builder & GitHub Releases Sync */}
      {activeHubTab === 'cloud' && (
      <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
              <Package className="w-4 h-4 text-sky-300" />
              <span>أدوات التخصيص المتقدمة (بناء نسخة مخصصة عبر GitHub أو PWABuilder)</span>
            </h2>
            <p className="text-[11px] text-slate-300">
              يمكنك أيضاً تنزيل حزمة البناء السحابي أو ربط مستودع GitHub Releases لتحديث الروابط تلقائياً لأي إصدارات مستقبلية.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={buildingCloudZip}
              onClick={() => void handleDownloadCloudAutoBuilder()}
              className="px-3 py-1.5 text-xs font-semibold bg-emerald-500 text-slate-950 rounded-lg hover:bg-emerald-400 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileArchive className="w-3.5 h-3.5" />
              <span>{buildingCloudZip ? 'جارٍ التجهيز...' : 'حزمة GitHub Actions (.ZIP)'}</span>
            </button>
            <a
              href={pwaBuilderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-100 border border-slate-600 rounded-lg hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>PWABuilder</span>
            </a>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-700/80 flex flex-col md:flex-row items-stretch md:items-center gap-2 text-xs">
          <span className="text-slate-300 font-semibold whitespace-nowrap">
            ربط مستودع GitHub Releases:
          </span>
          <input
            type="text"
            dir="ltr"
            value={githubRepoInput}
            onChange={(e) => setGithubRepoInput(e.target.value)}
            placeholder="username/amh-accounting"
            className="flex-1 px-3 py-1.5 font-mono-num text-xs bg-slate-800 border border-slate-600 text-white placeholder:text-slate-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
          />
          <button
            type="button"
            disabled={savingLinks || !githubRepoInput.trim()}
            onClick={() => void handleApplyGitHubRepo()}
            className="px-3.5 py-1.5 text-xs font-bold bg-sky-500 text-slate-950 rounded-lg hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap"
          >
            ربط وحفظ الروابط
          </button>
        </div>
        {githubLinkFeedback && (
          <div className="text-[11px] font-medium text-emerald-300">{githubLinkFeedback}</div>
        )}
      </div>
      )}

      {/* Configure Direct APK & EXE Links Form */}
      {activeHubTab === 'cloud' && (
      <form
        onSubmit={handleSaveLinks}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
              <Link2 className="w-4 h-4 text-sky-700" />
              <span>تحديث وحفظ روابط التحميل المباشرة لملفات APK و EXE</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              يدعم الروابط المباشرة أو روابط <strong>Google Drive</strong> و<strong>Dropbox</strong> و<strong>GitHub Releases</strong> (يحوّلها تلقائياً لروابط تحميل مباشر فور الحفظ)
            </p>
          </div>
          <button
            type="submit"
            disabled={savingLinks}
            className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            {savedLinksNotice ? <Check className="w-3.5 h-3.5" /> : null}
            <span>
              {savingLinks
                ? 'جارٍ الحفظ...'
                : savedLinksNotice
                ? 'تم حفظ وتحديث الروابط بنجاح ✓'
                : 'حفظ روابط التحميل'}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label className="block font-medium text-slate-700 mb-1">
              رابط تحميل ملف الأندرويد المباشر (APK)
            </label>
            <input
              type="url"
              dir="ltr"
              value={apkUrl}
              onChange={(e) => setApkUrl(e.target.value)}
              placeholder="https://drive.google.com/file/d/... أو رابط .apk مباشر"
              className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            {normalizedApk.converted && (
              <div className="text-[10px] text-emerald-700 mt-1">
                سيتم تحويله تلقائياً إلى رابط تحميل مباشر فوري عند الحفظ ✓
              </div>
            )}
          </div>

          <div className="md:col-span-5">
            <label className="block font-medium text-slate-700 mb-1">
              رابط تحميل ملف الويندوز المباشر (EXE)
            </label>
            <input
              type="url"
              dir="ltr"
              value={exeUrl}
              onChange={(e) => setExeUrl(e.target.value)}
              placeholder="https://drive.google.com/file/d/... أو رابط .exe مباشر"
              className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
            />
            {normalizedExe.converted && (
              <div className="text-[10px] text-sky-700 mt-1">
                سيتم تحويله تلقائياً إلى رابط تحميل مباشر فوري عند الحفظ ✓
              </div>
            )}
          </div>

          <div className="md:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">رقم الإصدار</label>
            <input
              type="text"
              dir="ltr"
              value={appVersion}
              onChange={(e) => setAppVersion(e.target.value)}
              placeholder="2.8.0"
              className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {/* Cloud Base URL Selector for Packaging */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <ExternalLink className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>رابط النظام المدمج داخل حزم APK / EXE:</span>
            <input
              type="url"
              dir="ltr"
              value={packageTargetUrl}
              onChange={(e) => setPackageTargetUrl(e.target.value)}
              className="px-2.5 py-1 font-mono-num text-[11px] bg-slate-50 border border-slate-300 rounded-md w-72 sm:w-96 text-slate-800"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPackageTargetUrl(PERMANENT_SHARED_APP_URL)}
              className="text-sky-700 hover:underline font-semibold"
            >
              استخدام الرابط الدائم
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => void handleCopy('origin', packageTargetUrl)}
              className="text-slate-700 hover:underline font-medium"
            >
              {copiedKey === 'origin' ? 'تم النسخ ✓' : 'نسخ الرابط'}
            </button>
          </div>
        </div>
      </form>
      )}

      {/* Two Columns: Updates Changelog + Live Unified Movements */}
      {activeHubTab === 'history' && (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Updates & Release Notes (5 cols) */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-600" />
              <span>سجل التحديثات المضافة للتطبيق ({allUpdates.length})</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              أضف أي تحديث جديد ليظهر لجميع الأجهزة المرتبطة بنسخة APK و EXE
            </p>
          </div>

          {/* Add Update Form */}
          <form onSubmit={handleAddUpdate} className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                dir="ltr"
                value={updVersion}
                onChange={(e) => setUpdVersion(e.target.value)}
                placeholder="الإصدار (مثلاً 2.8.0)"
                className="px-2.5 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md"
              />
              <select
                value={updTarget}
                onChange={(e) => setUpdTarget(e.target.value as AppUpdateEntry['target'])}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
              >
                {Object.entries(TARGET_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              required
              value={updTitle}
              onChange={(e) => setUpdTitle(e.target.value)}
              placeholder="عنوان التحديث الجديد..."
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
            />
            <textarea
              rows={2}
              value={updDetails}
              onChange={(e) => setUpdDetails(e.target.value)}
              placeholder="تفاصيل التحديث أو المزايا المضافة..."
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              disabled={savingUpdate}
              className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] font-semibold rounded-md hover:bg-sky-800 disabled:opacity-50 flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{savingUpdate ? 'جارٍ النشر...' : 'إضافة ونشر التحديث للجميع'}</span>
            </button>
          </form>

          {/* Updates Timeline */}
          <div className="space-y-3 max-h-[460px] overflow-y-auto pl-1">
            {allUpdates.map((u) => {
              const isCustom = (settings.appUpdates || []).some((cu) => cu.id === u.id);
              return (
                <div
                  key={u.id}
                  className="p-3.5 border border-slate-200 rounded-lg space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-bold text-sky-800 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded">
                        v{u.version}
                      </span>
                      <span className="text-[10px] font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                        {TARGET_LABELS[u.target]}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono-num text-[11px] text-slate-400" dir="ltr">
                        {u.date}
                      </span>
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteCustomUpdate(u.id)}
                          className="p-0.5 text-slate-400 hover:text-red-600"
                          title="حذف التحديث"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="font-semibold text-slate-900">{u.title}</div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{u.details}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Live Unified Movements Feed (7 cols) */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-700" />
                <span>سجل كل الحركات المزامنة مع APK و EXE ({filteredMovements.length})</span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                تجميع مباشر لكل حركة: فواتير، سندات، صيانة، تقسيط، تحصيل ديون، وأرقام IMEI
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportMovementsCsv}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>تصدير CSV</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', 'الكل'],
                  ['invoice', 'الفواتير'],
                  ['voucher', 'السندات'],
                  ['repair', 'الصيانة'],
                  ['installment', 'التقسيط'],
                  ['collection', 'تحصيل الديون'],
                  ['imei', 'IMEI'],
                ] as ['all' | UnifiedMovement['module'], string][]
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setModuleFilter(k)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    moduleFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={moveSearch}
                onChange={(e) => setMoveSearch(e.target.value)}
                placeholder="بحث في الحركات..."
                className="w-full pr-8 pl-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="overflow-x-auto max-h-[540px] overflow-y-auto border border-slate-200 rounded-lg">
            {filteredMovements.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لا توجد حركات مسجلة في هذا التصنيف حالياً.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-right py-2.5 px-3 font-semibold">التاريخ</th>
                    <th className="text-right py-2.5 px-3 font-semibold">المسجِّل</th>
                    <th className="text-right py-2.5 px-3 font-semibold">الحركة / المرجع</th>
                    <th className="text-right py-2.5 px-3 font-semibold">الطرف</th>
                    <th className="text-left py-2.5 px-3 font-semibold">المبلغ</th>
                    <th className="text-right py-2.5 px-3 font-semibold">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMovements.slice(0, 120).map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono-num text-[11px] text-slate-500 whitespace-nowrap" dir="ltr">
                        {m.date || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-semibold">
                          {m.recordedBy}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{m.title}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <span>{m.moduleLabel}</span>
                          <span>·</span>
                          <span className="font-mono-num" dir="ltr">{m.refNo}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{m.party}</td>
                      <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-slate-900 whitespace-nowrap" dir="ltr">
                        {m.amountText}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600">{m.statusText}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
