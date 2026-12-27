import type { NavSection } from '../types/amh';

export type SystemNotificationKind = 'reminder' | 'info' | 'success' | 'warning' | 'error';

export type SystemNotificationAction =
  | 'open_due_reminders'
  | 'open_collections'
  | 'open_installments'
  | 'open_inventory'
  | 'open_maintenance'
  | 'none';

export interface SystemBarNotificationItem {
  id: string;
  title: string;
  body: string;
  kind: SystemNotificationKind;
  createdAt: string;
  timestampMs: number;
  read: boolean;
  tag?: string;
  navTarget?: NavSection;
  actionKind?: SystemNotificationAction;
  partyId?: string;
  partyPhone?: string;
  reminderId?: string;
  reminderKind?: 'call' | 'whatsapp';
}

export interface DispatchSystemNotificationOptions {
  kind?: SystemNotificationKind;
  tag?: string;
  navTarget?: NavSection;
  actionKind?: SystemNotificationAction;
  silent?: boolean;
  skipOsBar?: boolean;
  requireInteraction?: boolean;
  vibrate?: number[];
  partyId?: string;
  partyPhone?: string;
  reminderId?: string;
  reminderKind?: 'call' | 'whatsapp';
}

const STORAGE_KEY = 'amh_system_bar_notifications_v1';
const MAX_ITEMS = 80;

type Listener = (items: SystemBarNotificationItem[]) => void;
const listeners = new Set<Listener>();
let memoryItems: SystemBarNotificationItem[] | null = null;

function formatNowTime(): string {
  try {
    return new Date().toLocaleTimeString('ar-YE', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date().toISOString().slice(11, 16);
  }
}

function loadItems(): SystemBarNotificationItem[] {
  if (memoryItems !== null) return memoryItems;
  if (typeof window === 'undefined') {
    memoryItems = [];
    return memoryItems;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryItems = [];
      return memoryItems;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryItems = parsed.slice(0, MAX_ITEMS);
      return memoryItems;
    }
  } catch {
    // Ignore malformed storage
  }
  memoryItems = [];
  return memoryItems;
}

function persistAndEmit(next: SystemBarNotificationItem[]): void {
  memoryItems = next.slice(0, MAX_ITEMS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryItems));
    } catch {
      // Ignore storage quota errors
    }
  }
  const snapshot = [...memoryItems];
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // Ignore listener errors
    }
  });
}

export function getSystemNotifications(): SystemBarNotificationItem[] {
  return [...loadItems()];
}

export function subscribeSystemNotifications(listener: Listener): () => void {
  listeners.add(listener);
  listener(getSystemNotifications());
  return () => {
    listeners.delete(listener);
  };
}

export function markAllNotificationsRead(): void {
  const cur = loadItems();
  if (!cur.some((i) => !i.read)) return;
  persistAndEmit(cur.map((i) => ({ ...i, read: true })));
}

export function markNotificationRead(id: string): void {
  const cur = loadItems();
  persistAndEmit(cur.map((i) => (i.id === id ? { ...i, read: true } : i)));
}

export function dismissSystemNotification(id: string): void {
  const cur = loadItems();
  persistAndEmit(cur.filter((i) => i.id !== id));
}

export function clearAllSystemNotifications(): void {
  persistAndEmit([]);
}

interface AMHNativeNotifyBridge {
  showCallReminder?: (id: string, title: string, body: string, phone: string) => boolean;
  showNotification?: (title: string, body: string, tag?: string) => boolean;
  hasPermission?: () => boolean;
  requestPermission?: () => boolean;
}

interface CapacitorLocalNotificationsPlugin {
  requestPermissions?: () => Promise<{ display?: string }>;
  schedule?: (options: {
    notifications: Array<{
      id: number;
      title: string;
      body: string;
      channelId?: string;
      schedule?: { at: Date };
      extra?: Record<string, unknown>;
    }>;
  }) => Promise<unknown>;
}

type NotifyWindow = Window & {
  AMHNativeNotify?: AMHNativeNotifyBridge;
  Capacitor?: {
    Plugins?: {
      LocalNotifications?: CapacitorLocalNotificationsPlugin;
    };
  };
};

let swMessageListenerBound = false;

function ensureSwNotificationMessageListener(): void {
  if (swMessageListenerBound || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  swMessageListenerBound = true;
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event?.data as {
      type?: string;
      detail?: {
        partyId?: string;
        partyPhone?: string;
        reminderId?: string;
        reminderKind?: 'call' | 'whatsapp';
      };
    } | null;
    if (data?.type === 'AMH_OPEN_CUSTOMER_REMINDER' && data.detail?.partyId) {
      triggerOpenCustomerReminder({
        partyId: data.detail.partyId,
        partyPhone: data.detail.partyPhone,
        reminderId: data.detail.reminderId,
        reminderKind: data.detail.reminderKind,
      });
    }
  });
}

