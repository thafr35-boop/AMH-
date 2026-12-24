import { LATEST_APP_VERSION, RuntimePlatform, SyncedDeviceEntry } from '../types/amh';

export const PLATFORM_LABELS: Record<RuntimePlatform, string> = {
  web: 'الويب السحابي',
  apk: 'تطبيق الأندرويد (APK)',
  exe: 'نظام الويندوز (EXE)',
};

export const SYNC_INTERVAL_OPTIONS: { value: number; label: string }[] = [
  { value: 3600, label: 'كل ساعة + يدوي عند الضغط فقط (موصى به)' },
  { value: 15, label: 'كل 15 ثانية' },
  { value: 30, label: 'كل 30 ثانية' },
  { value: 60, label: 'كل دقيقة' },
  { value: 0, label: 'يدوي فقط عند الضغط' },
];

export function detectRuntimePlatform(): RuntimePlatform {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'web';

  const params = new URLSearchParams(window.location.search);
  const forced = params.get('platform') || params.get('source');
  if (forced === 'apk' || forced === 'exe' || forced === 'web') {
    return forced;
  }

  const ua = navigator.userAgent || '';
  const win = window as unknown as Record<string, unknown> & {
    chrome?: { webview?: { postMessage?: unknown } };
  };
  const isDesktopExe =
    /Electron|Tauri|NWjs/i.test(ua) ||
    Boolean(win.AMHDesktopBridge) ||
    Boolean(win.chrome?.webview?.postMessage) ||
    Boolean(win.__TAURI__) ||
    Boolean(win.__TAURI_INTERNALS__) ||
    Boolean(win.electronAPI) ||
    Boolean(win.process);

  if (isDesktopExe && !/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return 'exe';
  }

  const isMobileApp = /Android|Capacitor|Cordova|wv|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (isMobileApp) {
    return 'apk';
  }

  return 'web';
}

function buildReadableDeviceName(platform: RuntimePlatform): string {
  if (typeof navigator === 'undefined') return PLATFORM_LABELS[platform];
  const ua = navigator.userAgent || '';
  if (platform === 'exe') {
    if (/Windows NT 10/i.test(ua)) return 'جهاز ويندوز (EXE)';
    return 'نسخة سطح المكتب (EXE)';
  }
  if (platform === 'apk') {
    if (/Android/i.test(ua)) return 'هاتف أندرويد (APK)';
    if (/iPhone|iPad/i.test(ua)) return 'تطبيق الهاتف المحمول';
    return 'تطبيق الجوال (APK)';
  }
  if (/Windows/i.test(ua)) return 'متصفح ويندوز (ويب)';
  if (/Mac/i.test(ua)) return 'متصفح ماك (ويب)';
  if (/Linux/i.test(ua)) return 'متصفح لينكس (ويب)';
  return 'متصفح الويب السحابي';
}

export function getOrCreateDeviceIdentity(appVersion = LATEST_APP_VERSION): SyncedDeviceEntry {
  const platform = detectRuntimePlatform();
  const storageKey = 'amh_sync_device_id_v1';
  let deviceId = '';

  if (typeof window !== 'undefined') {
    try {
      deviceId = window.localStorage.getItem(storageKey) || '';
      if (!deviceId) {
        const rand = Math.random().toString(36).slice(2, 8);
        deviceId = `${platform}_${Date.now().toString(36)}_${rand}`;
        window.localStorage.setItem(storageKey, deviceId);
      }
    } catch {
      deviceId = `${platform}_session_${Math.random().toString(36).slice(2, 8)}`;
    }
  } else {
    deviceId = 'web_server';
  }

  return {
    deviceId: deviceId.slice(0, 64),
    platform,
    deviceName: buildReadableDeviceName(platform),
    appVersion: appVersion || LATEST_APP_VERSION,
    lastSyncedAt: formatSyncTimestamp(new Date()),
    autoSyncEnabled: true,
  };
}

export function formatSyncTimestamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

export function buildAutoSyncPairingUrl(origin: string, platform: 'apk' | 'exe'): string {
  try {
    const u = new URL(origin);
    u.searchParams.set('autosync', '1');
    u.searchParams.set('platform', platform);
    return u.toString();
  } catch {
    return `${origin}?autosync=1&platform=${platform}`;
  }
}

