export type AmhAppMode = 'full' | 'debt-collector';

declare global {
  interface Window {
    __AMH_APP_MODE__?: AmhAppMode;
    __AMH_APP_LOCKED__?: boolean;
  }
}

/**
 * Unified App Architecture:
 * Debt Collections (تحصيل الديون + المحاسب سوفت) and the Main ERP App are merged into ONE unified app.
 */
export function detectInitialAppMode(): AmhAppMode {
  return 'full';
}

/**
 * Returns true if the launch URL/flag explicitly requested opening directly on the
 * Debt Collections & Muhasib Soft tab inside the unified app.
 */
export function isCollectionsLaunchRequested(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__AMH_APP_MODE__ === 'debt-collector') {
    return true;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const appParam = (
      params.get('tab') ||
      params.get('app') ||
      params.get('mode') ||
      ''
    )
      .trim()
      .toLowerCase();
    return (
      appParam === 'debt-collector' ||
      appParam === 'debt_collector' ||
      appParam === 'collections' ||
      appParam === 'collector'
    );
  } catch {
    return false;
  }
}

/**
 * Unified app is never locked to a single tab — users always have full access to every section.
 */
export function isLockedDebtCollectorMode(): boolean {
  return false;
}

/**
 * Builds a direct URL to open the unified app on the Debt Collections & Muhasib Soft tab.
 */
export function buildDebtCollectorAppUrl(origin: string, _locked = false): string {
  const clean = (origin || '').replace(/\/+$/, '');
  const base = clean ? `${clean}/` : '/';
  return `${base}?tab=collections&autosync=1`;
}

const PHONE_ONLY_AUTO_SEND_KEY = 'amh_phone_only_auto_send_v2';
type PhoneOnlyListener = (phoneOnly: boolean) => void;
const phoneOnlyListeners = new Set<PhoneOnlyListener>();

/**
 * Returns true when running on a mobile phone / Android APK / iOS device
 * and false when running on Windows / Mac / Linux desktop browser or EXE.
 */
export function isPhoneDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const platformParam = (params.get('platform') || '').trim().toLowerCase();
    if (platformParam === 'exe' || platformParam === 'windows' || platformParam === 'desktop') {
      return false;
    }
    if (platformParam === 'apk' || platformParam === 'android' || platformParam === 'phone') {
      return true;
    }
  } catch {
    // ignore URL parse error
  }
  const ua = (navigator.userAgent || '').toLowerCase();
  const isDesktopOs =
    /windows nt|macintosh|x11;\s*linux|cros\s/i.test(ua) &&
    !/android|iphone|ipad|ipod|mobile/i.test(ua);
  if (isDesktopOs) {
    return false;
  }
  if (/android|iphone|ipod|mobile|iemobile|opera mini/i.test(ua)) {
    return true;
  }
  const hasNativeMobileBridge =
    typeof (window as { AMHNativeFiles?: unknown }).AMHNativeFiles !== 'undefined' ||
    typeof (window as { AMHNativeSms?: unknown }).AMHNativeSms !== 'undefined';
  return hasNativeMobileBridge;
}

/**
 * Returns true when running on Computer / Desktop / Windows EXE / Desktop Browser.
 */
export function isComputerDevice(): boolean {
  return !isPhoneDevice();
}

/**
 * Policy: Phone is strictly view & review only; schedule edits are disabled on phone.
 */
export function canEditScheduleTimesOnThisDevice(): boolean {
  return false;
}

/**
 * Policy: SMS text messages (manual & automatic SIM SMS) are allowed ONLY on Phone.
 */
export function canSendSmsOnThisDevice(): boolean {
  return isPhoneDevice();
}

export function loadPhoneOnlyAutoSendSetting(): boolean {
  return false;
}

export function savePhoneOnlyAutoSendSetting(phoneOnly: boolean): void {
  phoneOnlyListeners.forEach((cb) => {
    try {
      cb(phoneOnly);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribePhoneOnlyAutoSendSetting(listener: PhoneOnlyListener): () => void {
  phoneOnlyListeners.add(listener);
  return () => {
    phoneOnlyListeners.delete(listener);
  };
}

/**
 * Policy: ALL automatic/scheduled background WhatsApp sending runs ONLY on Computer.
 */
export function canRunBackgroundAutoSendOnThisDevice(): boolean {
  return !isPhoneDevice();
}

export function canRunDebtCollectionAutoSendOnThisDevice(): boolean {
  return !isPhoneDevice();
}

type DesktopInvoicesAutoSendListener = (desktopOnly: boolean) => void;
const desktopInvoicesListeners = new Set<DesktopInvoicesAutoSendListener>();

/**
 * Policy: Automatic WhatsApp sending on save for Invoices, Vouchers & Repairs runs ONLY on Computer.
 */
export function loadDesktopOnlyInvoicesAutoSendSetting(): boolean {
  return true;
}

export function saveDesktopOnlyInvoicesAutoSendSetting(desktopOnly: boolean): void {
  desktopInvoicesListeners.forEach((cb) => {
    try {
      cb(desktopOnly);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeDesktopOnlyInvoicesAutoSendSetting(
  listener: DesktopInvoicesAutoSendListener
): () => void {
  desktopInvoicesListeners.add(listener);
  return () => {
    desktopInvoicesListeners.delete(listener);
  };
}

/**
 * Policy: Automatic/silent cloud WhatsApp sending on save for Invoices, Vouchers & Repairs
 * runs ONLY on Computer (Phone is strictly read-only fetch & view).
 */
export function canRunInvoicesVouchersAutoSendOnThisDevice(): boolean {
  return !isPhoneDevice();
}

export const PHONE_READ_ONLY_EVENT = 'amh-phone-readonly-blocked';
export const PHONE_READ_ONLY_MESSAGE =
  'الهاتف في وضع العرض والمراجعة فقط: يستقبل ويطابق جميع البيانات من الكمبيوتر والسحابة ولا يرفع أو يعدّل أو يضيف أو يحذف أي بيانات.';

export const MOBILE_VOUCHER_DANGER_TITLE = 'إشعار خطر محاسبي';
export const MOBILE_VOUCHER_DANGER_MESSAGE =
  'الهاتف في وضع العرض والمراجعة فقط ولا يُسمح بإنشاء أو تعديل أو رفع السندات من الهاتف.';

/**
 * Policy: Phone / APK / Mobile browser is strictly VIEW & REVIEW ONLY
 * (zero mutations, zero uploads, receive & match everything from PC/cloud only).
 */
export function isPhoneReadOnlyMode(): boolean {
  return isPhoneDevice();
}

/**
 * Disabled: Phone is strictly view & review only and must never create/edit/upload vouchers.
 */
export function canMutateVouchersOnMobile(): boolean {
  return false;
}

export function notifyPhoneReadOnlyBlocked(customMessage?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(PHONE_READ_ONLY_EVENT, {
        detail: { message: customMessage || PHONE_READ_ONLY_MESSAGE },
      })
    );
  } catch {
    // ignore event errors
  }
}

export function assertNotPhoneReadOnly(): void {
  if (isPhoneReadOnlyMode()) {
    notifyPhoneReadOnlyBlocked();
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
}
