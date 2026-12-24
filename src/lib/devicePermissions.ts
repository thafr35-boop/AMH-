export type PermissionStateValue = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface DevicePermissionsSnapshot {
  camera: PermissionStateValue;
  notifications: PermissionStateValue;
  persistentStorage: PermissionStateValue;
  clipboard: PermissionStateValue;
  pdfFileShare: PermissionStateValue;
  wakeLockSupported: boolean;
  wakeLockActive: boolean;
  storageUsageMb: number | null;
  storageQuotaMb: number | null;
}

const WAKE_LOCK_PREF_KEY = 'amh_keep_screen_awake_v1';
const PERM_BANNER_DISMISSED_KEY = 'amh_permissions_prompt_ack_v1';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

let activeWakeLock: WakeLockSentinelLike | null = null;
let wakeLockVisibilityBound = false;

async function queryBrowserPermission(name: string): Promise<PermissionStateValue> {
  if (typeof navigator === 'undefined') return 'unsupported';
  try {
    if (!navigator.permissions || typeof navigator.permissions.query !== 'function') {
      return 'prompt';
    }
    const status = await navigator.permissions.query({
      name: name as PermissionName,
    });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
  } catch {
    // Some browsers/WebViews do not support querying specific permission names
  }
  return 'prompt';
}

export function canSharePdfFilesOnDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File(['%PDF-1.4'], 'test.pdf', { type: 'application/pdf' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export function isWakeLockPreferenceEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(WAKE_LOCK_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function setWakeLockPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WAKE_LOCK_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function wasPermissionsBannerAcknowledged(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(PERM_BANNER_DISMISSED_KEY) === '1';
  } catch {
    return true;
  }
}

export function markPermissionsBannerAcknowledged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PERM_BANNER_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

export async function acquireScreenWakeLock(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;

  try {
    if (activeWakeLock && !activeWakeLock.released) return true;
    const sentinel = await nav.wakeLock.request('screen');
    activeWakeLock = sentinel;
    sentinel.addEventListener?.('release', () => {
      if (activeWakeLock === sentinel) {
        activeWakeLock = null;
      }
    });
    return true;
  } catch {
    return false;
  }
}

export async function releaseScreenWakeLock(): Promise<void> {
  if (!activeWakeLock) return;
  try {
    if (!activeWakeLock.released) {
      await activeWakeLock.release();
    }
  } catch {
    // Ignore release errors
  } finally {
    activeWakeLock = null;
  }
}

export async function setScreenWakeLockEnabled(enabled: boolean): Promise<boolean> {
  setWakeLockPreference(enabled);
  if (enabled) {
    return acquireScreenWakeLock();
  }
  await releaseScreenWakeLock();
  return false;
}

export async function readDevicePermissionsSnapshot(): Promise<DevicePermissionsSnapshot> {
  const hasMedia =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  const camera: PermissionStateValue = hasMedia
    ? await queryBrowserPermission('camera')
    : 'unsupported';

  let notifications: PermissionStateValue = 'unsupported';
  if (typeof window !== 'undefined' && 'Notification' in window) {
    const p = window.Notification.permission;
    notifications = p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
  }

  let persistentStorage: PermissionStateValue = 'unsupported';
  let storageUsageMb: number | null = null;
  let storageQuotaMb: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (typeof navigator.storage.persisted === 'function') {
        const persisted = await navigator.storage.persisted();
        persistentStorage = persisted ? 'granted' : 'prompt';
      }
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') {
          storageUsageMb = Math.round((est.usage / (1024 * 1024)) * 10) / 10;
        }
        if (typeof est.quota === 'number') {
          storageQuotaMb = Math.round((est.quota / (1024 * 1024)) * 10) / 10;
        }
      }
    } catch {
      // Ignore storage inspection issues
    }
  }

  let clipboard: PermissionStateValue = 'unsupported';
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    clipboard = await queryBrowserPermission('clipboard-write');
    if (clipboard === 'prompt') {
      // In modern browsers clipboard.writeText works directly on user gestures
      clipboard = 'granted';
    }
  }

  const pdfFileShare: PermissionStateValue = canSharePdfFilesOnDevice() ? 'granted' : 'unsupported';

  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { wakeLock?: unknown })
    : null;
  const wakeLockSupported = Boolean(nav?.wakeLock);
  const wakeLockActive = Boolean(activeWakeLock && !activeWakeLock.released);

  return {
    camera,
    notifications,
    persistentStorage,
    clipboard,
    pdfFileShare,
    wakeLockSupported,
    wakeLockActive,
    storageUsageMb,
    storageQuotaMb,
  };
}

