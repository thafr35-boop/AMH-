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
}

export interface DispatchSystemNotificationOptions {
  kind?: SystemNotificationKind;
  tag?: string;
  navTarget?: NavSection;
  actionKind?: SystemNotificationAction;
  silent?: boolean;
  skipOsBar?: boolean;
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

export function getOsNotificationPermissionState(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof window === 'undefined') return 'unsupported';
  const w = window as Window & {
    AMHNativeNotify?: { showNotification?: (title: string, body: string, tag?: string) => boolean };
  };
  if (w.AMHNativeNotify && typeof w.AMHNativeNotify.showNotification === 'function') {
    return 'granted';
  }
  if (!('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
}

export async function requestSystemNotificationPermission(): Promise<
  'granted' | 'denied' | 'default' | 'unsupported'
> {
  if (typeof window === 'undefined') return 'unsupported';
  const w = window as Window & {
    AMHNativeNotify?: {
      showNotification?: (title: string, body: string, tag?: string) => boolean;
      requestPermission?: () => boolean;
    };
  };
  if (w.AMHNativeNotify) {
    try {
      w.AMHNativeNotify.requestPermission?.();
    } catch {
      // Ignore bridge error
    }
    return 'granted';
  }
  if (!('Notification' in window)) return 'unsupported';
  if (window.Notification.permission === 'granted') return 'granted';
  if (window.Notification.permission === 'denied') return 'denied';
  try {
    const res = await window.Notification.requestPermission();
    return res;
  } catch {
    return window.Notification.permission;
  }
}

/**
 * Posts a notification directly to the device/OS notification bar (Android native bridge ->
 * Service Worker showNotification -> Web Notification API).
 */
async function postToNativeOrBrowserBar(
  title: string,
  body: string,
  tag: string,
  silent = false
): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  // 1. Native Android APK Notification Bar bridge (guaranteed top status bar notification)
  const w = window as Window & {
    AMHNativeNotify?: {
      showNotification?: (title: string, body: string, tag?: string) => boolean;
    };
  };
  if (w.AMHNativeNotify && typeof w.AMHNativeNotify.showNotification === 'function') {
    try {
      const ok = w.AMHNativeNotify.showNotification(title, body, tag);
      if (ok) return true;
    } catch {
      // Fallback to web notification API
    }
  }

  if (!('Notification' in window) || window.Notification.permission !== 'granted') {
    return false;
  }

  const notifOptions: NotificationOptions = {
    body,
    dir: 'rtl',
    lang: 'ar',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    silent,
  };

  // 2. Service Worker notification (required on Android Chrome / installed PWA)
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notifOptions);
        return true;
      }
    } catch {
      // Fallback to direct Notification constructor
    }
  }

  // 3. Direct Browser / Desktop OS Notification Bar
  try {
    new window.Notification(title, notifOptions);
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
  };

  persistAndEmit([item, ...cur]);

  if (!options.skipOsBar) {
    void postToNativeOrBrowserBar(
      cleanTitle,
      cleanBody || cleanTitle,
      item.tag || item.id,
      Boolean(options.silent)
    );
  }

  return item;
}