export function isPlatformAutoSyncActive(
  platform: RuntimePlatform,
  opts: {
    autoSyncEnabled?: boolean;
    autoSyncApk?: boolean;
    autoSyncExe?: boolean;
  }
): boolean {
  if (opts.autoSyncEnabled === false) return false;
  if (platform === 'apk' && opts.autoSyncApk === false) return false;
  if (platform === 'exe' && opts.autoSyncExe === false) return false;
  return true;
}

export type DeviceSyncRole = 'pc_primary' | 'mobile_secondary';

export function isPcPrimaryPlatform(platform: RuntimePlatform): boolean {
  return platform !== 'apk';
}

export function getDeviceSyncRole(platform: RuntimePlatform): DeviceSyncRole {
  return isPcPrimaryPlatform(platform) ? 'pc_primary' : 'mobile_secondary';
}

export function getDeviceRoleLabel(platform: RuntimePlatform): string {
  return isPcPrimaryPlatform(platform) ? 'الكمبيوتر (الأساسي)' : 'الهاتف';
}

// =============================================================================
// Smart & Safe Phone ↔ Computer Sync Protection Layer (PC-Primary Authority)
// =============================================================================

export interface SyncSafetyPreferences {
  /** Prevents accidental remote empty/massive wipe from deleting local invoices/vouchers */
  antiWipeGuard: boolean;
  /** Prevents an older in-flight cloud pull from overwriting a freshly-edited local record */
  timestampConflictGuard: boolean;
  /** Automatically resolves duplicate Phone vs Computer invoice/voucher numbers upon sync */
  autoResolveNumberConflicts: boolean;
  /** Coordinates multi-tab / multi-window sessions on the same device to prevent sync races */
  crossTabCoordination: boolean;
  /** Establishes PC (Desktop) as authoritative master during sync conflicts with Mobile */
  pcPrimaryAuthority: boolean;
}

export interface PendingSyncFailureDetail {
  path: string;
  colName: string;
  docId: string;
  label: string;
  code: string;
  reason: string;
}

export interface SyncLedgerSnapshotStats {
  localAccounts: number;
  localParties: number;
  localInvoices: number;
  localVouchers: number;
  latestInvoiceNo: string;
  latestVoucherNo: string;
  cloudAccounts?: number;
  cloudParties?: number;
  cloudInvoices?: number;
  cloudVouchers?: number;
  lastCheckedAt?: string;
  appVersion?: string;
  missingInLocalParties?: string[];
  extraLocalParties?: string[];
  exchangeRateMismatch?: string;
}

export interface SyncSafetyTelemetry {
  accountVerified: boolean;
  deviceRole: DeviceSyncRole;
  pcPrimaryAuthorityActive: boolean;
  antiWipeGuardActive: boolean;
  timestampGuardActive: boolean;
  autoConflictResolutionActive: boolean;
  protectedDocsCount: number;
  antiWipeBlockedCount: number;
  lastGuardNotice: string | null;
  lastGuardAt: string | null;
  lastSyncSummary: string | null;
  pendingFailures?: PendingSyncFailureDetail[];
  ledgerStats?: SyncLedgerSnapshotStats;
}

export const DEFAULT_SYNC_SAFETY_PREFERENCES: SyncSafetyPreferences = {
  antiWipeGuard: true,
  timestampConflictGuard: true,
  autoResolveNumberConflicts: true,
  crossTabCoordination: true,
  pcPrimaryAuthority: true,
};

const SYNC_SAFETY_STORAGE_KEY = 'amh_smart_sync_safety_v1';
const syncSafetyListeners = new Set<(prefs: SyncSafetyPreferences) => void>();

export function getSyncSafetyPreferences(): SyncSafetyPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_SYNC_SAFETY_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(SYNC_SAFETY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SYNC_SAFETY_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<SyncSafetyPreferences>;
    return {
      antiWipeGuard: parsed.antiWipeGuard ?? true,
      timestampConflictGuard: parsed.timestampConflictGuard ?? true,
      autoResolveNumberConflicts: parsed.autoResolveNumberConflicts ?? true,
      crossTabCoordination: parsed.crossTabCoordination ?? true,
      pcPrimaryAuthority: parsed.pcPrimaryAuthority ?? true,
    };
  } catch {
    return { ...DEFAULT_SYNC_SAFETY_PREFERENCES };
  }
}

