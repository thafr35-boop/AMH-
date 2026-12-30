import { initializeApp } from 'firebase/app';
import {
  Auth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  waitForPendingWrites,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { clearCachedUserSession } from './offlineAuth';

const app = initializeApp(firebaseConfig);

const isBrowserEnv = typeof window !== 'undefined';

export function isMobileBrowserRuntime(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile|Capacitor|Cordova|wv/i.test(navigator.userAgent || '');
}

const isMobileEnv = isBrowserEnv && isMobileBrowserRuntime();

let firestoreInstance: Firestore;
try {
  // Mobile browsers & Android/iOS WebViews suffer severe IndexedDB lock contention under
  // multi-tab ownership negotiation. Use single-tab ownership on mobile for instant startup
  // and zero cache stalls, while keeping multi-tab persistence on PC/Desktop.
  const tabManager = isMobileEnv
    ? persistentSingleTabManager({ forceOwnership: true })
    : persistentMultipleTabManager();
  firestoreInstance = initializeFirestore(
    app,
    {
      // Force standard HTTP long-polling in browser environments so proxies, firewalls,
      // and ISPs that buffer WebChannel streams never trigger 10-second offline timeouts.
      ...(isBrowserEnv ? { experimentalForceLongPolling: true } : {}),
      localCache: persistentLocalCache({ tabManager }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  try {
    firestoreInstance = initializeFirestore(
      app,
      {
        ...(isBrowserEnv ? { experimentalForceLongPolling: true } : {}),
        localCache: persistentLocalCache({
          tabManager: persistentSingleTabManager({ forceOwnership: true }),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      firestoreInstance = initializeFirestore(
        app,
        {
          ...(isBrowserEnv ? { experimentalForceLongPolling: true } : {}),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}

export const db = firestoreInstance;

// Initialize Auth with permanent per-device IndexedDB + localStorage persistence BEFORE the first read,
// so signing in on Phone NEVER invalidates, drops, or asks for re-authentication on Computer (and vice versa).
let authInstance: Auth;
try {
  authInstance = isBrowserEnv
    ? initializeAuth(app, {
        persistence: [indexedDBLocalPersistence, browserLocalPersistence],
        popupRedirectResolver: browserPopupRedirectResolver,
      })
    : getAuth(app);
} catch {
  authInstance = getAuth(app);
  if (isBrowserEnv) {
    void setPersistence(authInstance, indexedDBLocalPersistence).catch(() =>
      setPersistence(authInstance, browserLocalPersistence).catch(() => {
        // Default persistence already active
      })
    );
  }
}

export const auth = authInstance;
export const googleProvider = new GoogleAuthProvider();
export const GOOGLE_DRIVE_BACKUP_SCOPE = 'https://www.googleapis.com/auth/drive.file';
googleProvider.addScope(GOOGLE_DRIVE_BACKUP_SCOPE);

export const GOOGLE_OAUTH_CLIENT_ID = String(
  (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || ''
).trim();

const AMH_DRIVE_TOKEN_STORAGE_KEY = 'amh_drive_token_meta_v1';
const DRIVE_PRE_EXPIRY_REFRESH_MS = 10 * 60 * 1000;
const DRIVE_DEFAULT_TTL_SEC = 3600;

interface PersistedDriveTokenMeta {
  token: string;
  expiresAtMs: number;
  grantedAtMs: number;
  uid: string;
  email?: string;
}

let cachedGoogleDriveAccessToken: string | null = null;
let cachedGoogleDriveExpiresAtMs = 0;
let cachedGoogleDriveUid = '';
let drivePreExpiryTimer: number | null = null;
let inFlightSilentDriveRefresh: Promise<string | null> | null = null;
const driveTokenListeners = new Set<(connected: boolean) => void>();

function notifyDriveTokenListeners(): void {
  const connected = isGoogleDriveTokenValid();
  driveTokenListeners.forEach((fn) => {
    try {
      fn(connected);
    } catch {
      // ignore listener errors
    }
  });
}

function readPersistedDriveTokenMeta(expectedUid?: string | null): PersistedDriveTokenMeta | null {
  if (!isBrowserEnv) return null;
  try {
    const raw = window.localStorage.getItem(AMH_DRIVE_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDriveTokenMeta>;
    const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
    const expiresAtMs = Number(parsed.expiresAtMs || 0);
    const grantedAtMs = Number(parsed.grantedAtMs || 0);
    const uid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    if (!token || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now() + 30_000) {
      window.localStorage.removeItem(AMH_DRIVE_TOKEN_STORAGE_KEY);
      return null;
    }
    if (expectedUid && uid && expectedUid !== uid) {
      return null;
    }
    return {
      token,
      expiresAtMs,
      grantedAtMs: grantedAtMs > 0 ? grantedAtMs : Date.now(),
      uid,
      email: typeof parsed.email === 'string' ? parsed.email : '',
    };
  } catch {
    return null;
  }
}

function writePersistedDriveTokenMeta(meta: PersistedDriveTokenMeta | null): void {
  if (!isBrowserEnv) return;
  try {
    if (meta && meta.token) {
      window.localStorage.setItem(AMH_DRIVE_TOKEN_STORAGE_KEY, JSON.stringify(meta));
    } else {
      window.localStorage.removeItem(AMH_DRIVE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

function clearDrivePreExpiryTimer(): void {
  if (drivePreExpiryTimer !== null && isBrowserEnv) {
    window.clearTimeout(drivePreExpiryTimer);
  }
  drivePreExpiryTimer = null;
}

function scheduleDrivePreExpiryRefresh(): void {
  clearDrivePreExpiryTimer();
  if (!isBrowserEnv || !cachedGoogleDriveAccessToken || cachedGoogleDriveExpiresAtMs <= 0) {
    return;
  }
  const targetMs = cachedGoogleDriveExpiresAtMs - DRIVE_PRE_EXPIRY_REFRESH_MS;
  const delayMs = Math.max(15_000, targetMs - Date.now());
  // Cap single timer at 6 hours to avoid 32-bit setTimeout overflow
  const clampedDelay = Math.min(delayMs, 6 * 60 * 60 * 1000);
  drivePreExpiryTimer = window.setTimeout(() => {
    drivePreExpiryTimer = null;
    if (cachedGoogleDriveExpiresAtMs > Date.now() + DRIVE_PRE_EXPIRY_REFRESH_MS + 5_000) {
      scheduleDrivePreExpiryRefresh();
      return;
    }
    void requestSilentDriveTokenRefresh();
  }, clampedDelay);
}

export function isGoogleDriveTokenValid(): boolean {
  if (!cachedGoogleDriveAccessToken) return false;
  if (cachedGoogleDriveExpiresAtMs > 0 && cachedGoogleDriveExpiresAtMs <= Date.now() + 15_000) {
    return false;
  }
  return true;
}

export function getGoogleDriveTokenExpiresAt(): number {
  return cachedGoogleDriveExpiresAtMs;
}

export function getGoogleDriveAccessToken(): string | null {
  if (!isGoogleDriveTokenValid()) return null;
  return cachedGoogleDriveAccessToken;
}

export function setGoogleDriveAccessToken(
  token: string | null | undefined,
  expiresInSec = DRIVE_DEFAULT_TTL_SEC,
  uidHint?: string | null
): void {
  const clean = typeof token === 'string' && token.trim() ? token.trim() : null;
  if (!clean) {
    clearGoogleDriveAccessToken({ wipePersisted: true });
    return;
  }
  const safeTtlSec = Number.isFinite(expiresInSec) && expiresInSec > 60 ? Math.floor(expiresInSec) : DRIVE_DEFAULT_TTL_SEC;
  const now = Date.now();
  const nextExpiresAt = now + safeTtlSec * 1000;
  const resolvedUid = (uidHint || authInstance.currentUser?.uid || cachedGoogleDriveUid || '').trim();
  const changed =
    cachedGoogleDriveAccessToken !== clean ||
    Math.abs(cachedGoogleDriveExpiresAtMs - nextExpiresAt) > 10_000;

  cachedGoogleDriveAccessToken = clean;
  cachedGoogleDriveExpiresAtMs = nextExpiresAt;
  if (resolvedUid) cachedGoogleDriveUid = resolvedUid;

  writePersistedDriveTokenMeta({
    token: clean,
    expiresAtMs: nextExpiresAt,
    grantedAtMs: now,
    uid: resolvedUid,
    email: authInstance.currentUser?.email || '',
  });
  scheduleDrivePreExpiryRefresh();
  if (changed) {
    notifyDriveTokenListeners();
  }
}

export function hydratePersistedGoogleDriveToken(expectedUid?: string | null): boolean {
  if (isGoogleDriveTokenValid()) return true;
  const restored = readPersistedDriveTokenMeta(expectedUid);
  if (!restored) return false;
  cachedGoogleDriveAccessToken = restored.token;
  cachedGoogleDriveExpiresAtMs = restored.expiresAtMs;
  cachedGoogleDriveUid = restored.uid;
  scheduleDrivePreExpiryRefresh();
  notifyDriveTokenListeners();
  return true;
}

export function clearGoogleDriveAccessToken(opts?: { wipePersisted?: boolean }): void {
  clearDrivePreExpiryTimer();
  const had = Boolean(cachedGoogleDriveAccessToken);
  cachedGoogleDriveAccessToken = null;
  cachedGoogleDriveExpiresAtMs = 0;
  if (opts?.wipePersisted !== false) {
    cachedGoogleDriveUid = '';
    writePersistedDriveTokenMeta(null);
  }
  if (had) {
    notifyDriveTokenListeners();
  }
}

export function subscribeGoogleDriveConnection(cb: (connected: boolean) => void): () => void {
  driveTokenListeners.add(cb);
  if (!isGoogleDriveTokenValid()) {
    hydratePersistedGoogleDriveToken(authInstance.currentUser?.uid || null);
  }
  cb(isGoogleDriveTokenValid());
  return () => {
    driveTokenListeners.delete(cb);
  };
}

let gisScriptPromise: Promise<boolean> | null = null;

function ensureGoogleIdentityScriptLoaded(): Promise<boolean> {
  if (!isBrowserEnv) return Promise.resolve(false);
  const w = window as unknown as {
    google?: { accounts?: { oauth2?: { initTokenClient?: unknown } } };
  };
  if (w.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.resolve(false);
  }
  if (gisScriptPromise) return gisScriptPromise;
  gisScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-amh-gis="1"]');
    if (existing) {
      const checkTimer = window.setTimeout(() => resolve(Boolean(w.google?.accounts?.oauth2?.initTokenClient)), 2500);
      existing.addEventListener('load', () => {
        window.clearTimeout(checkTimer);
        resolve(Boolean(w.google?.accounts?.oauth2?.initTokenClient));
      }, { once: true });
      existing.addEventListener('error', () => {
        window.clearTimeout(checkTimer);
        resolve(false);
      }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.setAttribute('data-amh-gis', '1');
    const timeoutId = window.setTimeout(() => {
      resolve(Boolean(w.google?.accounts?.oauth2?.initTokenClient));
    }, 5000);
    script.onload = () => {
      window.clearTimeout(timeoutId);
      resolve(Boolean(w.google?.accounts?.oauth2?.initTokenClient));
    };
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      gisScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

/**
 * Attempts a silent Google Identity Services (GIS) OAuth access token renewal without disturbing the user.
 * Safe in offline mode and WebView/EXE hosts (falls back cleanly to persisted metadata or manual re-link if blocked).
 */
export async function requestSilentDriveTokenRefresh(): Promise<string | null> {
  if (!isBrowserEnv || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return null;
  }
  if (inFlightSilentDriveRefresh) {
    return inFlightSilentDriveRefresh;
  }
  inFlightSilentDriveRefresh = (async (): Promise<string | null> => {
    // Inside standalone EXE localhost server, check optional local loopback silent refresh endpoint first
    if (isLocalhostOrigin() && typeof fetch !== 'undefined') {
      try {
        const res = await fetch('/__amh_auth_bridge/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
        });
        if (res.ok) {
          const data = (await res.json()) as { accessToken?: string; expiresInSec?: number };
          if (data?.accessToken) {
            const ttlSec = Number(data.expiresInSec) || DRIVE_DEFAULT_TTL_SEC;
            setGoogleDriveAccessToken(data.accessToken, ttlSec, authInstance.currentUser?.uid || null);
            return data.accessToken;
          }
        }
      } catch {
        // Endpoint absent or offline — continue gracefully
      }
    }
    // Invoke interactive-free GIS token client on HTTPS browser origins where Google OAuth JS origin is authorized
    if (!GOOGLE_OAUTH_CLIENT_ID || isLocalhostOrigin() || isNativeMobileWebView()) {
      return null;
    }
    const ready = await ensureGoogleIdentityScriptLoaded();
    if (!ready) return null;

    type GisTokenResponse = {
      access_token?: string;
      expires_in?: number | string;
      error?: string;
    };
    const w = window as unknown as {
      google?: {
        accounts?: {
          oauth2?: {
            initTokenClient?: (cfg: {
              client_id: string;
              scope: string;
              prompt?: string;
              hint?: string;
              callback: (resp: GisTokenResponse) => void;
              error_callback?: (err: { type?: string }) => void;
            }) => { requestAccessToken: (overrideConfig?: { prompt?: string }) => void };
          };
        };
      };
    };
    const initClient = w.google?.accounts?.oauth2?.initTokenClient;
    if (!initClient) return null;

    const hintEmail =
      authInstance.currentUser?.email ||
      readPersistedDriveTokenMeta(authInstance.currentUser?.uid || null)?.email ||
      undefined;

    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (tok: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(tok);
      };
      const timer = window.setTimeout(() => done(null), 6500);
      try {
        const client = initClient({
          client_id: GOOGLE_OAUTH_CLIENT_ID,
          scope: `email profile ${GOOGLE_DRIVE_BACKUP_SCOPE}`,
          prompt: '',
          ...(hintEmail ? { hint: hintEmail } : {}),
          callback: (resp) => {
            if (resp && !resp.error && resp.access_token) {
              const ttlSec = Number(resp.expires_in) || DRIVE_DEFAULT_TTL_SEC;
              setGoogleDriveAccessToken(resp.access_token, ttlSec, authInstance.currentUser?.uid);
              done(resp.access_token);
            } else {
              done(null);
            }
          },
          error_callback: () => done(null),
        });
        client.requestAccessToken({ prompt: '' });
      } catch {
        done(null);
      }
    });
  })().finally(() => {
    inFlightSilentDriveRefresh = null;
  });
  return inFlightSilentDriveRefresh;
}

if (isBrowserEnv) {
  // Hydrate any valid cached Drive token immediately on module boot
  hydratePersistedGoogleDriveToken(authInstance.currentUser?.uid || null);
  try {
    authInstance.onAuthStateChanged((user) => {
      if (user) {
        hydratePersistedGoogleDriveToken(user.uid);
      } else {
        // Do NOT wipe a valid persisted Drive token when auth.currentUser is null
        // (Local-Only mode or transient Firebase hydration lag). Explicit signOutUser() clears it.
        hydratePersistedGoogleDriveToken(null);
      }
    });
  } catch {
    // ignore in non-browser contexts
  }
}

export const FIREBASE_QUOTA_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const blob = `${name} ${code} ${msg}`;
  // Never confuse browser localStorage / IndexedDB storage quota errors with Firestore server quota!
  if (/localstorage|indexeddb|setitem|storage\s*quota|domexception|exceeded\s+the\s+quota|quotaexceedederror/i.test(blob) && !/resource[-_ ]?exhausted|firestore/i.test(blob)) {
    return false;
  }
  return /resource[-_ ]?exhausted|firestore.*quota|quota\s+exceeded/i.test(blob);
}

type DeferredWriteErrorListener = (error: unknown) => void;
const deferredWriteErrorListeners = new Set<DeferredWriteErrorListener>();

export function subscribeDeferredWriteErrors(listener: DeferredWriteErrorListener): () => void {
  deferredWriteErrorListeners.add(listener);
  return () => {
    deferredWriteErrorListeners.delete(listener);
  };
}

function notifyDeferredWriteError(err: unknown) {
  console.warn('Deferred cloud sync error:', err);
  if (isQuotaExceededError(err)) {
    markFirestoreQuotaPaused();
  }
  deferredWriteErrorListeners.forEach((fn) => {
    try {
      fn(err);
    } catch {
      // Ignore listener error
    }
  });
}

const QUOTA_PAUSE_STORAGE_KEY = 'amh_firestore_quota_pause_v1';
const QUOTA_PAUSE_VERSION = 2;
const QUOTA_PAUSE_FALLBACK_MS = 4 * 60 * 60 * 1000;
const QUOTA_PAUSE_HARD_CAP_MS = 12 * 60 * 60 * 1000;

export function getPacificDayKey(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function readPersistedQuotaPause(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(QUOTA_PAUSE_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as {
      v?: number;
      pausedAt?: number;
      pacificDay?: string;
      utcDay?: string;
    };
    // Auto-clear legacy false-positive lockouts created before v2 narrowed QuotaExceededError detection
    if (parsed.v !== QUOTA_PAUSE_VERSION) {
      window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
      return false;
    }
    const nowMs = Date.now();
    // Hard safety cap: never stay paused longer than 12h regardless of clock/timezone drift
    if (typeof parsed.pausedAt === 'number' && parsed.pausedAt > 0 && nowMs - parsed.pausedAt >= QUOTA_PAUSE_HARD_CAP_MS) {
      window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
      return false;
    }
    const currentPacificDay = getPacificDayKey();
    if (parsed.pacificDay) {
      if (parsed.pacificDay !== currentPacificDay) {
        window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
        return false;
      }
      return true;
    }
    const nowUtcDay = new Date().toISOString().slice(0, 10);
    if (parsed.utcDay && parsed.utcDay !== nowUtcDay) {
      window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
      return false;
    }
    if (typeof parsed.pausedAt === 'number' && nowMs - parsed.pausedAt < QUOTA_PAUSE_FALLBACK_MS) {
      return true;
    }
    window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
    return false;
  } catch {
    return false;
  }
}

function writePersistedQuotaPause(paused: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (paused) {
      window.localStorage.setItem(
        QUOTA_PAUSE_STORAGE_KEY,
        JSON.stringify({
          v: QUOTA_PAUSE_VERSION,
          pausedAt: Date.now(),
          pacificDay: getPacificDayKey(),
          utcDay: new Date().toISOString().slice(0, 10),
        })
      );
    } else {
      window.localStorage.removeItem(QUOTA_PAUSE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

// Track whether disableNetwork(db) was explicitly invoked so we never trigger spurious
// enableNetwork(db) WatchStream resets (which can cause "Target ID already exists" races)
let isNetworkManuallyDisabled = false;
let isPausedForQuota = readPersistedQuotaPause();
const quotaPausedListeners = new Set<(paused: boolean) => void>();

// If we already hit daily quota recently, disable Firestore network immediately before any listener/probe fires
if (isPausedForQuota) {
  isNetworkManuallyDisabled = true;
  void disableNetwork(db).catch(() => {
    // Ignore transient toggle error
  });
}

export function refreshFirestoreQuotaPauseState(): boolean {
  if (!isPausedForQuota) return false;
  const stillPaused = readPersistedQuotaPause();
  if (!stillPaused) {
    isPausedForQuota = false;
    notifyQuotaPaused(false);
    void enableFirestoreSync(true);
  }
  return isPausedForQuota;
}

export function isFirestoreQuotaPaused(): boolean {
  if (isPausedForQuota) {
    return refreshFirestoreQuotaPauseState();
  }
  return false;
}

export function subscribeQuotaPaused(listener: (paused: boolean) => void): () => void {
  quotaPausedListeners.add(listener);
  listener(isFirestoreQuotaPaused());
  return () => {
    quotaPausedListeners.delete(listener);
  };
}

function notifyQuotaPaused(paused: boolean) {
  quotaPausedListeners.forEach((fn) => {
    try {
      fn(paused);
    } catch {
      // Ignore listener error
    }
  });
}

export function markFirestoreQuotaPaused(): void {
  writePersistedQuotaPause(true);
  if (!isPausedForQuota) {
    isPausedForQuota = true;
    notifyQuotaPaused(true);
  }
  void disableFirestoreSync();
}

export async function clearFirestoreQuotaPaused(): Promise<void> {
  writePersistedQuotaPause(false);
  if (isPausedForQuota) {
    isPausedForQuota = false;
    notifyQuotaPaused(false);
  }
  await enableFirestoreSync(true);
}

// Automatically lift daily quota pause as soon as midnight Pacific passes (even if app stays open in background)
if (typeof window !== 'undefined') {
  const checkQuotaRollover = () => {
    if (isPausedForQuota) {
      refreshFirestoreQuotaPauseState();
    }
  };
  window.setInterval(checkQuotaRollover, 60_000);
  window.addEventListener('online', checkQuotaRollover);
  window.addEventListener('focus', checkQuotaRollover);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkQuotaRollover();
    }
  });
}

/**
 * Resolves immediately once Firestore has queued a write into local IndexedDB cache when offline,
 * quota-paused, or on slow/stalled connections, while letting Firestore automatically sync the
 * mutation to the cloud as soon as connectivity / quota returns.
 */
export async function commitOfflineSafe<T>(
  writePromise: Promise<T>,
  timeoutMs = 2500
): Promise<boolean> {
  if (
    isPausedForQuota ||
    isNetworkManuallyDisabled ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    void writePromise.catch((err) => {
      notifyDeferredWriteError(err);
    });
    return false;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const confirmed = await Promise.race<boolean>([
      writePromise.then(
        () => true,
        (err) => {
          if (isQuotaExceededError(err)) {
            markFirestoreQuotaPaused();
            return false;
          }
          throw err;
        }
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => {
          // Local cache already applied optimistically; keep cloud sync running in background
          void writePromise.catch((err) => {
            notifyDeferredWriteError(err);
          });
          resolve(false);
        }, timeoutMs);
      }),
    ]);
    return confirmed;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function enableFirestoreSync(forceEvenIfQuotaPaused = false): Promise<void> {
  if (isPausedForQuota && !forceEvenIfQuotaPaused) return;
  if (!isNetworkManuallyDisabled) return;
  try {
    await enableNetwork(db);
    isNetworkManuallyDisabled = false;
  } catch {
    // Ignore transient network toggle errors
  }
}

export async function disableFirestoreSync(): Promise<void> {
  if (isNetworkManuallyDisabled) return;
  isNetworkManuallyDisabled = true;
  try {
    await disableNetwork(db);
  } catch {
    isNetworkManuallyDisabled = false;
    // Ignore transient network toggle errors
  }
}

/**
 * Detects transient Firestore WebChannel watch-stream Target ID collisions
 * (not permission/rule errors) so onSnapshot listeners can cleanly re-attach.
 */
export function isTransientTargetIdError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /Target ID already exists/i.test(msg);
}

export async function flushPendingSync(timeoutMs = 5000): Promise<void> {
  if (isPausedForQuota || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  try {
    await Promise.race([
      waitForPendingWrites(db),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaPaused();
    }
    // Ignore if offline; local cache preserves queued mutations automatically
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function formatCloudErrorArabic(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const combined = `${code} ${msg}`;
  if (/resource-exhausted|quota/i.test(combined)) {
    return 'تم تجاوز الحد اليومي للسحابة مؤقتاً — تم حفظ العملية محلياً بأمان وستُرفع لاحقاً.';
  }
  if (/permission-denied|unauthenticated|missing or insufficient permissions/i.test(combined)) {
    return 'تعذر التوثيق مع السحابة — تأكد من تسجيل الدخول بنفس حساب Google أو أعد ربط السحابة.';
  }
  if (/unavailable|network|offline|deadline-exceeded|failed to fetch/i.test(combined)) {
    return 'انقطع الاتصال بالشبكة مؤقتاً — تم حفظ البيانات محلياً وستُزامن تلقائياً.';
  }
  if (/invalid-argument/i.test(combined)) {
    return 'توجد قيمة غير صالحة في الحقول المدخلة — يرجى مراجعة البيانات والمحاولة مجدداً.';
  }
  if (/already-exists/i.test(combined)) {
    return 'هذا السجل مسجل مسبقاً.';
  }
  if (/not-found/i.test(combined)) {
    return 'السجل المطلوب غير موجود أو تم حذفه مسبقاً.';
  }
  if (msg && /[\u0600-\u06FF]/.test(msg)) {
    return msg;
  }
  return 'تعذر إتمام العملية السحابية مؤقتاً — يرجى المحاولة مرة أخرى.';
}

export function formatGoogleAuthErrorArabic(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const combined = `${code} ${msg}`;

  if (/disallowed_useragent/i.test(combined)) {
    return 'متصفح التطبيق الداخلي مقيد بواسطة Google (disallowed_useragent) — اضغط زر «فتح نافذة Google السحابية الآمنة» لإتمام الدخول عبر متصفح النظام ثم العودة تلقائياً.';
  }
  if (/unauthorized-domain/i.test(combined)) {
    return 'النطاق المحلي غير مخوّل لتسجيل الدخول المباشر (unauthorized-domain) — سيُفتح متصفح النظام الخارجي لإتمام التوثيق وإعادتك تلقائياً.';
  }
  if (/popup-blocked/i.test(combined)) {
    return 'تم حظر النافذة المنبثقة لتسجيل الدخول — اسمح بالنوافذ المنبثقة أو استخدم متصفح النظام الخارجي لإكمال الدخول.';
  }
  if (/popup-closed-by-user|cancelled-popup-request/i.test(combined)) {
    return 'تم إغلاق نافذة تسجيل الدخول قبل إتمامها. اضغط «إعادة المحاولة» للمتابعة.';
  }
  if (/network-request-failed|offline|unavailable|failed to fetch|timeout|aborted/i.test(combined)) {
    return 'تعذر الاتصال بخوادم Google — تحقق من اتصال الإنترنت ثم اضغط «إعادة المحاولة».';
  }
  if (/operation-not-allowed/i.test(combined)) {
    return 'تسجيل الدخول بحساب Google غير مفعّل في إعدادات الخادم (operation-not-allowed).';
  }
  if (/operation-not-supported-in-this-environment|web-storage-unsupported/i.test(combined)) {
    return 'المتصفح الحالي يقيّد نوافذ تسجيل الدخول أو تخزين الجلسة — اسمح بملفات تعريف الارتباط أو جرّب متصفح Chrome العادي ثم اضغط «إعادة المحاولة».';
  }
  if (/internal-error|missing-initial-state/i.test(combined)) {
    return 'تعذر إكمال نافذة Google السحابية (internal-error) — سيتم التحويل التلقائي لتسجيل الدخول بالصفحة الكاملة أو اضغط «إعادة المحاولة».';
  }
  if (/invalid-api-key|app-not-authorized|configuration-not-found/i.test(combined)) {
    return `إعدادات ربط Google غير مطابقة (${code || 'config-error'}). يرجى استخدام رمز الربط السحابي (AMH-PAIR) أو المحاولة من المتصفح.`;
  }
  if (/expired|invalid-credential/i.test(combined)) {
    return 'انتهت صلاحية رمز المصادقة — يرجى الضغط على «إعادة المحاولة» لتجديد الدخول.';
  }
  if (msg && /[\u0600-\u06FF]/.test(msg)) {
    return msg;
  }
  const detailTag = code || (msg ? msg.slice(0, 60) : '');
  return detailTag
    ? `تعذر إتمام تسجيل الدخول بحساب Google (${detailTag}). اضغط «إعادة المحاولة» أو استخدم رمز الربط السحابي (AMH-PAIR).`
    : 'تعذر إتمام تسجيل الدخول بحساب Google. اضغط «إعادة المحاولة» أو استخدم رمز الربط السحابي (AMH-PAIR).';
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatCloudErrorArabic(error));
}

export function isLocalhostOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

/**
 * Returns true when running inside the packaged Android/iOS Capacitor APK or an embedded mobile WebView.
 */
export function isNativeMobileWebView(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    AMHNativeSms?: unknown;
  };
  if (typeof win.Capacitor?.isNativePlatform === 'function' && win.Capacitor.isNativePlatform()) {
    return true;
  }
  if (win.AMHNativeSms) return true;
  const proto = window.location.protocol;
  if (proto === 'capacitor:' || proto === 'ionic:') return true;
  const ua = navigator.userAgent || '';
  const isMobileUa = /android|iphone|ipad|ipod/i.test(ua);
  if (isMobileUa && isLocalhostOrigin()) return true;
  if (/;\s*wv\)/i.test(ua) || /\bFBAN|FBAV|Instagram|Line\/|WebView\b/i.test(ua)) return true;
  return false;
}

/**
 * Returns true ONLY when running inside a local-bundled Capacitor/Ionic APK (https://localhost,
 * capacitor://, ionic://) where Google OAuth cannot authorize localhost directly.
 * Returns false when the Android APK loads the live HTTPS production URL directly.
 */
export function isLocalhostMobileApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (!isNativeMobileWebView()) return false;
  const proto = window.location.protocol;
  return isLocalhostOrigin() || proto === 'capacitor:' || proto === 'ionic:';
}

/**
 * Returns true when running inside the native C++ (Win32 + WebView2) Windows desktop container.
 */
export function isCppWebView2Host(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    AMHDesktopBridge?: unknown;
    chrome?: { webview?: { postMessage?: unknown } };
  };
  return Boolean(win.AMHDesktopBridge || win.chrome?.webview?.postMessage);
}

/**
 * Returns true ONLY for the self-contained Windows Desktop EXE (Electron, Setup EXE, or Native C++ WebView2),
 * NOT for Android Capacitor APKs (https://localhost on Android).
 */
export function isDesktopLocalExe(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (isCppWebView2Host()) return true;
  if (!isLocalhostOrigin()) return false;
  if (isNativeMobileWebView()) return false;
  const ua = navigator.userAgent || '';
  if (/android|iphone|ipad|ipod|mobile/i.test(ua)) return false;
  return true;
}

/**
 * Returns true specifically when running inside the packaged Windows Desktop Setup EXE
 * (embedded localhost:45731, `?platform=exe&embedded=1`, or C++ WebView2 host).
 */
export function isSetupDesktopExeRuntime(): boolean {
  if (!isDesktopLocalExe()) return false;
  if (isCppWebView2Host()) return true;
  if (typeof window === 'undefined') return false;
  if (window.location.port === '45731') return true;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('platform') === 'exe' || params.get('embedded') === '1';
  } catch {
    return false;
  }
}

function isMobileBrowserEnv(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
}

function isDesktopAuthBridgePage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const isBridgeRoute =
      window.location.pathname === '/desktop-auth' || params.get('authBridge') === '1';
    return (
      isBridgeRoute &&
      !isNativeMobileWebView() &&
      !isCppWebView2Host()
    );
  } catch {
    return false;
  }
}

function isExternalDesktopAuthBridgePage(): boolean {
  return isDesktopAuthBridgePage() && !isLocalhostOrigin();
}

const BRIDGE_REDIRECT_ATTEMPT_KEY = 'amh_bridge_redirect_attempted_v1';

export async function signInWithGoogle(forceAccountPicker = false) {
  const createProvider = (withDriveScope: boolean) => {
    const p = new GoogleAuthProvider();
    p.addScope('email');
    p.addScope('profile');
    if (withDriveScope) {
      p.addScope(GOOGLE_DRIVE_BACKUP_SCOPE);
    }
    if (forceAccountPicker) {
      p.setCustomParameters({ prompt: 'select_account' });
    }
    return p;
  };

  const provider = createProvider(true);
  // IMPORTANT: Never await setPersistence() before signInWithPopup() — initializeAuth() already
  // configures [indexedDBLocalPersistence, browserLocalPersistence], and awaiting async storage
  // breaks transient user-gesture activation in Edge/Chrome --app windows, causing auth/popup-blocked.
  try {
    const res = await signInWithPopup(auth, provider);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(BRIDGE_REDIRECT_ATTEMPT_KEY);
      } catch {
        // ignore
      }
    }
    return res;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const msg = err instanceof Error ? err.message : String(err || '');
    const combined = `${code} ${msg}`;

    const isPopupRecoverable =
      /popup-blocked|operation-not-supported-in-this-environment|web-storage-unsupported|internal-error|missing-initial-state|cors-unsupported/i.test(
        combined
      );

    // For regular mobile browsers (or when same-origin with Firebase authDomain), fall back once
    // to signInWithRedirect on popup blocks. Avoid cross-origin signInWithRedirect on desktop
    // Chrome bridges where third-party storage partitioning causes getRedirectResult() to return null.
    const sameAsAuthDomain =
      typeof window !== 'undefined' &&
      window.location.hostname === String((auth as { config?: { authDomain?: string } })?.config?.authDomain || '');
    const canUseRedirectFallback =
      isPopupRecoverable &&
      !isNativeMobileWebView() &&
      !isCppWebView2Host() &&
      ((!isLocalhostOrigin() && isMobileBrowserEnv()) || (isDesktopAuthBridgePage() && sameAsAuthDomain));

    if (canUseRedirectFallback) {
      let alreadyTriedRedirect = false;
      try {
        const lastAttempt = Number(window.sessionStorage.getItem(BRIDGE_REDIRECT_ATTEMPT_KEY) || 0);
        alreadyTriedRedirect = lastAttempt > 0 && Date.now() - lastAttempt < 2 * 60 * 1000;
      } catch {
        alreadyTriedRedirect = false;
      }
      if (!alreadyTriedRedirect) {
        try {
          window.sessionStorage.setItem(BRIDGE_REDIRECT_ATTEMPT_KEY, String(Date.now()));
        } catch {
          // ignore
        }
        await signInWithRedirect(auth, provider);
        return new Promise<never>(() => {
          // Browser is navigating to Google OAuth redirect
        });
      }
    }

    // Secondary fallback: if Drive OAuth scope caused an internal/consent failure,
    // retry popup once with basic Google sign-in scopes so login still completes cleanly.
    const isScopeConsentError = /invalid-oauth|access_denied|admin_policy_enforced/i.test(combined);
    const isBridgeOrExeInternal =
      (isDesktopAuthBridgePage() || isSetupDesktopExeRuntime()) && /internal-error/i.test(combined);
    if (isScopeConsentError || isBridgeOrExeInternal) {
      try {
        return await signInWithPopup(auth, createProvider(false));
      } catch {
        // Keep original error for transparent Arabic reporting below
      }
    }

    throw err;
  }
}

export async function consumeGoogleRedirectResult() {
  if (typeof window === 'undefined') return null;
  try {
    return await getRedirectResult(auth);
  } catch {
    return null;
  }
}

export async function consumeGoogleRedirectTokens() {
  const result = await consumeGoogleRedirectResult();
  if (!result?.user) return null;
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    setGoogleDriveAccessToken(credential.accessToken, DRIVE_DEFAULT_TTL_SEC, result.user.uid);
  }
  return {
    user: result.user,
    idToken: credential?.idToken || '',
    accessToken: credential?.accessToken || '',
    expiresInSec: DRIVE_DEFAULT_TTL_SEC,
  };
}

export async function signInWithGoogleAndExtractTokens(forceAccountPicker = false) {
  const result = await signInWithGoogle(forceAccountPicker);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    setGoogleDriveAccessToken(credential.accessToken, DRIVE_DEFAULT_TTL_SEC, result.user.uid);
  }
  return {
    user: result.user,
    idToken: credential?.idToken || '',
    accessToken: credential?.accessToken || '',
    expiresInSec: DRIVE_DEFAULT_TTL_SEC,
  };
}

/**
 * Reuses the existing Firebase Auth instance to grant/refresh Google Drive backup permission
 * via popup and stores the OAuth access token with expiry metadata for automatic silent renewal.
 */
export async function connectGoogleDriveWithPopup(): Promise<string> {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.addScope(GOOGLE_DRIVE_BACKUP_SCOPE);
  if (auth.currentUser?.email) {
    provider.setCustomParameters({ login_hint: auth.currentUser.email });
  }
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken || '';
  if (!token) {
    throw new Error('لم يتم استلام صلاحية Google Drive — يرجى المحاولة مرة أخرى.');
  }
  setGoogleDriveAccessToken(token, DRIVE_DEFAULT_TTL_SEC, result.user?.uid);
  return token;
}

export async function signInWithGoogleTokens(
  idToken?: string | null,
  accessToken?: string | null,
  expiresInSec = DRIVE_DEFAULT_TTL_SEC
) {
  // Always persist Drive accessToken immediately so Drive backup works even if Firebase Auth is offline/local-only
  if (accessToken) {
    setGoogleDriveAccessToken(accessToken, expiresInSec, authInstance.currentUser?.uid || null);
  }
  const cleanIdToken = idToken?.trim() || null;
  const cleanAccessToken = accessToken?.trim() || null;
  try {
    const credential = GoogleAuthProvider.credential(cleanIdToken, cleanAccessToken);
    const res = await signInWithCredential(auth, credential);
    if (cleanAccessToken) {
      setGoogleDriveAccessToken(cleanAccessToken, expiresInSec, res.user?.uid);
    }
    return res;
  } catch (err) {
    if (cleanIdToken && cleanAccessToken) {
      const idOnlyCredential = GoogleAuthProvider.credential(cleanIdToken, null);
      const res = await signInWithCredential(auth, idOnlyCredential);
      return res;
    }
    throw err;
  }
}

export async function signOutUser() {
  clearGoogleDriveAccessToken({ wipePersisted: true });
  clearCachedUserSession();
  return signOut(auth);
}

async function testConnection(isRetry = false) {
  if (
    !auth.currentUser ||
    isPausedForQuota ||
    isNetworkManuallyDisabled ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isQuotaExceededError(error)) {
      markFirestoreQuotaPaused();
      return;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      if (
        !auth.currentUser ||
        isPausedForQuota ||
        isNetworkManuallyDisabled ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        return;
      }
      if (!isRetry && typeof window !== 'undefined') {
        window.setTimeout(() => {
          void testConnection(true);
        }, 3000);
        return;
      }
      console.error('Please check your Firebase configuration.');
    }
  }
}

// Run connectivity probe lazily after startup so it never slows down initial login or offline launch
if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 2500);
}