function stableIntNotificationId(raw: string): number {
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  }
  const positive = Math.abs(hash);
  return positive > 0 ? positive : Math.floor(Date.now() % 1_000_000_000);
}

export function getOsNotificationPermissionState(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof window === 'undefined') return 'unsupported';
  const w = window as NotifyWindow;
  if (w.AMHNativeNotify) {
    if (typeof w.AMHNativeNotify.hasPermission === 'function') {
      try {
        return w.AMHNativeNotify.hasPermission() ? 'granted' : 'default';
      } catch {
        // fallback below
      }
    }
    if (
      typeof w.AMHNativeNotify.showCallReminder === 'function' ||
      typeof w.AMHNativeNotify.showNotification === 'function'
    ) {
      return 'granted';
    }
  }
  if (!('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
}

export async function requestSystemNotificationPermission(): Promise<
  'granted' | 'denied' | 'default' | 'unsupported'
> {
  if (typeof window === 'undefined') return 'unsupported';
  ensureSwNotificationMessageListener();
  const w = window as NotifyWindow;
  if (w.AMHNativeNotify) {
    try {
      const granted = w.AMHNativeNotify.requestPermission?.();
      if (typeof w.AMHNativeNotify.hasPermission === 'function') {
        return w.AMHNativeNotify.hasPermission() ? 'granted' : 'default';
      }
      if (granted === true) return 'granted';
    } catch {
      // Ignore bridge error
    }
    return getOsNotificationPermissionState();
  }
  const capLocal = w.Capacitor?.Plugins?.LocalNotifications;
  if (capLocal && typeof capLocal.requestPermissions === 'function') {
    try {
      const res = await capLocal.requestPermissions();
      if (res?.display === 'granted') return 'granted';
      if (res?.display === 'denied') return 'denied';
    } catch {
      // Fallback to Web Notification API
    }
  }
  if (!('Notification' in window)) return 'unsupported';
  if (window.Notification.permission === 'granted') return 'granted';
  if (window.Notification.permission === 'denied') return 'denied';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && typeof existing.showNotification === 'function') {
      return existing;
    }
  } catch {
    // try ready promise below
  }
  try {
    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), 2500);
    });
    const reg = await Promise.race([readyPromise, timeoutPromise]);
    return reg && typeof reg.showNotification === 'function' ? reg : null;
  } catch {
    return null;
  }
}

/**
 * Posts a notification directly to the device/OS notification bar:
 * 1) Android APK native AMHNativeNotify.showCallReminder / showNotification
 * 2) Capacitor LocalNotifications.schedule (if active)
 * 3) ServiceWorkerRegistration.showNotification (required on Android Chrome / PWA)
 * 4) Direct Web Notification API (desktop fallback)
 */
