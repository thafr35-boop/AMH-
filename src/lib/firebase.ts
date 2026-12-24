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

// Strictly in-memory OAuth access token cache for Google Drive backup API calls
// (NEVER persisted in localStorage or sessionStorage).
let cachedGoogleDriveAccessToken: string | null = null;
const driveTokenListeners = new Set<(connected: boolean) => void>();

function notifyDriveTokenListeners(): void {
  const connected = Boolean(cachedGoogleDriveAccessToken);
  driveTokenListeners.forEach((fn) => {
    try {
      fn(connected);
    } catch {
      // ignore listener errors
    }
  });
}

export function getGoogleDriveAccessToken(): string | null {
  return cachedGoogleDriveAccessToken;
}

export function setGoogleDriveAccessToken(token: string | null | undefined): void {
  const clean = typeof token === 'string' && token.trim() ? token.trim() : null;
  if (cachedGoogleDriveAccessToken === clean) return;
  cachedGoogleDriveAccessToken = clean;
  notifyDriveTokenListeners();
}

export function clearGoogleDriveAccessToken(): void {
  if (!cachedGoogleDriveAccessToken) return;
  cachedGoogleDriveAccessToken = null;
  notifyDriveTokenListeners();
}

export function subscribeGoogleDriveConnection(cb: (connected: boolean) => void): () => void {
  driveTokenListeners.add(cb);
  cb(Boolean(cachedGoogleDriveAccessToken));
  return () => {
    driveTokenListeners.delete(cb);
  };
}

if (isBrowserEnv) {
  try {
    authInstance.onAuthStateChanged((user) => {
      if (!user) {
        clearGoogleDriveAccessToken();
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

export async function signInWithGoogle(forceAccountPicker = false) {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.addScope(GOOGLE_DRIVE_BACKUP_SCOPE);
  if (forceAccountPicker) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch {
    await setPersistence(auth, browserLocalPersistence).catch(() => {
      // Persistence already active
    });
  }
  try {
    return await signInWithPopup(auth, provider);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const msg = err instanceof Error ? err.message : String(err || '');
    const combined = `${code} ${msg}`;
    // On regular mobile browsers (NOT inside Android WebView APK, where accounts.google.com
    // blocks WebView navigations with 403 disallowed_useragent), fall back to redirect flow.
    if (
      isMobileBrowserEnv() &&
      !isNativeMobileWebView() &&
      !isLocalhostOrigin() &&
      /popup-blocked|operation-not-supported-in-this-environment|web-storage-unsupported|internal-error/i.test(
        combined
      )
    ) {
      await signInWithRedirect(auth, provider);
      return new Promise<never>(() => {
        // Browser is navigating to Google OAuth redirect
      });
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
    setGoogleDriveAccessToken(credential.accessToken);
  }
  return {
    user: result.user,
    idToken: credential?.idToken || '',
    accessToken: credential?.accessToken || '',
  };
}

export async function signInWithGoogleAndExtractTokens(forceAccountPicker = false) {
  const result = await signInWithGoogle(forceAccountPicker);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    setGoogleDriveAccessToken(credential.accessToken);
  }
  return {
    user: result.user,
    idToken: credential?.idToken || '',
    accessToken: credential?.accessToken || '',
  };
}

/**
 * Reuses the existing Firebase Auth instance to grant/refresh Google Drive backup permission
 * via popup and stores the OAuth access token strictly in memory.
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
  setGoogleDriveAccessToken(token);
  return token;
}

export async function signInWithGoogleTokens(
  idToken?: string | null,
  accessToken?: string | null
) {
  const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
  const res = await signInWithCredential(auth, credential);
  if (accessToken) {
    setGoogleDriveAccessToken(accessToken);
  }
  return res;
}

export async function signOutUser() {
  clearGoogleDriveAccessToken();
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