export function saveSyncSafetyPreferences(
  patch: Partial<SyncSafetyPreferences>
): SyncSafetyPreferences {
  const next: SyncSafetyPreferences = {
    ...getSyncSafetyPreferences(),
    ...patch,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SYNC_SAFETY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  syncSafetyListeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // Ignore listener errors
    }
  });
  return next;
}

export function subscribeSyncSafetyPreferences(
  listener: (prefs: SyncSafetyPreferences) => void
): () => void {
  syncSafetyListeners.add(listener);
  return () => {
    syncSafetyListeners.delete(listener);
  };
}

export interface CrossTabSyncSignal {
  uid: string;
  senderTabId: string;
  kind: 'local_write' | 'sync_complete';
  atMs: number;
}

const CROSS_TAB_CHANNEL_NAME = 'amh_smart_sync_v1';
const TAB_INSTANCE_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

let sharedBroadcastChannel: BroadcastChannel | null = null;

function getCrossTabChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!sharedBroadcastChannel) {
    try {
      sharedBroadcastChannel = new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return sharedBroadcastChannel;
}

export function broadcastCrossTabSyncSignal(
  uid: string,
  kind: CrossTabSyncSignal['kind']
): void {
  if (!uid) return;
  const prefs = getSyncSafetyPreferences();
  if (!prefs.crossTabCoordination) return;
  const ch = getCrossTabChannel();
  if (!ch) return;
  try {
    const msg: CrossTabSyncSignal = {
      uid,
      senderTabId: TAB_INSTANCE_ID,
      kind,
      atMs: Date.now(),
    };
    ch.postMessage(msg);
  } catch {
    // Ignore broadcast failures
  }
}

export function subscribeCrossTabSyncSignal(
  handler: (signal: CrossTabSyncSignal) => void
): () => void {
  const ch = getCrossTabChannel();
  if (!ch) return () => {};
  const onMessage = (ev: MessageEvent) => {
    const data = ev.data as Partial<CrossTabSyncSignal> | null;
    if (!data || !data.uid || data.senderTabId === TAB_INSTANCE_ID) return;
    if (data.kind !== 'local_write' && data.kind !== 'sync_complete') return;
    handler({
      uid: data.uid,
      senderTabId: String(data.senderTabId || ''),
      kind: data.kind,
      atMs: Number(data.atMs) || Date.now(),
    });
  };
  ch.addEventListener('message', onMessage);
  return () => {
    ch.removeEventListener('message', onMessage);
  };
}

export function isEditedFromPhone(
  record?: { recordedBy?: string } | null
): boolean {
  if (!record?.recordedBy) return false;
  return record.recordedBy.includes('تعديل من الهاتف');
}

export function isFromPhoneOperation(
  record?: { sourcePlatform?: string; recordedBy?: string } | null
): boolean {
  if (!record) return false;
  if (record.sourcePlatform === 'apk') return true;
  return Boolean(record.recordedBy && record.recordedBy.includes('من الهاتف'));
}

export function getPhoneOperationLabel(
  record?: { sourcePlatform?: string; recordedBy?: string } | null
): 'تعديل من الهاتف' | 'من الهاتف' | null {
  if (!record) return null;
  if (isEditedFromPhone(record)) return 'تعديل من الهاتف';
  if (isFromPhoneOperation(record)) return 'من الهاتف';
  return null;
}

export function formatOperatorWithPhoneTag(
  baseName: string,
  isPhone: boolean,
  isEdit = false
): string {
  const cleaned = String(baseName || 'المدير')
    .replace(/\s*[—\-]?\s*\(?(تعديل\s+)?من\s+الهاتف\)?\s*/g, '')
    .trim();
  const safeBase = (cleaned || 'المدير').slice(0, isPhone ? 56 : 80);
  if (!isPhone) return safeBase;
  const tag = isEdit ? 'تعديل من الهاتف' : 'من الهاتف';
  return `${safeBase} — ${tag}`.slice(0, 80);
}
