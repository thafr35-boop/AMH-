import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import { normalizeWhatsAppPhone } from './whatsapp';
import { requestSendConfirmation } from './preSendConfirmBus';

export type BackgroundWaConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'pairing'
  | 'connected';

export interface BackgroundWaStatus {
  status: BackgroundWaConnectionState;
  connected: boolean;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  sentTotal: number;
  hasSavedSession: boolean;
  cloudBacked?: boolean;
  reconnecting?: boolean;
  standby?: boolean;
  phoneUnlinkedWarning?: boolean;
}

const DEFAULT_STATUS: BackgroundWaStatus = {
  status: 'disconnected',
  connected: false,
  qrDataUrl: null,
  pairingCode: null,
  connectedPhone: null,
  connectedName: null,
  lastError: null,
  sentTotal: 0,
  hasSavedSession: false,
  cloudBacked: false,
  reconnecting: false,
  phoneUnlinkedWarning: false,
};

const STRICT_BG_ONLY_STORAGE_KEY = 'amh_strict_bg_wa_only_v1';
const LAST_WA_HINT_STORAGE_KEY = 'amh_bg_wa_last_hint_v1';
const FALLBACK_REMOTE_ORIGIN =
  'https://ais-pre-c7rzelhpabxm7rzgk4m4bd-25640570767.europe-west2.run.app';
const KEEPALIVE_INTERVAL_MS = 35_000;
const RESUME_THROTTLE_MS = 6_000;
export const OPEN_BG_WA_LINKER_EVENT = 'amh-open-bg-wa-linker';

function loadInitialStatusHint(): BackgroundWaStatus {
  if (typeof window === 'undefined') return { ...DEFAULT_STATUS };
  try {
    const raw = window.localStorage.getItem(LAST_WA_HINT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATUS };
    const parsed = JSON.parse(raw) as Partial<BackgroundWaStatus>;
    if (parsed && parsed.hasSavedSession) {
      return {
        ...DEFAULT_STATUS,
        status: parsed.connected ? 'connecting' : 'disconnected',
        connected: false,
        connectedPhone: typeof parsed.connectedPhone === 'string' ? parsed.connectedPhone : null,
        connectedName: typeof parsed.connectedName === 'string' ? parsed.connectedName : null,
        hasSavedSession: true,
        cloudBacked: Boolean(parsed.cloudBacked),
        reconnecting: Boolean(parsed.connected || parsed.hasSavedSession),
      };
    }
  } catch {
    // ignore corrupted cache
  }
  return { ...DEFAULT_STATUS };
}

function saveStatusHint(st: BackgroundWaStatus, allowClear = false): void {
  if (typeof window === 'undefined') return;
  try {
    if (st.hasSavedSession || st.connected) {
      window.localStorage.setItem(
        LAST_WA_HINT_STORAGE_KEY,
        JSON.stringify({
          connected: st.connected,
          connectedPhone: st.connectedPhone,
          connectedName: st.connectedName,
          hasSavedSession: st.hasSavedSession || st.connected,
          cloudBacked: Boolean(st.cloudBacked),
        })
      );
    } else if (allowClear) {
      window.localStorage.removeItem(LAST_WA_HINT_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

let latestStatus: BackgroundWaStatus = loadInitialStatusHint();
const listeners = new Set<(status: BackgroundWaStatus) => void>();
const strictListeners = new Set<(enabled: boolean) => void>();
let authListenerInitialized = false;
let keepaliveTimer: number | null = null;
let lifecycleListenersBound = false;
let lastRefreshAt = 0;

function isEmbeddedLocalDesktopServer(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  const port = window.location.port || '';
  if ((host === 'localhost' || host === '127.0.0.1') && port === '45731') {
    return true;
  }
  const params = new URLSearchParams(window.location.search || '');
  return params.get('embedded') === '1' && (host === 'localhost' || host === '127.0.0.1');
}

function getRemoteCloudOrigin(): string {
  if (typeof window !== 'undefined') {
    const customOrigin = (window as unknown as { __AMH_CLOUD_ORIGIN__?: unknown }).__AMH_CLOUD_ORIGIN__;
    if (typeof customOrigin === 'string' && /^https?:\/\//i.test(customOrigin.trim())) {
      return customOrigin.trim().replace(/\/+$/, '');
    }
  }
  return FALLBACK_REMOTE_ORIGIN;
}

/**
 * Resolves the WhatsApp API URL so that:
 * - PC Desktop EXE (embedded localhost:45731), Android APK (capacitor:/file:), and mobile web
 *   ALL connect to the live Cloud Run backend and share the EXACT SAME permanent WhatsApp session!
 * - Standard web browser sessions on Cloud Run use same-origin relative `/api/whatsapp/*`.
 */
function resolveWaApiUrl(endpoint: string): string {
  if (typeof window === 'undefined') return endpoint;
  const proto = window.location.protocol;
  if (isEmbeddedLocalDesktopServer()) {
    return endpoint;
  }
  if (proto === 'http:' || proto === 'https:') {
    return endpoint;
  }
  return `${getRemoteCloudOrigin()}${endpoint}`;
}

export function isBackgroundWaReadyOrSaved(st?: BackgroundWaStatus | null): boolean {
  const s = st ?? latestStatus;
  return Boolean(s && (s.connected || s.hasSavedSession));
}

export function getStrictBackgroundWaOnly(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(STRICT_BG_ONLY_STORAGE_KEY);
    if (raw === null) return true; // Default ON: never open WhatsApp app unexpectedly!
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function setStrictBackgroundWaOnly(enabled: boolean): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STRICT_BG_ONLY_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }
  strictListeners.forEach((fn) => {
    try {
      fn(enabled);
    } catch {
      // ignore
    }
  });
}

export function subscribeStrictBackgroundWaOnly(
  listener: (enabled: boolean) => void
): () => void {
  strictListeners.add(listener);
  listener(getStrictBackgroundWaOnly());
  return () => {
    strictListeners.delete(listener);
  };
}

export function requestExpandBackgroundWaPanel(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_BG_WA_LINKER_EVENT));
}

function updateStatus(next: BackgroundWaStatus, allowClearHint = false): BackgroundWaStatus {
  latestStatus = next;
  saveStatusHint(next, allowClearHint);
  listeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // ignore listener errors
    }
  });
  return next;
}

