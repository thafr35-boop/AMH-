import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from './appPackager';
import { getSavedCustomCloudOrigin, isPreviewAuthGateOrigin } from './customCloudOrigin';
import { isLocalhostOrigin } from './firebase';

export interface MobileAuthBridgeSession {
  sid: string;
  pollSecret: string;
  bridgeOrigin: string;
  chromeFallbackUrl: string;
  chromeIntentUrl: string;
  expiresAt: number;
  clientType?: 'android-apk' | 'windows-exe';
  isLocalBridge?: boolean;
}

export interface MobileAuthBridgeTokens {
  idToken: string;
  accessToken: string;
  email: string;
  expiresInSec?: number;
}

const STALE_BRIDGE_HOST_FRAGMENT = 'amh-studio-561263072763.europe-west2.run.app';

function normalizeHttpsOrigin(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(trimmed)) return '';
  if (
    trimmed.includes(STALE_BRIDGE_HOST_FRAGMENT) ||
    /ais-dev-|localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(trimmed)
  ) {
    return '';
  }
  return trimmed;
}

export function resolveAuthBridgeOrigin(): string {
  const defaultOrigin = AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN.replace(/\/+$/, '');
  if (typeof window === 'undefined') {
    return defaultOrigin;
  }
  const proto = window.location.protocol;
  if (
    (proto === 'https:' || proto === 'http:') &&
    !isLocalhostOrigin() &&
    !/ais-dev-/i.test(window.location.origin)
  ) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return defaultOrigin;
}

/**
 * When running inside the Windows Desktop Setup EXE (`http://localhost:45731`),
 * reads `/__amh_config` to discover the live HTTPS `cloudOrigin` patched at download time,
 * falling back cleanly to `AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN`.
 */
export async function resolveDesktopAuthBridgeCandidates(): Promise<string[]> {
  const fallback = resolveAuthBridgeOrigin();
  const candidates: string[] = [];

  const savedCustom = getSavedCustomCloudOrigin();
  if (savedCustom && !isPreviewAuthGateOrigin(savedCustom)) {
    candidates.push(savedCustom);
  }

  if (typeof window !== 'undefined' && isLocalhostOrigin()) {
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 1500);
      try {
        const res = await fetch('/__amh_config', {
          cache: 'no-store',
          signal: ctrl.signal,
        });
        if (res.ok) {
          const cfg = (await res.json()) as { cloudOrigin?: unknown };
          const patched = normalizeHttpsOrigin(cfg?.cloudOrigin);
          if (patched) {
            candidates.push(patched);
          }
        }
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      // Ignore local config read failure; fall back to default live HTTPS origin
    }
  }

  if (fallback && !candidates.includes(fallback)) {
    candidates.push(fallback);
  }
  candidates.sort((a, b) => {
    const aPrev = isPreviewAuthGateOrigin(a) ? 1 : 0;
    const bPrev = isPreviewAuthGateOrigin(b) ? 1 : 0;
    return aPrev - bPrev;
  });
  return candidates;
}

/**
 * Builds an Android Intent URI that AMH-Accounting.apk's MainActivity.shouldOverrideUrlLoading
 * natively parses via Intent.parseUri(...) to launch REAL Google Chrome (bypassing Android WebView's
 * X-Requested-With / 403 disallowed_useragent block on accounts.google.com).
 */
export function buildAndroidChromeIntentUrl(httpsUrl: string): string {
  try {
    const parsed = new URL(httpsUrl);
    const hostAndPath = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    const scheme = parsed.protocol.replace(/:$/, '') || 'https';
    return `intent://${hostAndPath}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
      httpsUrl
    )};end`;
  } catch {
    return httpsUrl;
  }
}

/**
 * Builds an Android Intent URI to return the user from Chrome directly back into the AMH APK.
 */