async function postToNativeOrBrowserBar(
  title: string,
  body: string,
  tag: string,
  silent = false,
  meta?: {
    requireInteraction?: boolean;
    vibrate?: number[];
    partyId?: string;
    partyPhone?: string;
    reminderId?: string;
    reminderKind?: 'call' | 'whatsapp';
  }
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  ensureSwNotificationMessageListener();

  const w = window as NotifyWindow;
  const cleanPhone = meta?.partyPhone ? String(meta.partyPhone).trim() : '';
  const isCallReminder = meta?.reminderKind === 'call' || title.includes('مكالمة');

  // 1. Native Android APK Notification Bar bridge (guaranteed top status bar heads-up notification)
  if (w.AMHNativeNotify) {
    try {
      if (isCallReminder && typeof w.AMHNativeNotify.showCallReminder === 'function') {
        const ok = w.AMHNativeNotify.showCallReminder(tag, title, body, cleanPhone);
        if (ok) {
          if (!silent && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(meta?.vibrate || [220, 120, 220]);
            } catch {
              // ignore vibration errors
            }
          }
          return true;
        }
      }
      if (typeof w.AMHNativeNotify.showNotification === 'function') {
        const ok = w.AMHNativeNotify.showNotification(title, body, tag);
        if (ok) {
          if (!silent && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(meta?.vibrate || [220, 120, 220]);
            } catch {
              // ignore vibration errors
            }
          }
          return true;
        }
      }
    } catch {
      // Fallback to Capacitor / Service Worker
    }
  }

  // 2. Capacitor LocalNotifications fallback (when running inside a Capacitor APK with the plugin)
  const capLocal = w.Capacitor?.Plugins?.LocalNotifications;
  if (capLocal && typeof capLocal.schedule === 'function') {
    try {
      if (typeof capLocal.requestPermissions === 'function') {
        await capLocal.requestPermissions();
      }
      await capLocal.schedule({
        notifications: [
          {
            id: stableIntNotificationId(tag),
            title,
            body,
            channelId: 'amh_call_reminders',
            schedule: { at: new Date(Date.now() + 250) },
            extra: {
              partyId: meta?.partyId,
              partyPhone: cleanPhone,
              reminderId: meta?.reminderId,
              reminderKind: meta?.reminderKind,
            },
          },
        ],
      });
      return true;
    } catch {
      // Fallback to Service Worker / Web Notification
    }
  }

  if (!('Notification' in window)) {
    return false;
  }

  let permission = window.Notification.permission;
  if (permission === 'default') {
    try {
      permission = await window.Notification.requestPermission();
    } catch {
      permission = window.Notification.permission;
    }
  }
  if (permission !== 'granted') {
    return false;
  }

  const notifOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
    actions?: Array<{ action: string; title: string }>;
  } = {
    body,
    dir: 'rtl',
    lang: 'ar',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    silent,
    requireInteraction: isCallReminder || Boolean(meta?.requireInteraction),
    renotify: Boolean(meta?.reminderId || isCallReminder),
    vibrate: !silent ? meta?.vibrate || [200, 100, 200] : undefined,
    actions:
      cleanPhone && isCallReminder
        ? [
            { action: 'call', title: 'اتصال الآن' },
            { action: 'open', title: 'فتح التطبيق' },
          ]
        : undefined,
    data: meta?.partyId || cleanPhone
      ? {
          partyId: meta?.partyId,
          partyPhone: cleanPhone,
          reminderId: meta?.reminderId,
          reminderKind: meta?.reminderKind,
        }
      : undefined,
  };

  // 3. Service Worker notification (required on Android Chrome / installed PWA)
  const reg = await getReadyServiceWorkerRegistration();
  if (reg) {
    try {
      await reg.showNotification(title, notifOptions);
      return true;
    } catch {
      // Fallback to direct Notification constructor
    }
  }

  // 4. Direct Browser / Desktop OS Notification Bar
  try {
    const n = new window.Notification(title, notifOptions);
    if (meta?.partyId) {
      n.onclick = () => {
        try {
          window.focus();
          triggerOpenCustomerReminder({
            partyId: meta.partyId!,
            partyPhone: cleanPhone,
            reminderId: meta.reminderId,
            reminderKind: meta.reminderKind,
          });
        } catch {
          // ignore
        }
        n.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Unified notification dispatcher:
 * - Never renders blocking popups or floating in-page toasts.
 * - Sends every alert and reminder directly to the system/phone notification bar AND logs it
 *   in the top Notification Bar tray for instant review.
 */
export function dispatchSystemBarNotification(
  title: string,
  body: string,
  options: DispatchSystemNotificationOptions = {}
): SystemBarNotificationItem {
  const cleanTitle = (title || 'تنبيه النظام — AMH').trim();
  const cleanBody = (body || '').trim();
  const now = Date.now();
  const cur = loadItems();

  // Deduplicate rapid identical notifications within 4 seconds
  const duplicate = cur.find(
    (item) =>
      item.title === cleanTitle &&
      item.body === cleanBody &&
      now - item.timestampMs < 4000
  );
  if (duplicate) {
    return duplicate;
  }

  const item: SystemBarNotificationItem = {
    id: `notif_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: cleanTitle,
    body: cleanBody,
    kind: options.kind || 'info',
    createdAt: formatNowTime(),
    timestampMs: now,
    read: false,
    tag: options.tag || `amh-${options.kind || 'info'}-${now}`,
    navTarget: options.navTarget,
    actionKind: options.actionKind || 'none',
    partyId: options.partyId,
    partyPhone: options.partyPhone,
    reminderId: options.reminderId,
    reminderKind: options.reminderKind,
  };

  persistAndEmit([item, ...cur]);

  if (!options.skipOsBar) {
    void postToNativeOrBrowserBar(
      cleanTitle,
      cleanBody || cleanTitle,
      item.tag || item.id,
      Boolean(options.silent),
      {
        requireInteraction: options.requireInteraction,
        vibrate: options.vibrate,
        partyId: options.partyId,
        partyPhone: options.partyPhone,
        reminderId: options.reminderId,
        reminderKind: options.reminderKind,
      }
    );
  }

  return item;
}

export function triggerOpenCustomerReminder(detail: {
  partyId: string;
  partyPhone?: string;
  reminderId?: string;
  reminderKind?: 'call' | 'whatsapp';
}): void {
  if (typeof window === 'undefined' || !detail.partyId) return;
  try {
    window.dispatchEvent(new CustomEvent('amh-open-customer-reminder', { detail }));
  } catch {
    // ignore
  }
}