function triggerThrottledRefresh(force = false): void {
  if (!auth.currentUser) return;
  const now = Date.now();
  if (!force && now - lastRefreshAt < RESUME_THROTTLE_MS) return;
  lastRefreshAt = now;
  void fetchBackgroundWaStatus();
}

function startKeepaliveLoop(): void {
  if (typeof window === 'undefined') return;

  if (!lifecycleListenersBound) {
    lifecycleListenersBound = true;
    window.addEventListener('online', () => triggerThrottledRefresh(true));
    window.addEventListener('focus', () => triggerThrottledRefresh(false));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerThrottledRefresh(false);
      }
    });
  }

  if (keepaliveTimer !== null) return;
  keepaliveTimer = window.setInterval(() => {
    if (!auth.currentUser) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    lastRefreshAt = Date.now();
    void fetchBackgroundWaStatus();
  }, KEEPALIVE_INTERVAL_MS);
}

function stopKeepaliveLoop(): void {
  if (typeof window === 'undefined') return;
  if (keepaliveTimer !== null) {
    window.clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function ensureAuthWatcher(): void {
  if (authListenerInitialized || typeof window === 'undefined') return;
  authListenerInitialized = true;
  try {
    onAuthStateChanged(auth, (user) => {
      if (user) {
        startKeepaliveLoop();
        void fetchBackgroundWaStatus();
      } else {
        stopKeepaliveLoop();
        updateStatus({ ...DEFAULT_STATUS }, false);
      }
    });
  } catch {
    // ignore auth listener errors
  }
}

// Start auth watcher & keepalive automatically on app startup across PC (Web/EXE) and Phone
if (typeof window !== 'undefined') {
  ensureAuthWatcher();
}

export function getCachedBackgroundWaStatus(): BackgroundWaStatus {
  ensureAuthWatcher();
  return latestStatus;
}

export function subscribeBackgroundWaStatus(
  listener: (status: BackgroundWaStatus) => void
): () => void {
  ensureAuthWatcher();
  listeners.add(listener);
  listener(latestStatus);
  return () => {
    listeners.delete(listener);
  };
}

async function waitForAuthReady(): Promise<void> {
  try {
    if (typeof auth.authStateReady === 'function') {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
    }
  } catch {
    // ignore
  }
}

let lastForcedTokenRefreshAt = 0;
const TOKEN_PROACTIVE_REFRESH_MS = 40 * 60 * 1000;

async function buildAuthHeaders(forceRefresh = false): Promise<Record<string, string> | null> {
  if (!auth.currentUser) {
    await waitForAuthReady();
  }
  const user = auth.currentUser;
  if (!user) return null;

  try {
    const now = Date.now();
    const shouldForce =
      forceRefresh ||
      (lastForcedTokenRefreshAt > 0 && now - lastForcedTokenRefreshAt >= TOKEN_PROACTIVE_REFRESH_MS);
    const token = await user.getIdToken(shouldForce);
    if (shouldForce || lastForcedTokenRefreshAt === 0) {
      lastForcedTokenRefreshAt = now;
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (typeof user.refreshToken === 'string' && user.refreshToken.trim()) {
      headers['X-AMH-Refresh-Token'] = user.refreshToken.trim();
    }
    return headers;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function authedFetch(
  endpoint: string,
  init: Omit<RequestInit, 'headers'>,
  timeoutMs = 20_000
): Promise<Response | null> {
  const headers = await buildAuthHeaders(false);
  if (!headers) return null;
  const url = resolveWaApiUrl(endpoint);
  let res = await fetchWithTimeout(url, { ...init, headers }, timeoutMs);
  if (res.status === 401) {
    const refreshed = await buildAuthHeaders(true);
    if (refreshed) {
      res = await fetchWithTimeout(url, { ...init, headers: refreshed }, timeoutMs);
    }
  }
  return res;
}

export async function fetchBackgroundWaStatus(): Promise<BackgroundWaStatus> {
  ensureAuthWatcher();
  try {
    const res = await authedFetch(
      '/api/whatsapp/status',
      {
        method: 'GET',
        cache: 'no-store',
      },
      15_000
    );
    if (!res || !res.ok) return latestStatus;
    const data = (await res.json()) as BackgroundWaStatus;
    const confirmedUnlinked =
      !data.connected && !data.hasSavedSession && data.status === 'disconnected';
    return updateStatus(data, confirmedUnlinked);
  } catch {
    // Never flip an active/saved session to disconnected on a transient network blip
    return latestStatus;
  }
}

export async function connectBackgroundWa(options?: {
  pairingPhone?: string;
  reset?: boolean;
  forceQr?: boolean;
}): Promise<BackgroundWaStatus> {
  ensureAuthWatcher();
  if (options?.reset || (!latestStatus.hasSavedSession && (options?.pairingPhone || options?.forceQr))) {
    updateStatus(
      {
        ...latestStatus,
        status: options?.pairingPhone ? 'pairing' : 'connecting',
        connected: false,
        hasSavedSession: options?.reset ? false : latestStatus.hasSavedSession,
        lastError: null,
      },
      Boolean(options?.reset)
    );
  }
  try {
    const res = await authedFetch(
      '/api/whatsapp/connect',
      {
        method: 'POST',
        body: JSON.stringify(options || {}),
      },
      25_000
    );
    if (!res) {
      return updateStatus({
        ...latestStatus,
        lastError: 'يرجى تسجيل الدخول بحساب Google أولاً لتفعيل إرسال واتساب التلقائي بالخلفية.',
      });
    }
    const data = (await res.json()) as BackgroundWaStatus & { error?: string };
    if (!res.ok) {
      return updateStatus({
        ...latestStatus,
        lastError: data.error || 'تعذر بدء ربط واتساب بالخلفية.',
      });
    }
    return updateStatus(data, Boolean(options?.reset));
  } catch {
    return updateStatus({
      ...latestStatus,
      lastError: 'تعذر الاتصال بخادم الإرسال التلقائي — تأكد من اتصال الإنترنت.',
    });
  }
}

export async function disconnectBackgroundWa(): Promise<BackgroundWaStatus> {
  ensureAuthWatcher();
  try {
    const res = await authedFetch(
      '/api/whatsapp/disconnect',
      {
        method: 'POST',
      },
      18_000
    );
    if (!res || !res.ok) return latestStatus;
    const data = (await res.json()) as BackgroundWaStatus;
    return updateStatus(data, true);
  } catch {
    return latestStatus;
  }
}

export async function sendBackgroundWaMessage(
  rawPhone: string,
  message: string,
  countryCode = '967',
  options?: {
    autoDedupe?: { kind: 'debt_reminder'; dateKey: string; recipientKey?: string };
    skipConfirm?: boolean;
    recipientLabel?: string;
    title?: string;
    isAutomatic?: boolean;
  }
): Promise<{
  ok: boolean;
  phone: string;
  messageId?: string;
  alreadySentToday?: boolean;
  cancelledByUser?: boolean;
  error?: string;
}> {
  const normalized = normalizeWhatsAppPhone(rawPhone, countryCode);
  if (!normalized || normalized.length < 9) {
    return {
      ok: false,
      phone: rawPhone || 'بدون رقم',
      error: 'رقم الهاتف غير صالح أو غير مسجل للعميل.',
    };
  }

  if (!options?.skipConfirm) {
    const approved = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'واتساب بالخلفية',
      title: options?.title || 'هل تريد إرسال رسالة واتساب الآن؟',
      recipientLabel: options?.recipientLabel || `+${normalized}`,
      recipientPhone: `+${normalized}`,
      previewText: message,
      isAutomatic: options?.isAutomatic,
    });
    if (!approved) {
      return {
        ok: false,
        phone: `+${normalized}`,
        cancelledByUser: true,
        error: 'تم إلغاء الإرسال بواسطة المستخدم.',
      };
    }
  }

  const doAttempt = async (): Promise<{
    ok: boolean;
    phone: string;
    messageId?: string;
    alreadySentToday?: boolean;
    error?: string;
    transientRecovering?: boolean;
  }> => {
    const res = await authedFetch(
      '/api/whatsapp/send',
      {
        method: 'POST',
        body: JSON.stringify({
          phone: normalized,
          message,
          ...(options?.autoDedupe ? { autoDedupe: options.autoDedupe } : {}),
        }),
      },
      45_000
    );
    if (!res) {
      return {
        ok: false,
        phone: `+${normalized}`,
        error: 'يرجى تسجيل الدخول بحساب Google أولاً للإرسال التلقائي بالخلفية.',
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      phone?: string;
      messageId?: string;
      alreadySentToday?: boolean;
      error?: string;
    };
    if (res.ok && data.ok) {
      updateStatus({
        ...latestStatus,
        connected: true,
        status: 'connected',
        hasSavedSession: true,
        reconnecting: false,
        lastError: null,
        sentTotal: (latestStatus.sentTotal || 0) + 1,
      });
      return {
        ok: true,
        phone: data.phone || `+${normalized}`,
        messageId: data.messageId,
      };
    }
    if (res.status === 409 || data.alreadySentToday) {
      return {
        ok: false,
        phone: data.phone || `+${normalized}`,
        alreadySentToday: true,
        error:
          data.error ||
          'تم إرسال رسالة تذكير اليوم لهذا العميل مسبقاً (الحد: رسالة واحدة يومياً).',
      };
    }
    const isRecovering = Boolean(data.error && data.error.includes('استعادة'));
    if (isRecovering) {
      updateStatus({
        ...latestStatus,
        connected: false,
        status: 'connecting',
        hasSavedSession: true,
        reconnecting: true,
      });
    } else if (data.error && data.error.includes('غير مرتبط')) {
      updateStatus(
        {
          ...latestStatus,
          connected: false,
          status: 'disconnected',
          hasSavedSession: false,
          reconnecting: false,
        },
        false
      );
    }
    return {
      ok: false,
      phone: data.phone || `+${normalized}`,
      error: data.error || 'تعذر الإرسال التلقائي بالخلفية.',
      transientRecovering: isRecovering,
    };
  };

  try {
    const first = await doAttempt();
    if (first.ok || first.alreadySentToday || !first.transientRecovering) {
      return {
        ok: first.ok,
        phone: first.phone,
        messageId: first.messageId,
        alreadySentToday: first.alreadySentToday,
        error: first.error,
      };
    }
    // Seamless single automatic retry while saved session wakes up
    await new Promise((r) => window.setTimeout(r, 2500));
    const second = await doAttempt();
    return {
      ok: second.ok,
      phone: second.phone,
      messageId: second.messageId,
      alreadySentToday: second.alreadySentToday,
      error: second.error,
    };
  } catch {
    return {
      ok: false,
      phone: `+${normalized}`,
      error: 'تعذر الاتصال بخادم الإرسال الصامت بالخلفية.',
    };
  }
}

export async function sendBackgroundWaBatch(
  items: Array<{
    id?: string;
    partyId?: string;
    name?: string;
    phone: string;
    message: string;
  }>,
  countryCode = '967',
  delaySec = 3,
  options?: {
    skipConfirm?: boolean;
    title?: string;
    isAutomatic?: boolean;
  }
): Promise<{
  ok: boolean;
  sentCount: number;
  failedCount: number;
  cancelledByUser?: boolean;
  results: Array<{
    id?: string;
    partyId?: string;
    name?: string;
    phone: string;
    ok: boolean;
    messageId?: string;
    error?: string;
  }>;
  error?: string;
}> {
  const normalizedItems = items.map((it) => ({
    ...it,
    phone: normalizeWhatsAppPhone(it.phone, countryCode) || it.phone,
  }));

  if (!options?.skipConfirm && normalizedItems.length > 0) {
    const first = normalizedItems[0];
    const approved = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'إرسال جماعي عبر واتساب',
      title: options?.title || `هل تريد إرسال (${normalizedItems.length}) رسالة واتساب؟`,
      recipientLabel:
        normalizedItems.length === 1
          ? first.name || first.phone
          : `${normalizedItems.length} مستلم`,
      recipientPhone: normalizedItems.length === 1 ? first.phone : undefined,
      recipientCount: normalizedItems.length,
      recipientsPreview: normalizedItems
        .slice(0, 5)
        .map((it) => `${it.name || 'عميل'} (${it.phone})`),
      previewText: first.message,
      isAutomatic: options?.isAutomatic,
    });
    if (!approved) {
      return {
        ok: false,
        sentCount: 0,
        failedCount: 0,
        cancelledByUser: true,
        results: [],
        error: 'تم إلغاء الإرسال الجماعي بواسطة المستخدم.',
      };
    }
  }

  try {
    const res = await authedFetch(
      '/api/whatsapp/send-batch',
      {
        method: 'POST',
        body: JSON.stringify({ items: normalizedItems, delaySec }),
      },
      180_000
    );
    if (!res) {
      return {
        ok: false,
        sentCount: 0,
        failedCount: items.length,
        results: [],
        error: 'يرجى تسجيل الدخول بحساب Google أولاً.',
      };
    }
    const data = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        sentCount: 0,
        failedCount: items.length,
        results: [],
        error: data?.error || 'تعذر تنفيذ الإرسال الجماعي بالخلفية.',
      };
    }
    if (data.sentCount > 0) {
      updateStatus({
        ...latestStatus,
        connected: true,
        status: 'connected',
        hasSavedSession: true,
        reconnecting: false,
        lastError: null,
        sentTotal: (latestStatus.sentTotal || 0) + Number(data.sentCount || 0),
      });
    }
    return data;
  } catch {
    return {
      ok: false,
      sentCount: 0,
      failedCount: items.length,
      results: [],
      error: 'تعذر الاتصال بخادم الإرسال التلقائي بالخلفية.',
    };
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function sendBackgroundWaDocument(
  rawPhone: string,
  pdfBlob: Blob,
  fileName: string,
  caption = '',
  countryCode = '967',
  options?: {
    skipConfirm?: boolean;
    recipientLabel?: string;
    title?: string;
    isAutomatic?: boolean;
  }
): Promise<{
  ok: boolean;
  phone: string;
  fileName: string;
  messageId?: string;
  cancelledByUser?: boolean;
  error?: string;
}> {
  const normalized = normalizeWhatsAppPhone(rawPhone, countryCode);
  if (!normalized || normalized.length < 9) {
    return {
      ok: false,
      phone: rawPhone || 'بدون رقم',
      fileName,
      error: 'رقم الهاتف غير صالح للإرسال عبر واتساب.',
    };
  }

  if (!pdfBlob || pdfBlob.size < 16) {
    return {
      ok: false,
      phone: `+${normalized}`,
      fileName,
      error: 'تعذر تجهيز ملف PDF (الملف فارغ أو تالف).',
    };
  }

  if (!options?.skipConfirm) {
    const approved = await requestSendConfirmation({
      channel: 'whatsapp_pdf',
      channelLabel: 'واتساب (ملف PDF)',
      title: options?.title || 'هل تريد إرسال ملف PDF عبر واتساب؟',
      recipientLabel: options?.recipientLabel || `+${normalized}`,
      recipientPhone: `+${normalized}`,
      attachmentLabel: fileName,
      previewText: caption || `إرسال الملف: ${fileName}`,
      isAutomatic: options?.isAutomatic,
    });
    if (!approved) {
      return {
        ok: false,
        phone: `+${normalized}`,
        fileName,
        cancelledByUser: true,
        error: 'تم إلغاء إرسال ملف PDF بواسطة المستخدم.',
      };
    }
  }

  try {
    const pdfBase64 = await blobToBase64(pdfBlob);

    const doAttempt = async (): Promise<{
      ok: boolean;
      phone: string;
      fileName: string;
      messageId?: string;
      error?: string;
      transientRecovering?: boolean;
    }> => {
      const res = await authedFetch(
        '/api/whatsapp/send-document',
        {
          method: 'POST',
          body: JSON.stringify({
            phone: normalized,
            fileName,
            pdfBase64,
            caption,
          }),
        },
        90_000
      );
      if (!res) {
        return {
          ok: false,
          phone: `+${normalized}`,
          fileName,
          error: 'يرجى تسجيل الدخول بحساب Google أولاً لإرسال ملف PDF تلقائياً بالخلفية.',
        };
      }
      const data = (await res.json()) as {
        ok?: boolean;
        phone?: string;
        fileName?: string;
        messageId?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        updateStatus({
          ...latestStatus,
          connected: true,
          status: 'connected',
          hasSavedSession: true,
          reconnecting: false,
          lastError: null,
          sentTotal: (latestStatus.sentTotal || 0) + 1,
        });
        return {
          ok: true,
          phone: data.phone || `+${normalized}`,
          fileName: data.fileName || fileName,
          messageId: data.messageId,
        };
      }
      const errStr = String(data.error || '');
      const isRecovering = Boolean(
        errStr &&
          (errStr.includes('استعادة') ||
            errStr.includes('غير متاح') ||
            errStr.includes('غير جاهز') ||
            /connection closed|timed out|socket|stream errored/i.test(errStr))
      );
      if (isRecovering) {
        updateStatus({
          ...latestStatus,
          connected: false,
          status: 'connecting',
          hasSavedSession: true,
          reconnecting: true,
        });
      }
      return {
        ok: false,
        phone: data.phone || `+${normalized}`,
        fileName,
        error: errStr || 'تعذر إرسال ملف PDF عبر واتساب بالخلفية.',
        transientRecovering: isRecovering,
      };
    };

    const first = await doAttempt();
    if (first.ok || !first.transientRecovering) {
      return {
        ok: first.ok,
        phone: first.phone,
        fileName: first.fileName,
        messageId: first.messageId,
        error: first.error,
      };
    }
    await new Promise((r) => window.setTimeout(r, 2500));
    const second = await doAttempt();
    return {
      ok: second.ok,
      phone: second.phone,
      fileName: second.fileName,
      messageId: second.messageId,
      error: second.error,
    };
  } catch {
    return {
      ok: false,
      phone: `+${normalized}`,
      fileName,
      error: 'تعذر الاتصال بخادم إرسال ملفات PDF بالخلفية.',
    };
  }
}

export async function sendBackgroundWaImage(
  rawPhone: string,
  imageSource: Blob | string,
  caption = '',
  countryCode = '967',
  options?: {
    skipConfirm?: boolean;
    recipientLabel?: string;
    title?: string;
    attachmentLabel?: string;
    isAutomatic?: boolean;
  }
): Promise<{ ok: boolean; phone: string; messageId?: string; cancelledByUser?: boolean; error?: string }> {
  const normalized = normalizeWhatsAppPhone(rawPhone, countryCode);
  if (!normalized || normalized.length < 9) {
    return {
      ok: false,
      phone: rawPhone || 'بدون رقم',
      error: 'رقم الهاتف غير صالح للإرسال عبر واتساب.',
    };
  }

  if (!options?.skipConfirm) {
    const approved = await requestSendConfirmation({
      channel: 'whatsapp_image',
      channelLabel: 'واتساب (صورة + نص)',
      title: options?.title || 'هل تريد إرسال الصورة والرسالة عبر واتساب؟',
      recipientLabel: options?.recipientLabel || `+${normalized}`,
      recipientPhone: `+${normalized}`,
      attachmentLabel: options?.attachmentLabel || 'صورة المستند / الفاتورة',
      previewText: caption || 'إرسال صورة الفاتورة',
      isAutomatic: options?.isAutomatic,
    });
    if (!approved) {
      return {
        ok: false,
        phone: `+${normalized}`,
        cancelledByUser: true,
        error: 'تم إلغاء إرسال الصورة بواسطة المستخدم.',
      };
    }
  }

  try {
    let imageBase64 = '';
    if (typeof imageSource === 'string') {
      imageBase64 = imageSource.trim();
    } else {
      if (!imageSource || imageSource.size < 16) {
        return {
          ok: false,
          phone: `+${normalized}`,
          error: 'تعذر تجهيز صورة الفاتورة (الصورة فارغة أو تالفة).',
        };
      }
      imageBase64 = await blobToBase64(imageSource);
    }

    if (!imageBase64 || imageBase64.length < 24) {
      return {
        ok: false,
        phone: `+${normalized}`,
        error: 'تعذر تجهيز بيانات صورة الفاتورة للإرسال.',
      };
    }

    const doAttempt = async (): Promise<{
      ok: boolean;
      phone: string;
      messageId?: string;
      error?: string;
      transientRecovering?: boolean;
    }> => {
      const res = await authedFetch(
        '/api/whatsapp/send-image',
        {
          method: 'POST',
          body: JSON.stringify({
            phone: normalized,
            imageBase64,
            caption,
          }),
        },
        90_000
      );
      if (!res) {
        return {
          ok: false,
          phone: `+${normalized}`,
          error: 'يرجى تسجيل الدخول بحساب Google أولاً لإرسال صور الفواتير تلقائياً بالخلفية.',
        };
      }
      const data = (await res.json()) as {
        ok?: boolean;
        phone?: string;
        messageId?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        updateStatus({
          ...latestStatus,
          connected: true,
          status: 'connected',
          hasSavedSession: true,
          reconnecting: false,
          lastError: null,
          sentTotal: (latestStatus.sentTotal || 0) + 1,
        });
        return {
          ok: true,
          phone: data.phone || `+${normalized}`,
          messageId: data.messageId,
        };
      }
      const errStr = String(data.error || '');
      const isRecovering = Boolean(
        errStr &&
          (errStr.includes('استعادة') ||
            errStr.includes('غير متاح') ||
            errStr.includes('غير جاهز') ||
            /connection closed|timed out|socket|stream errored/i.test(errStr))
      );
      if (isRecovering) {
        updateStatus({
          ...latestStatus,
          connected: false,
          status: 'connecting',
          hasSavedSession: true,
          reconnecting: true,
        });
      }
      return {
        ok: false,
        phone: data.phone || `+${normalized}`,
        error: errStr || 'تعذر إرسال صورة الفاتورة عبر واتساب بالخلفية.',
        transientRecovering: isRecovering,
      };
    };

    const first = await doAttempt();
    if (first.ok || !first.transientRecovering) {
      return {
        ok: first.ok,
        phone: first.phone,
        messageId: first.messageId,
        error: first.error,
      };
    }
    await new Promise((r) => window.setTimeout(r, 2500));
    const second = await doAttempt();
    return {
      ok: second.ok,
      phone: second.phone,
      messageId: second.messageId,
      error: second.error,
    };
  } catch {
    return {
      ok: false,
      phone: `+${normalized}`,
      error: 'تعذر الاتصال بخادم إرسال صور الفواتير بالخلفية.',
    };
  }
}

export interface SmartGroupBotLogEntry {
  id: string;
  at: string;
  senderName: string;
  question: string;
  replyPreview: string;
  kind: 'reply' | 'briefing' | 'system';
}

export type SmartGroupBotTriggerMode = 'wake_word' | 'keywords' | 'all';

export interface SmartGroupBotStatus {
  enabled: boolean;
  inviteUrl: string;
  inviteCode: string;
  groupJid: string;
  groupName: string;
  autoDailyBriefing: boolean;
  briefingTime: string;
  replyToAllMessages: boolean;
  triggerMode: SmartGroupBotTriggerMode;
  wakeWords: string[];
  lastBriefingDate: string;
  lastSnapshotAt: string | null;
  connected: boolean;
  standby?: boolean;
  peerConflictCount?: number;
  lastInboundAt?: string | null;
  lastInboundPreview?: string | null;
  logs: SmartGroupBotLogEntry[];
}

export async function fetchGroupBotStatus(): Promise<SmartGroupBotStatus | null> {
  try {
    const res = await authedFetch(
      '/api/whatsapp/group-bot/status',
      { method: 'GET', cache: 'no-store' },
      12_000
    );
    if (!res || !res.ok) return null;
    return (await res.json()) as SmartGroupBotStatus;
  } catch {
    return null;
  }
}

export async function linkGroupBot(payload: {
  inviteUrl?: string;
  groupJid?: string;
  groupName?: string;
  enabled?: boolean;
  autoDailyBriefing?: boolean;
  briefingTime?: string;
  replyToAllMessages?: boolean;
  triggerMode?: SmartGroupBotTriggerMode;
  wakeWords?: string[];
  sendWelcomeToGroup?: boolean;
  reclaimSession?: boolean;
}): Promise<{ ok: boolean; status?: SmartGroupBotStatus; error?: string }> {
  try {
    const res = await authedFetch(
      '/api/whatsapp/group-bot/link',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      25_000
    );
    if (!res) {
      return { ok: false, error: 'يرجى تسجيل الدخول بحساب Google أولاً.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      status?: SmartGroupBotStatus;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      status: data.status,
      error: data.error,
    };
  } catch {
    return { ok: false, error: 'تعذر الاتصال بخادم بوت مجموعة واتساب.' };
  }
}

export async function syncGroupBotSnapshot(
  snapshot: Record<string, unknown>,
  config?: {
    enabled?: boolean;
    inviteUrl?: string;
    autoDailyBriefing?: boolean;
    briefingTime?: string;
    replyToAllMessages?: boolean;
    triggerMode?: SmartGroupBotTriggerMode;
    wakeWords?: string[];
    lastBriefingDate?: string;
  }
): Promise<{ ok: boolean; status?: SmartGroupBotStatus }> {
  try {
    const res = await authedFetch(
      '/api/whatsapp/group-bot/sync',
      {
        method: 'POST',
        body: JSON.stringify({ snapshot, config }),
      },
      15_000
    );
    if (!res || !res.ok) return { ok: false };
    const data = (await res.json()) as { ok?: boolean; status?: SmartGroupBotStatus };
    return { ok: Boolean(data.ok), status: data.status };
  } catch {
    return { ok: false };
  }
}

export async function sendGroupBotBriefing(
  message: string,
  kind: 'briefing' | 'system' = 'briefing',
  options?: {
    skipConfirm?: boolean;
    title?: string;
    isAutomatic?: boolean;
  }
): Promise<{
  ok: boolean;
  groupJid?: string;
  groupName?: string;
  messageId?: string;
  cancelledByUser?: boolean;
  error?: string;
}> {
  if (!options?.skipConfirm) {
    const approved = await requestSendConfirmation({
      channel: 'whatsapp_group',
      channelLabel: 'مجموعة واتساب',
      title:
        options?.title ||
        (kind === 'briefing'
          ? 'هل تريد إرسال التقرير التنفيذي اليومي إلى مجموعة واتساب؟'
          : 'هل تريد إرسال إشعار إلى مجموعة واتساب؟'),
      recipientLabel: 'مجموعة الإدارة المربوطة في واتساب',
      previewText: message,
      isAutomatic: options?.isAutomatic ?? kind === 'briefing',
    });
    if (!approved) {
      return {
        ok: false,
        cancelledByUser: true,
        error: 'تم إلغاء الإرسال إلى مجموعة واتساب بواسطة المستخدم.',
      };
    }
  }

  try {
    const res = await authedFetch(
      '/api/whatsapp/group-bot/send-briefing',
      {
        method: 'POST',
        body: JSON.stringify({ message, kind }),
      },
      30_000
    );
    if (!res) {
      return { ok: false, error: 'يرجى تسجيل الدخول بحساب Google أولاً.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      groupJid?: string;
      groupName?: string;
      messageId?: string;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      groupJid: data.groupJid,
      groupName: data.groupName,
      messageId: data.messageId,
      error: data.error,
    };
  } catch {
    return { ok: false, error: 'تعذر إرسال التقرير الذكي إلى مجموعة واتساب.' };
  }
}

export async function fetchWhatsAppGroups(): Promise<{
  ok: boolean;
  groups: Array<{ jid: string; name: string; participantsCount: number }>;
  error?: string;
}> {
  try {
    const res = await authedFetch(
      '/api/whatsapp/group-bot/groups',
      { method: 'GET', cache: 'no-store' },
      18_000
    );
    if (!res) {
      return { ok: false, groups: [], error: 'يرجى تسجيل الدخول بحساب Google أولاً.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      groups?: Array<{ jid: string; name: string; participantsCount: number }>;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      groups: Array.isArray(data.groups) ? data.groups : [],
      error: data.error,
    };
  } catch {
    return { ok: false, groups: [], error: 'تعذر جلب قائمة المجموعات.' };
  }
}

export async function testGroupBotReply(
  question: string,
  snapshot?: Record<string, unknown>,
  sendToGroup = false
): Promise<{
  ok: boolean;
  reply: string;
  sentToGroup?: boolean;
  status?: SmartGroupBotStatus;
  error?: string;
}> {
  try {
    const res = await authedFetch(
      '/api/whatsapp/group-bot/test',
      {
        method: 'POST',
        body: JSON.stringify({ question, snapshot, sendToGroup }),
      },
      35_000
    );
    if (!res) {
      return { ok: false, reply: '', error: 'يرجى تسجيل الدخول بحساب Google أولاً.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      reply?: string;
      sentToGroup?: boolean;
      status?: SmartGroupBotStatus;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      reply: data.reply || '',
      sentToGroup: Boolean(data.sentToGroup),
      status: data.status,
      error: data.error,
    };
  } catch {
    return { ok: false, reply: '', error: 'تعذر اختبار رد المحاسب الذكي.' };
  }
}

export async function sendBackgroundWaGroupDocument(params: {
  groupJid?: string;
  jsonContent: string;
  fileName: string;
  caption?: string;
  skipConfirm?: boolean;
  isAutomatic?: boolean;
}): Promise<{
  ok: boolean;
  groupJid?: string;
  groupName?: string;
  fileName?: string;
  messageId?: string;
  cancelledByUser?: boolean;
  error?: string;
}> {
  if (!params.skipConfirm) {
    const approved = await requestSendConfirmation({
      channel: 'whatsapp_group',
      channelLabel: 'نسخة احتياطية لمجموعة واتساب',
      title: 'هل تريد إرسال ملف النسخة الاحتياطية إلى مجموعة واتساب؟',
      recipientLabel: params.groupJid ? `المجموعة (${params.groupJid})` : 'مجموعة النسخ الاحتياطي المربوطة',
      attachmentLabel: params.fileName,
      previewText: params.caption || `إرسال ملف النسخة الاحتياطية: ${params.fileName}`,
      isAutomatic: params.isAutomatic ?? true,
      dedupeKey: `group_doc_${params.fileName}`,
    });
    if (!approved) {
      return {
        ok: false,
        fileName: params.fileName,
        cancelledByUser: true,
        error: 'تم إلغاء إرسال النسخة الاحتياطية إلى المجموعة بواسطة المستخدم.',
      };
    }
  }

  try {
    const utf8Bytes = new TextEncoder().encode(params.jsonContent);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
      const sub = utf8Bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...sub);
    }
    const documentBase64 = btoa(binary);

    const res = await authedFetch(
      '/api/whatsapp/send-group-document',
      {
        method: 'POST',
        body: JSON.stringify({
          ...(params.groupJid ? { groupJid: params.groupJid } : {}),
          documentBase64,
          fileName: params.fileName,
          mimeType: 'application/json',
          caption: params.caption || '',
        }),
      },
      40_000
    );
    if (!res) {
      return { ok: false, error: 'يرجى تسجيل الدخول بحساب Google أولاً.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      groupJid?: string;
      groupName?: string;
      fileName?: string;
      messageId?: string;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      groupJid: data.groupJid,
      groupName: data.groupName,
      fileName: data.fileName,
      messageId: data.messageId,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'تعذر إرسال ملف النسخة الاحتياطية إلى مجموعة واتساب.',
    };
  }
}