export function buildReturnToAmhApkIntentUrl(pkg?: string): string {
  const isDebt =
    pkg === 'debt' ||
    pkg === 'com.amh.debtcollector' ||
    (typeof window !== 'undefined' &&
      (window as unknown as { __AMH_APP_MODE__?: string }).__AMH_APP_MODE__ === 'debt-collector');
  const resolvedPkg = isDebt ? 'com.amh.debtcollector' : 'com.amh.accounting';
  return `intent:#Intent;package=${resolvedPkg};action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end`;
}

export async function startMobileAuthBridgeSession(
  forceAccountPicker = false
): Promise<MobileAuthBridgeSession> {
  const candidates = await resolveDesktopAuthBridgeCandidates();
  let chosenOrigin = candidates[0] || resolveAuthBridgeOrigin();
  let sid = '';
  let pollSecret = '';
  let expiresInMs = 5 * 60 * 1000;

  // Never stall 2.5s+ calling cross-origin /api/auth-bridge/start against AI Studio preview gates
  // (ais-pre- / ais-dev- return 302 /__cookie_check.html to APK WebViews). Launch Chrome directly via amh://auth.
  const relayCandidates = candidates.filter((o) => !isPreviewAuthGateOrigin(o));

  for (const origin of relayCandidates) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? window.setTimeout(() => ctrl.abort(), 2000) : 0;
    try {
      const res = await fetch(`${origin}/api/auth-bridge/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: 'android-apk' }),
        signal: ctrl?.signal,
      });
      if (res.ok) {
        const parsed = (await res.json()) as {
          sid?: string;
          pollSecret?: string;
          expiresInMs?: number;
        };
        if (parsed?.sid && parsed?.pollSecret) {
          chosenOrigin = origin;
          sid = parsed.sid;
          pollSecret = parsed.pollSecret;
          expiresInMs = Number(parsed.expiresInMs) || expiresInMs;
          break;
        }
      }
    } catch {
      // Cross-origin proxy failure or timeout in Android WebView:
      // fall through cleanly to direct Chrome deep-link auth (amh://auth) + AMH-PAIR.
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  const isDebtApk =
    typeof window !== 'undefined' &&
    (window as unknown as { __AMH_APP_MODE__?: string }).__AMH_APP_MODE__ === 'debt-collector';

  const query = new URLSearchParams({
    authBridge: '1',
    mobile: '1',
    returnOrigin: 'amh://auth',
  });
  if (isDebtApk) {
    query.set('pkg', 'debt');
  }
  if (sid) {
    query.set('sid', sid);
  }
  if (forceAccountPicker) {
    query.set('prompt', 'select_account');
  }
  const chromeFallbackUrl = `${chosenOrigin}/?${query.toString()}`;
  const chromeIntentUrl = buildAndroidChromeIntentUrl(chromeFallbackUrl);

  return {
    sid,
    pollSecret,
    bridgeOrigin: chosenOrigin,
    chromeFallbackUrl,
    chromeIntentUrl,
    expiresAt: Date.now() + expiresInMs,
    clientType: 'android-apk',
  };
}

/**
 * Starts a secure Cloud Auth Bridge session for the Windows Desktop Setup EXE (`http://localhost:45731`),
 * enabling 1-click Google Sign-In on the authorized HTTPS domain with automatic relay back to localhost
 * via server polling + `window.opener.postMessage` + `returnOrigin` hash redirect.
 */
export async function startDesktopAuthBridgeSession(
  forceAccountPicker = false
): Promise<MobileAuthBridgeSession> {
  const candidates = await resolveDesktopAuthBridgeCandidates();
  const returnOrigin =
    typeof window !== 'undefined' ? window.location.origin.replace(/\/+$/, '') : '';

  let chosenOrigin = candidates[0] || resolveAuthBridgeOrigin();
  let sid = '';
  let pollSecret = '';
  let expiresInMs = 5 * 60 * 1000;
  let isLocalBridge = false;

  // PRIMARY PATH for Windows EXE: start the Auth Bridge session on the EXE's own local loopback server
  // (http://localhost:45731/__amh_auth_bridge/start). This completely eliminates AI Studio cookie-check
  // 302 redirects, CORS issues, Cloud Run restarts, and network stalls!
  if (typeof window !== 'undefined' && isLocalhostOrigin()) {
    for (let attempt = 0; attempt < 2 && !isLocalBridge; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => window.setTimeout(r, 250));
      }
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 2500);
        try {
          const localRes = await fetch('/__amh_auth_bridge/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client: 'windows-exe' }),
            signal: ctrl.signal,
          });
          if (localRes.ok) {
            const parsed = (await localRes.json()) as {
              ok?: boolean;
              sid?: string;
              pollSecret?: string;
              expiresInMs?: number;
            };
            if (parsed?.sid && parsed?.pollSecret) {
              sid = parsed.sid;
              pollSecret = parsed.pollSecret;
              expiresInMs = Number(parsed.expiresInMs) || expiresInMs;
              isLocalBridge = true;
            }
          }
        } finally {
          window.clearTimeout(timer);
        }
      } catch {
        // Retry once or fall back cleanly
      }
    }
  }

  if (!isLocalBridge) {
    for (const origin of candidates) {
      try {
        const res = await fetch(`${origin}/api/auth-bridge/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client: 'windows-exe' }),
        });
        if (res.ok) {
          const parsed = (await res.json()) as {
            sid?: string;
            pollSecret?: string;
            expiresInMs?: number;
          };
          if (parsed?.sid && parsed?.pollSecret) {
            chosenOrigin = origin;
            sid = parsed.sid;
            pollSecret = parsed.pollSecret;
            expiresInMs = Number(parsed.expiresInMs) || expiresInMs;
            break;
          }
        }
      } catch {
        // Try next candidate
      }
    }
  }

  // Fallback through same-origin local-server.ps1 proxy if direct HTTPS fetch failed
  if (!sid && typeof window !== 'undefined' && isLocalhostOrigin()) {
    try {
      const proxyRes = await fetch('/api/auth-bridge/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: 'windows-exe' }),
      });
      if (proxyRes.ok) {
        const parsed = (await proxyRes.json()) as {
          sid?: string;
          pollSecret?: string;
          expiresInMs?: number;
        };
        if (parsed?.sid && parsed?.pollSecret) {
          sid = parsed.sid;
          pollSecret = parsed.pollSecret;
          expiresInMs = Number(parsed.expiresInMs) || expiresInMs;
        }
      }
    } catch {
      // Even without sid, postMessage + returnOrigin redirect still work cleanly!
    }
  }

  const query = new URLSearchParams({
    authBridge: '1',
    desktop: '1',
  });
  if (isLocalBridge) {
    query.set('localBridge', '1');
  }
  if (sid) {
    query.set('sid', sid);
  }
  if (returnOrigin) {
    query.set('returnOrigin', returnOrigin);
  }
  if (forceAccountPicker) {
    query.set('prompt', 'select_account');
  }

  // If the only HTTPS origin is an AI Studio protected preview gate (ais-pre- / ais-dev-)
  // AND our local loopback bridge (http://localhost:45731) is active, route the system browser
  // to the local loopback DesktopAuthBridge so Google Sign-In works immediately with zero preview gate!
  const effectiveBridgeOrigin =
    isLocalBridge && returnOrigin && isPreviewAuthGateOrigin(chosenOrigin)
      ? returnOrigin
      : chosenOrigin;

  const bridgeUrl = `${effectiveBridgeOrigin}/desktop-auth?${query.toString()}`;

  return {
    sid,
    pollSecret,
    bridgeOrigin: isLocalBridge ? returnOrigin : chosenOrigin,
    chromeFallbackUrl: bridgeUrl,
    chromeIntentUrl: bridgeUrl,
    expiresAt: Date.now() + expiresInMs,
    clientType: 'windows-exe',
    isLocalBridge,
  };
}

/**
 * Triggers launching the real Chrome browser from inside the Android WebView APK.
 */
export function launchExternalChromeAuth(session: MobileAuthBridgeSession): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    AMHNativeSms?: { openExternalAuthUrl?: (url: string) => boolean };
  };
  if (typeof win.AMHNativeSms?.openExternalAuthUrl === 'function') {
    try {
      const opened = win.AMHNativeSms.openExternalAuthUrl(session.chromeFallbackUrl);
      if (opened) return;
    } catch {
      // Fall through to intent URI
    }
  }

  const isAndroid = /android/i.test(navigator.userAgent || '');
  if (isAndroid) {
    // MainActivity.shouldOverrideUrlLoading intercepts intent: via Intent.parseUri -> opens real Chrome
    window.location.href = session.chromeIntentUrl;
    return;
  }

  window.open(session.chromeFallbackUrl, '_blank', 'noopener,noreferrer');
}

/**
 * Opens an HTTPS Google Auth Bridge URL in the real Windows default browser
 * via the embedded EXE local server endpoint (`POST /__amh_open_external`),
 * bypassing WebView2 / Edge --app popup & disallowed_useragent restrictions.
 */
export async function launchExternalDesktopBrowserAuth(url: string): Promise<boolean> {
  if (typeof window === 'undefined' || !isLocalhostOrigin()) return false;
  const cleanUrl = String(url || '').trim();
  const isSafeExternalUrl =
    /^https:\/\//i.test(cleanUrl) ||
    /^http:\/\/(localhost|127\.0\.0\.1):45731(\/|\?|$)/i.test(cleanUrl);
  if (!isSafeExternalUrl || cleanUrl.length > 2048) return false;
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4500);
    try {
      const res = await fetch('/__amh_open_external', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
        signal: ctrl.signal,
      });
      if (!res.ok) return false;
      const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      return Boolean(data?.ok);
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

/**
 * Asks the embedded Windows EXE local server to restore and bring the AMH window
 * back to the foreground after external-browser Google authentication completes.
 */
export async function focusDesktopExeWindow(): Promise<void> {
  if (typeof window === 'undefined' || !isLocalhostOrigin()) return;
  try {
    await fetch('/__amh_focus_app', {
      method: 'POST',
      cache: 'no-store',
    });
  } catch {
    // Ignore when running outside EXE shell
  }
}

export async function pollMobileAuthBridgeSession(
  session: MobileAuthBridgeSession
): Promise<{ status: 'pending' | 'ready' | 'expired'; tokens?: MobileAuthBridgeTokens }> {
  if (!session.sid || !session.pollSecret) {
    return { status: 'pending' };
  }
  const pollPath = session.isLocalBridge ? '/__amh_auth_bridge/poll' : '/api/auth-bridge/poll';
  const url = `${session.bridgeOrigin}${pollPath}?sid=${encodeURIComponent(session.sid)}`;
  const res = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      'X-AMH-Poll-Secret': session.pollSecret,
    },
  });
  if (res.status === 404 || res.status === 410) {
    return { status: 'expired' };
  }
  if (!res.ok) {
    return { status: 'pending' };
  }
  const data = (await res.json()) as {
    status?: string;
    idToken?: string;
    accessToken?: string;
    email?: string;
    expiresInSec?: number;
  };
  if (data.status === 'ready' && (data.idToken || data.accessToken)) {
    return {
      status: 'ready',
      tokens: {
        idToken: String(data.idToken || ''),
        accessToken: String(data.accessToken || ''),
        email: String(data.email || ''),
        expiresInSec: Number(data.expiresInSec) || 3600,
      },
    };
  }
  if (data.status === 'expired') {
    return { status: 'expired' };
  }
  return { status: 'pending' };
}

export async function completeMobileAuthBridgeSession(
  sid: string,
  tokens: MobileAuthBridgeTokens
): Promise<boolean> {
  const cleanSid = String(sid || '').trim();
  if (!cleanSid || (!tokens.idToken && !tokens.accessToken)) return false;
  try {
    const res = await fetch('/api/auth-bridge/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sid: cleanSid,
        idToken: tokens.idToken || '',
        accessToken: tokens.accessToken || '',
        email: tokens.email || '',
        expiresInSec: Number(tokens.expiresInSec) || 3600,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
