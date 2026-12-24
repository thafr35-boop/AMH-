/**
 * Navigation safety helpers for external communication links (tel:, sms:, whatsapp://, intent://).
 * Prevents browser "Leave this page?" beforeunload prompts when triggering calls or messages
 * while still protecting unsaved/pending cloud sync data on real tab close or reload.
 */

const SUPPRESS_FLAG_KEY = '__suppressBeforeUnload' as const;
let suppressedUntilTimestamp = 0;
let suppressResetTimer: number | null = null;

declare global {
  interface Window {
    __suppressBeforeUnload?: boolean;
  }
}

export function isExternalCommunicationHref(href: string | null | undefined): boolean {
  if (!href) return false;
  const clean = href.trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.startsWith('tel:') ||
    clean.startsWith('sms:') ||
    clean.startsWith('smsto:') ||
    clean.startsWith('mms:') ||
    clean.startsWith('mailto:') ||
    clean.startsWith('whatsapp:') ||
    clean.startsWith('intent:') ||
    clean.startsWith('https://wa.me') ||
    clean.startsWith('http://wa.me') ||
    clean.startsWith('https://api.whatsapp.com') ||
    clean.startsWith('http://api.whatsapp.com')
  );
}

export function suppressBeforeUnloadTemporarily(durationMs = 2600): void {
  if (typeof window === 'undefined') return;
  const until = Date.now() + Math.max(500, durationMs);
  if (until > suppressedUntilTimestamp) {
    suppressedUntilTimestamp = until;
  }
  window[SUPPRESS_FLAG_KEY] = true;

  if (suppressResetTimer !== null) {
    window.clearTimeout(suppressResetTimer);
  }
  suppressResetTimer = window.setTimeout(() => {
    suppressResetTimer = null;
    if (Date.now() >= suppressedUntilTimestamp) {
      window[SUPPRESS_FLAG_KEY] = false;
    }
  }, Math.max(500, until - Date.now() + 20));
}

export function isBeforeUnloadSuppressed(): boolean {
  if (typeof window === 'undefined') return false;
  if (Date.now() < suppressedUntilTimestamp) return true;
  if (window[SUPPRESS_FLAG_KEY]) return true;
  return false;
}