export async function requestPersistentStoragePermission(): Promise<PermissionStateValue> {
  if (typeof navigator === 'undefined' || !navigator.storage) return 'unsupported';
  try {
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted();
      if (already) return 'granted';
    }
    if (typeof navigator.storage.persist === 'function') {
      const granted = await navigator.storage.persist();
      return granted ? 'granted' : 'prompt';
    }
  } catch {
    // Ignore
  }
  return 'prompt';
}

export async function requestCameraPermission(): Promise<PermissionStateValue> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return 'unsupported';
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    // Immediately stop camera tracks once OS permission is granted
    stream.getTracks().forEach((t) => t.stop());
    return 'granted';
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'denied';
    }
    // Retry with generic video constraint in case device has only front/desktop webcam
    try {
      const fallbackStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      fallbackStream.getTracks().forEach((t) => t.stop());
      return 'granted';
    } catch (err2) {
      const n2 = err2 instanceof Error ? err2.name : '';
      return n2 === 'NotAllowedError' || n2 === 'PermissionDeniedError' ? 'denied' : 'prompt';
    }
  }
}

export async function requestNotificationsPermission(): Promise<PermissionStateValue> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    if (window.Notification.permission === 'granted') return 'granted';
    if (window.Notification.permission === 'denied') return 'denied';
    const result = await window.Notification.requestPermission();
    return result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'prompt';
  }
}

/**
 * Requests all required device permissions in a single user-triggered flow:
 * 1) Persistent Local Storage (offline + daily backup protection)
 * 2) Camera (barcode & IMEI scanner)
 * 3) Notifications (debt reminders & daily backup alerts)
 * 4) Screen Wake Lock (optional stability during scanning/billing)
 */
export async function requestAllRequiredDevicePermissions(options?: {
  enableWakeLock?: boolean;
}): Promise<{
  snapshot: DevicePermissionsSnapshot;
  summary: string;
}> {
  const storageRes = await requestPersistentStoragePermission();
  const cameraRes = await requestCameraPermission();
  const notifRes = await requestNotificationsPermission();

  if (options?.enableWakeLock) {
    await setScreenWakeLockEnabled(true);
  }

  markPermissionsBannerAcknowledged();
  const snapshot = await readDevicePermissionsSnapshot();

  const grantedCount = [storageRes, cameraRes, notifRes].filter((s) => s === 'granted').length;
  const deniedList: string[] = [];
  if (cameraRes === 'denied') deniedList.push('الكاميرا');
  if (notifRes === 'denied') deniedList.push('الإشعارات');

  let summary = '';
  if (deniedList.length === 0) {
    summary =
      grantedCount > 0
        ? 'تم تفعيل جميع أذونات الجهاز المطلوبة بنجاح (الكاميرا، التخزين الدائم، والإشعارات).'
        : 'التطبيق جاهز للعمل بأذونات المتصفح الحالية.';
  } else {
    summary = `تم تفعيل الأذونات المتاحة. يرجى السماح يدوياً بـ (${deniedList.join('، ')}) من إعدادات التطبيق في جهازك.`;
  }

  return { snapshot, summary };
}

/**
 * Called silently on app boot:
 * - Requests persistent local storage so Android/Chrome never evicts offline DB or backups.
 * - Re-acquires screen wake-lock on foreground resume if user enabled it.
 */
export function bootstrapSilentDevicePermissions(): void {
  if (typeof window === 'undefined') return;
  void requestPersistentStoragePermission();

  if (isWakeLockPreferenceEnabled()) {
    void acquireScreenWakeLock();
  }

  if (!wakeLockVisibilityBound && typeof document !== 'undefined') {
    wakeLockVisibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isWakeLockPreferenceEnabled()) {
        void acquireScreenWakeLock();
      }
    });
  }
}

/**
 * Sends a local device notification directly to the system notification bar & notification tray.
 */
export function sendLocalDeviceNotification(title: string, body: string): boolean {
  try {
    void import('./systemNotifications').then(({ dispatchSystemBarNotification }) => {
      dispatchSystemBarNotification(title, body, { kind: 'reminder' });
    });
    return true;
  } catch {
    return false;
  }
}
