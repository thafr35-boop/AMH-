import { auth } from './firebase';
import { canMutateVouchersOnMobile, isPhoneDevice, isPhoneReadOnlyMode } from './appMode';
import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from './appPackager';
import { resolveDesktopAuthBridgeCandidates } from './mobileAuthBridge';
import { getOrCreateDeviceIdentity } from './syncEngine';
import {
  CLOUD_ORIGIN_CHANGED_EVENT,
  getSavedCustomCloudOrigin,
  isPreviewAuthGateOrigin,
} from './customCloudOrigin';

export interface SyncRelayOp {
  collection: string;
  docId: string;
  op: 'upsert' | 'delete';
  data?: Record<string, unknown>;
  updatedAtMs?: number;
}

export interface SyncRelayDeltaEvent {
  seq: number;
  rev?: number;
  collection: string;
  docId: string;
  op: 'upsert' | 'delete';
  data?: Record<string, unknown>;
  isDeleted?: boolean;
  deletedAt?: string;
  updatedAtMs: number;
  sourceDeviceId: string;
  sourcePlatform: string;
  serverTs: number;
}

export interface RelayPeerSummary {
  pcOnlineNow: boolean;
  pcLastSeenMs: number;
  pcDeviceName: string;
  pcPlatform: string;
  pcCaughtUp: boolean;
  mobileOnlineNow: boolean;
  mobileLastSeenMs: number;
  mobileDeviceName: string;
  mobileCaughtUp: boolean;
  latestSeq: number;
  rev?: number;
  balanceChecksum?: string;
  activeSubscribers: number;
  businessDocsCount?: number;
  hasBusinessData?: boolean;
  collectionCounts?: Record<string, number>;
}

export interface SyncRelayPushResult {
  ok: boolean;
  pushedCount: number;
  skippedCount: number;
  conflictSkippedCount: number;
  latestSeq: number;
  rev?: number;
  blockedReason?: string;
  peerSummary?: RelayPeerSummary;
  error?: string;
}

export interface SyncRelayPullResponse {
  ok: boolean;
  mode: 'noop' | 'delta' | 'snapshot';
  latestSeq: number;
  rev?: number;
  serverRev?: number;
  events?: SyncRelayDeltaEvent[];
  collections?: Record<
    string,
    Array<{
      id: string;
      data: Record<string, unknown>;
      op: 'upsert' | 'delete';
      isDeleted?: boolean;
      deletedAt?: string;
      rev?: number;
      updatedAtMs: number;
    }>
  >;
  activeSubscribers?: number;
  peerSummary?: RelayPeerSummary;
}

const TAB_SESSION_NONCE = Math.random().toString(36).slice(2, 8);
const OUTBOX_STORAGE_PREFIX = 'amh_sync_relay_outbox_v1_';
const SEQ_STORAGE_PREFIX = 'amh_sync_relay_seq_v1_';

let cachedRelayBaseUrl: string | null = null;
let resolvingBasePromise: Promise<string> | null = null;
let activeBalanceChecksum = '';

if (typeof window !== 'undefined') {
  window.addEventListener(CLOUD_ORIGIN_CHANGED_EVENT, () => {
    cachedRelayBaseUrl = null;
    resolvingBasePromise = null;
  });
}

export function setActiveBalanceChecksum(checksum: string): void {
  activeBalanceChecksum = String(checksum || '').trim().slice(0, 128);
}

export function getActiveBalanceChecksum(): string {
  return activeBalanceChecksum;
}

function isEmbeddedNativeLocalOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return true; // capacitor:, ionic:, file:
  const host = (window.location.hostname || '').toLowerCase();
  const port = window.location.port || '';
  if (host !== 'localhost' && host !== '127.0.0.1') return false;
  if (port === '45731') return true; // Electron EXE local embedded HTTP server
  const params = new URLSearchParams(window.location.search || '');
  if (params.get('embedded') === '1') return true;
  const win = window as unknown as Record<string, unknown>;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (
    Boolean(win.Capacitor) ||
    Boolean(win.cordova) ||
    /Capacitor|Cordova|Android|wv|Electron|AMHDesktop/i.test(ua)
  ) {
    return true;
  }
  // Capacitor Android WebViewAssetLoader serves local www/ over https://localhost with no port
  if (!port && proto === 'https:') return true;
  return false;
}

function isDesktopExeLocalOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return false;
  const host = (window.location.hostname || '').toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1') return false;
  const port = window.location.port || '';
  if (port === '45731') return true;
  return !isPhoneDevice();
}

export function getTabRelayDeviceId(): string {
  const profile = getOrCreateDeviceIdentity();
  return `${profile.deviceId}:${TAB_SESSION_NONCE}`;
}

export async function resolveRelayStreamOrigin(): Promise<string> {
  if (typeof window === 'undefined') return '';
  if (cachedRelayBaseUrl !== null) return cachedRelayBaseUrl;
  if (resolvingBasePromise) return resolvingBasePromise;

  resolvingBasePromise = (async () => {
    const proto = window.location.protocol;
    const embeddedLocal = isEmbeddedNativeLocalOrigin();

    // Standard Web hosted on Cloud Run / HTTPS domain uses same-origin ''
    if (!embeddedLocal && (proto === 'http:' || proto === 'https:')) {
      cachedRelayBaseUrl = '';
      return '';
    }

    // Windows EXE (localhost:45731) AND Android APK (https://localhost / capacitor:) MUST connect
    // directly to the authoritative HTTPS cloud server so local static servers never intercept /api/sync/*
    const savedCustom = getSavedCustomCloudOrigin();
    if (savedCustom && !isPreviewAuthGateOrigin(savedCustom)) {
      cachedRelayBaseUrl = savedCustom;
      return cachedRelayBaseUrl;
    }
    const customOrigin = (window as unknown as { __AMH_CLOUD_ORIGIN__?: unknown }).__AMH_CLOUD_ORIGIN__;
    if (typeof customOrigin === 'string' && /^https:\/\//i.test(customOrigin.trim())) {
      cachedRelayBaseUrl = customOrigin.trim().replace(/\/+$/, '');
      return cachedRelayBaseUrl;
    }

    try {
      const candidates = await resolveDesktopAuthBridgeCandidates();
      if (candidates.length > 0 && /^https:\/\//i.test(candidates[0])) {
        cachedRelayBaseUrl = candidates[0].replace(/\/+$/, '');
        return cachedRelayBaseUrl;
      }
    } catch {
      // Fallback cleanly
    }

    cachedRelayBaseUrl = AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN.replace(/\/+$/, '');
    return cachedRelayBaseUrl;
  })();

  try {
    return await resolvingBasePromise;
  } finally {
    resolvingBasePromise = null;
  }
}

export function isDevRelayOrigin(origin: string): boolean {
  const clean = String(origin || '').trim().toLowerCase();
  if (!clean) return false;
  return clean.includes('ais-dev-') || clean.includes('localhost') || clean.includes('127.0.0.1');
}

export async function getActiveRelayOriginLabel(): Promise<string> {
  if (typeof window === 'undefined') return '';
  if (!isEmbeddedNativeLocalOrigin() && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
    return window.location.origin;
  }
  return await resolveRelayStreamOrigin();
}

/** Compresses JSON string using browser-native CompressionStream('gzip') when > 8KB */
async function encodeJsonBodyWithOptionalGzip(jsonText: string): Promise<{
  body: BodyInit;
  headers: Record<string, string>;
}> {
  const baseHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (
    jsonText.length < 8192 ||
    typeof CompressionStream === 'undefined' ||
    typeof Blob === 'undefined'
  ) {
    return { body: jsonText, headers: baseHeaders };
  }
  try {
    const stream = new Blob([jsonText]).stream().pipeThrough(new CompressionStream('gzip'));
    const compressedBuf = await new Response(stream).arrayBuffer();
    if (compressedBuf.byteLength > 0 && compressedBuf.byteLength < jsonText.length * 0.85) {
      return {
        body: compressedBuf,
        headers: {
          ...baseHeaders,
          'Content-Encoding': 'gzip',
        },
      };
    }
  } catch {
    // Fallback cleanly to uncompressed JSON
  }
  return { body: jsonText, headers: baseHeaders };
}

async function resolveRelayHttpUrl(endpoint: string): Promise<string> {
  if (typeof window === 'undefined') return endpoint;
  const proto = window.location.protocol;
  if (!isEmbeddedNativeLocalOrigin() && (proto === 'http:' || proto === 'https:')) {
    return endpoint;
  }
  const base = await resolveRelayStreamOrigin();
  return `${base}${endpoint}`;
}

async function parseVerifiedRelayJson<T extends { ok?: boolean }>(res: Response | null): Promise<T | null> {
  if (!res || !res.ok) return null;
  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (ctype.includes('text/html')) return null;
  try {
    const parsed = (await res.json()) as T;
    if (!parsed || typeof parsed !== 'object' || parsed.ok !== true) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Converts Firestore FieldValues / Timestamps / Dates into clean JSON-safe plain values */
export function sanitizeRelayPayloadValue(val: unknown, fallbackNowMs: number): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (val instanceof Date) {
    return {
      seconds: Math.floor(val.getTime() / 1000),
      nanoseconds: (val.getTime() % 1000) * 1_000_000,
    };
  }
  if (Array.isArray(val)) {
    return val
      .map((item) => sanitizeRelayPayloadValue(item, fallbackNowMs))
      .filter((item) => item !== undefined);
  }
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    // Firestore FieldValue sentinel (serverTimestamp)
    if (
      typeof rec._methodName === 'string' ||
      (typeof (rec as { isEqual?: unknown }).isEqual === 'function' &&
        !('seconds' in rec) &&
        typeof rec.toMillis !== 'function')
    ) {
      return {
        seconds: Math.floor(fallbackNowMs / 1000),
        nanoseconds: (fallbackNowMs % 1000) * 1_000_000,
      };
    }
    if (typeof (rec as { toMillis?: unknown }).toMillis === 'function') {
      const ms = (rec as { toMillis: () => number }).toMillis();
      return {
        seconds: Math.floor(ms / 1000),
        nanoseconds: (ms % 1000) * 1_000_000,
      };
    }
    if (typeof rec.seconds === 'number') {
      return {
        seconds: Math.trunc(rec.seconds),
        nanoseconds: typeof rec.nanoseconds === 'number' ? Math.trunc(rec.nanoseconds) : 0,
      };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (v === undefined || typeof v === 'function') continue;
      const cleaned = sanitizeRelayPayloadValue(v, fallbackNowMs);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return undefined;
}

export function sanitizeRelayDoc(
  rawDoc: Record<string, unknown>,
  fallbackNowMs = Date.now()
): Record<string, unknown> {
  return (sanitizeRelayPayloadValue(rawDoc, fallbackNowMs) || {}) as Record<string, unknown>;
}

export function getStoredRelaySeq(uid: string): number {
  if (typeof window === 'undefined' || !uid) return 0;
  try {
    const n = Number(window.localStorage.getItem(`${SEQ_STORAGE_PREFIX}${uid}`) || '0');
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

export function setStoredRelaySeq(uid: string, seq: number): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const clean = Math.max(0, Math.floor(Number(seq) || 0));
    window.localStorage.setItem(`${SEQ_STORAGE_PREFIX}${uid}`, String(clean));
  } catch {
    // ignore storage errors
  }
}

export function clearStoredRelayOutbox(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${OUTBOX_STORAGE_PREFIX}${uid}`);
    window.localStorage.removeItem(`${SEQ_STORAGE_PREFIX}${uid}`);
    window.localStorage.removeItem(`${MOBILE_VOUCHER_OUTBOX_PREFIX}${uid}`);
    window.localStorage.removeItem(`${MOBILE_REMINDER_OUTBOX_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}

function readOutbox(uid: string): Map<string, SyncRelayOp> {
  const map = new Map<string, SyncRelayOp>();
  if (isPhoneReadOnlyMode() || typeof window === 'undefined' || !uid) return map;
  try {
    const raw = window.localStorage.getItem(`${OUTBOX_STORAGE_PREFIX}${uid}`);
    if (!raw) return map;
    const arr = JSON.parse(raw) as SyncRelayOp[];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item && item.collection && item.docId) {
          map.set(`${item.collection}/${item.docId}`, item);
        }
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return map;
}

const CRITICAL_OUTBOX_COLS = new Set([
  'autotext',
  'settings',
  'accounts',
  'parties',
  'invoices',
  'vouchers',
  'repairs',
  'products',
]);

function writeOutbox(uid: string, map: Map<string, SyncRelayOp>): void {
  if (isPhoneReadOnlyMode() || typeof window === 'undefined' || !uid) return;
  const key = `${OUTBOX_STORAGE_PREFIX}${uid}`;
  if (map.size === 0) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
    return;
  }
  const all = Array.from(map.values()).slice(-2500);
  try {
    window.localStorage.setItem(key, JSON.stringify(all));
  } catch {
    // Storage quota hit: drop low-priority logs first, keeping critical accounting & AutoText ops intact
    const pruned = all.filter((op) => op.collection !== 'auditLogs');
    try {
      window.localStorage.setItem(key, JSON.stringify(pruned.slice(-800)));
      return;
    } catch {
      // Still tight: keep strictly critical ops (most recent 350)
      const criticalOnly = pruned.filter((op) => CRITICAL_OUTBOX_COLS.has(op.collection)).slice(-350);
      try {
        window.localStorage.setItem(key, JSON.stringify(criticalOnly));
      } catch {
        // ignore unrecoverable storage full
      }
    }
  }
}

const flushInFlightByUid = new Map<string, Promise<SyncRelayPushResult>>();

async function getFreshIdToken(expectedUid: string): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || user.uid !== expectedUid) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

const RELAY_PULL_TIMEOUT_MS = 10_000;
const RELAY_PUSH_TIMEOUT_MS = 15_000;
const RELAY_SNAPSHOT_TIMEOUT_MS = 25_000;

async function fetchRelayWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (controller) {
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
      }, timeoutMs);
    }
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function flushRelayOutboxDetailed(
  uid: string,
  platform?: string
): Promise<SyncRelayPushResult> {
  if (isPhoneReadOnlyMode()) {
    return { ok: true, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid) };
  }
  if (!uid) {
    return { ok: false, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: 0, error: 'لا يوجد حساب نشط' };
  }
  const active = flushInFlightByUid.get(uid);
  if (active) return active;

  const task = (async (): Promise<SyncRelayPushResult> => {
    const map = readOutbox(uid);
    if (map.size === 0) {
      return { ok: true, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid) };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid), error: 'الجهاز غير متصل بالإنترنت' };
    }

    const originCheck = await resolveRelayStreamOrigin();
    if (isDesktopExeLocalOrigin() && isPreviewAuthGateOrigin(originCheck)) {
      return {
        ok: false,
        pushedCount: 0,
        skippedCount: 0,
        conflictSkippedCount: 0,
        latestSeq: getStoredRelaySeq(uid),
        error: 'خادم المزامنة الإضافي غير منشور بعد (رابط المعاينة محمي)',
      };
    }

    const idToken = await getFreshIdToken(uid);
    if (!idToken) {
      return { ok: false, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid), error: 'الجلسة غير موثّقة سحابياً' };
    }

    const identity = getOrCreateDeviceIdentity();
    const resolvedPlatform = platform || identity.platform || 'web';
    const entries = Array.from(map.entries());
    const CHUNK = 150;
    let totalSent = 0;
    let totalSkipped = 0;
    let totalConflictSkipped = 0;
    let latestSeq = getStoredRelaySeq(uid);
    let peerSummary: RelayPeerSummary | undefined;
    let lastError: string | undefined;

    for (let i = 0; i < entries.length; i += CHUNK) {
      const slice = entries.slice(i, i + CHUNK);
      const opsPayload = slice.map(([, op]) => op);
      try {
        const bodyPayload = JSON.stringify({
          deviceId: getTabRelayDeviceId(),
          platform: resolvedPlatform,
          deviceName: identity.deviceName,
          ...(activeBalanceChecksum ? { balanceChecksum: activeBalanceChecksum } : {}),
          ops: opsPayload,
        });
        const primaryUrl = await resolveRelayHttpUrl('/api/sync/push');
        let res = await fetchRelayWithTimeout(
          primaryUrl,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: bodyPayload,
          },
          RELAY_PUSH_TIMEOUT_MS
        );

        let json = await parseVerifiedRelayJson<{
          ok?: boolean;
          appliedCount?: number;
          skippedCount?: number;
          conflictSkippedCount?: number;
          latestSeq?: number;
          peerSummary?: RelayPeerSummary;
        }>(res);

        if (!json) {
          const streamOrigin = await resolveRelayStreamOrigin();
          const candidates: string[] = [];
          if (
            streamOrigin &&
            !isPreviewAuthGateOrigin(streamOrigin) &&
            primaryUrl !== `${streamOrigin}/api/sync/push`
          ) {
            candidates.push(`${streamOrigin}/api/sync/push`);
          }
          if (isDesktopExeLocalOrigin()) {
            if (primaryUrl !== '/api/sync/push') candidates.push('/api/sync/push');
            candidates.push('/api/relay/push');
          }
          for (const fallbackUrl of candidates) {
            res = await fetchRelayWithTimeout(
              fallbackUrl,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: bodyPayload,
              },
              RELAY_PUSH_TIMEOUT_MS
            );
            json = await parseVerifiedRelayJson(res);
            if (json) break;
          }
        }

        if (!json) {
          lastError = res ? `HTTP ${res.status}` : 'انتهت مهلة الوصول إلى خادم المزامنة';
          break;
        }

        if (typeof json.latestSeq === 'number' && json.latestSeq > latestSeq) {
          latestSeq = json.latestSeq;
        }
        if (json.peerSummary) {
          peerSummary = json.peerSummary;
        }
        totalSkipped += Number(json.skippedCount) || 0;
        totalConflictSkipped += Number(json.conflictSkippedCount) || 0;

        const latestMap = readOutbox(uid);
        for (const [key, sentOp] of slice) {
          const cur = latestMap.get(key);
          if (cur && (cur.updatedAtMs || 0) <= (sentOp.updatedAtMs || 0)) {
            latestMap.delete(key);
          }
        }
        writeOutbox(uid, latestMap);
        totalSent += Number(json.appliedCount ?? slice.length) || 0;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'تعذر إرسال التحديثات للخادم';
        break;
      }
    }

    return {
      ok: !lastError,
      pushedCount: totalSent,
      skippedCount: totalSkipped,
      conflictSkippedCount: totalConflictSkipped,
      latestSeq,
      peerSummary,
      ...(lastError ? { error: lastError } : {}),
    };
  })();

  flushInFlightByUid.set(uid, task);
  try {
    return await task;
  } finally {
    flushInFlightByUid.delete(uid);
  }
}

export async function flushRelayOutbox(uid: string, platform?: string): Promise<number> {
  const res = await flushRelayOutboxDetailed(uid, platform);
  return res.pushedCount;
}

export function enqueueRelayPush(
  uid: string | null | undefined,
  ops: SyncRelayOp[],
  platform?: string
): void {
  if (isPhoneReadOnlyMode()) return;
  if (!uid || !Array.isArray(ops) || ops.length === 0) return;
  const now = Date.now();
  const map = readOutbox(uid);
  for (const op of ops) {
    if (!op.collection || !op.docId) continue;
    const updatedAtMs = op.updatedAtMs && op.updatedAtMs > 0 ? op.updatedAtMs : now;
    map.set(`${op.collection}/${op.docId}`, {
      collection: op.collection,
      docId: op.docId,
      op: op.op,
      updatedAtMs,
      ...(op.op === 'upsert' && op.data ? { data: sanitizeRelayDoc(op.data, updatedAtMs) } : {}),
    });
  }
  writeOutbox(uid, map);
  void flushRelayOutboxDetailed(uid, platform);
}

/**
 * Directly uploads a full workspace snapshot in chunks to `/api/sync/push` without truncating
 * records at the localStorage outbox limit (fixes missing accounts/parties/products on bulk seed).
 */
export async function pushRelaySnapshotChunked(
  uid: string,
  ops: SyncRelayOp[],
  platform?: string
): Promise<SyncRelayPushResult> {
  if (isPhoneReadOnlyMode()) {
    return { ok: true, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid) };
  }
  if (!uid || !Array.isArray(ops) || ops.length === 0) {
    return { ok: true, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid) };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid), error: 'الجهاز غير متصل بالإنترنت' };
  }
  const originCheck = await resolveRelayStreamOrigin();
  if (isDesktopExeLocalOrigin() && isPreviewAuthGateOrigin(originCheck)) {
    return {
      ok: false,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
      error: 'خادم المزامنة الإضافي غير منشور بعد (رابط المعاينة محمي)',
    };
  }
  const idToken = await getFreshIdToken(uid);
  if (!idToken) {
    return { ok: false, pushedCount: 0, skippedCount: 0, conflictSkippedCount: 0, latestSeq: getStoredRelaySeq(uid), error: 'الجلسة غير موثّقة سحابياً' };
  }

  const identity = getOrCreateDeviceIdentity();
  const resolvedPlatform = platform || identity.platform || 'web';
  const now = Date.now();
  const sanitizedOps: SyncRelayOp[] = [];
  for (const op of ops) {
    if (!op.collection || !op.docId) continue;
    const updatedAtMs = op.updatedAtMs && op.updatedAtMs > 0 ? op.updatedAtMs : now;
    sanitizedOps.push({
      collection: op.collection,
      docId: op.docId,
      op: op.op,
      updatedAtMs,
      ...(op.op === 'upsert' && op.data ? { data: sanitizeRelayDoc(op.data, updatedAtMs) } : {}),
    });
  }

  const CHUNK = 180;
  let totalSent = 0;
  let totalSkipped = 0;
  let totalConflictSkipped = 0;
  let latestSeq = getStoredRelaySeq(uid);
  let peerSummary: RelayPeerSummary | undefined;
  let lastError: string | undefined;

  for (let i = 0; i < sanitizedOps.length; i += CHUNK) {
    const opsPayload = sanitizedOps.slice(i, i + CHUNK);
    const bodyPayload = JSON.stringify({
      deviceId: getTabRelayDeviceId(),
      platform: resolvedPlatform,
      deviceName: identity.deviceName,
      ...(activeBalanceChecksum ? { balanceChecksum: activeBalanceChecksum } : {}),
      ops: opsPayload,
    });
    const encoded = await encodeJsonBodyWithOptionalGzip(bodyPayload);
    const hasGzipEncoding = encoded.headers['Content-Encoding'] === 'gzip';
    try {
      const primaryUrl = await resolveRelayHttpUrl('/api/relay/push');
      let res = await fetchRelayWithTimeout(
        primaryUrl,
        {
          method: 'POST',
          headers: {
            ...encoded.headers,
            Authorization: `Bearer ${idToken}`,
          },
          body: encoded.body,
        },
        RELAY_SNAPSHOT_TIMEOUT_MS
      );

      let json = await parseVerifiedRelayJson<{
        ok?: boolean;
        appliedCount?: number;
        skippedCount?: number;
        conflictSkippedCount?: number;
        latestSeq?: number;
        rev?: number;
        peerSummary?: RelayPeerSummary;
      }>(res);

      if (!json && hasGzipEncoding) {
        res = await fetchRelayWithTimeout(
          primaryUrl,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: bodyPayload,
          },
          RELAY_SNAPSHOT_TIMEOUT_MS
        );
        json = await parseVerifiedRelayJson(res);
      }

      if (!json) {
        const streamOrigin = await resolveRelayStreamOrigin();
        const fallbackTargets: Array<{ url: string; useGzip: boolean }> = [];
        if (streamOrigin && !isPreviewAuthGateOrigin(streamOrigin)) {
          if (primaryUrl !== `${streamOrigin}/api/relay/push`) {
            fallbackTargets.push({ url: `${streamOrigin}/api/relay/push`, useGzip: false });
          }
          fallbackTargets.push({ url: `${streamOrigin}/api/sync/push`, useGzip: false });
        }
        if (isDesktopExeLocalOrigin()) {
          if (primaryUrl !== '/api/relay/push') {
            fallbackTargets.push({ url: '/api/relay/push', useGzip: false });
          }
          fallbackTargets.push({ url: '/api/sync/push', useGzip: false });
        }
        for (const target of fallbackTargets) {
          res = await fetchRelayWithTimeout(
            target.url,
            {
              method: 'POST',
              headers: {
                ...(target.useGzip ? encoded.headers : { 'Content-Type': 'application/json' }),
                Authorization: `Bearer ${idToken}`,
              },
              body: target.useGzip ? encoded.body : bodyPayload,
            },
            RELAY_SNAPSHOT_TIMEOUT_MS
          );
          json = await parseVerifiedRelayJson(res);
          if (json) break;
        }
      }

      if (!json) {
        lastError = res ? `HTTP ${res.status}` : 'انتهت مهلة الوصول إلى خادم المزامنة';
        break;
      }
      if (typeof json.latestSeq === 'number' && json.latestSeq > latestSeq) {
        latestSeq = json.latestSeq;
      }
      if (json.peerSummary) {
        peerSummary = json.peerSummary;
      }
      totalSent += Number(json.appliedCount ?? opsPayload.length) || 0;
      totalSkipped += Number(json.skippedCount) || 0;
      totalConflictSkipped += Number(json.conflictSkippedCount) || 0;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'تعذر إرسال لقطة البيانات';
      break;
    }
  }

  return {
    ok: !lastError,
    pushedCount: totalSent,
    skippedCount: totalSkipped,
    conflictSkippedCount: totalConflictSkipped,
    latestSeq,
    peerSummary,
    ...(lastError ? { error: lastError } : {}),
  };
}

/**
 * Atomically replaces Relay's entire workspace state with the PC primary's authoritative snapshot
 * (purging stale/orphan records on Relay that no longer exist on PC). Falls back to chunked upsert
 * only if the remote server is an older build without `/api/relay/replace-snapshot`.
 */
export async function pushRelayAuthoritativeSnapshot(
  uid: string,
  ops: SyncRelayOp[],
  platform?: string
): Promise<SyncRelayPushResult> {
  if (isPhoneReadOnlyMode()) {
    return {
      ok: true,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      blockedReason: 'phone_read_only',
      latestSeq: getStoredRelaySeq(uid),
    };
  }
  if (!uid || !Array.isArray(ops) || ops.length === 0) {
    return {
      ok: true,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
      error: 'الجهاز غير متصل بالإنترنت',
    };
  }
  const idToken = await getFreshIdToken(uid);
  if (!idToken) {
    return {
      ok: false,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
      error: 'الجلسة غير موثّقة سحابياً',
    };
  }

  const identity = getOrCreateDeviceIdentity();
  const resolvedPlatform = platform || identity.platform || 'web';
  const now = Date.now();
  const sanitizedOps: SyncRelayOp[] = [];
  for (const op of ops) {
    if (!op.collection || !op.docId) continue;
    const updatedAtMs = op.updatedAtMs && op.updatedAtMs > 0 ? op.updatedAtMs : now;
    sanitizedOps.push({
      collection: op.collection,
      docId: op.docId,
      op: op.op,
      updatedAtMs,
      ...(op.op === 'upsert' && op.data ? { data: sanitizeRelayDoc(op.data, updatedAtMs) } : {}),
    });
  }
  if (sanitizedOps.length === 0) {
    return {
      ok: true,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
    };
  }

  const streamOrigin = await resolveRelayStreamOrigin();
  if (isDesktopExeLocalOrigin() && isPreviewAuthGateOrigin(streamOrigin)) {
    return {
      ok: false,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
      error: 'خادم المزامنة الإضافي غير منشور بعد (رابط المعاينة محمي)',
    };
  }
  const endpointUrl = await resolveRelayHttpUrl('/api/relay/replace-snapshot');
  const exeLocalProxyAvailable = isDesktopExeLocalOrigin();
  const sendPhase = async (payloadObj: Record<string, unknown>) => {
    const rawJson = JSON.stringify(payloadObj);
    const encoded = await encodeJsonBodyWithOptionalGzip(rawJson);
    const hasGzipEncoding = encoded.headers['Content-Encoding'] === 'gzip';
    const postAttempt = async (url: string, headers: Record<string, string>, body: BodyInit) => {
      const res = await fetchRelayWithTimeout(
        url,
        {
          method: 'POST',
          headers: { ...headers, Authorization: `Bearer ${idToken}` },
          body,
        },
        RELAY_SNAPSHOT_TIMEOUT_MS
      );
      if (res && res.status === 404) {
        return { notFound: true as const, res, json: null };
      }
      const json = await parseVerifiedRelayJson<{
        ok?: boolean;
        appliedCount?: number;
        stagedCount?: number;
        latestSeq?: number;
        rev?: number;
        peerSummary?: RelayPeerSummary;
      }>(res);
      return { notFound: false as const, res, json };
    };

    let best = await postAttempt(endpointUrl, encoded.headers, encoded.body);
    if (best.notFound || best.json) return best;

    if (hasGzipEncoding) {
      const plainRetry = await postAttempt(
        endpointUrl,
        { 'Content-Type': 'application/json' },
        rawJson
      );
      if (plainRetry.notFound || plainRetry.json) return plainRetry;
      if (plainRetry.res) best = plainRetry;
    }

    if (streamOrigin && !endpointUrl.startsWith(streamOrigin)) {
      const streamRetry = await postAttempt(
        `${streamOrigin}/api/relay/replace-snapshot`,
        { 'Content-Type': 'application/json' },
        rawJson
      );
      if (streamRetry.notFound || streamRetry.json) return streamRetry;
      if (streamRetry.res) best = streamRetry;
    }

    if (exeLocalProxyAvailable && endpointUrl !== '/api/relay/replace-snapshot') {
      const localProxyRetry = await postAttempt(
        '/api/relay/replace-snapshot',
        { 'Content-Type': 'application/json' },
        rawJson
      );
      if (localProxyRetry.notFound || localProxyRetry.json) return localProxyRetry;
      if (localProxyRetry.res) best = localProxyRetry;
    }

    return best;
  };

  const baseMeta = {
    deviceId: getTabRelayDeviceId(),
    platform: resolvedPlatform,
    deviceName: identity.deviceName,
    ...(activeBalanceChecksum ? { balanceChecksum: activeBalanceChecksum } : {}),
  };
  const CHUNK = 180;

  if (sanitizedOps.length <= CHUNK) {
    const out = await sendPhase({ ...baseMeta, phase: 'single', ops: sanitizedOps });
    if (out.notFound) {
      return pushRelaySnapshotChunked(uid, ops, platform);
    }
    if (!out.json) {
      return {
        ok: false,
        pushedCount: 0,
        skippedCount: 0,
        conflictSkippedCount: 0,
        latestSeq: getStoredRelaySeq(uid),
        error: out.res ? `HTTP ${out.res.status}` : 'تعذر استبدال لقطة خادم المزامنة',
      };
    }
    return {
      ok: true,
      pushedCount: Number(out.json.appliedCount ?? sanitizedOps.length) || 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: Number(out.json.latestSeq ?? getStoredRelaySeq(uid)) || 0,
      rev: Number(out.json.rev ?? out.json.latestSeq ?? 0) || undefined,
      peerSummary: out.json.peerSummary,
    };
  }

  const sessionId = `rep_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const beginOut = await sendPhase({
    ...baseMeta,
    phase: 'begin',
    sessionId,
    ops: sanitizedOps.slice(0, CHUNK),
  });
  if (beginOut.notFound) {
    return pushRelaySnapshotChunked(uid, ops, platform);
  }
  if (!beginOut.json) {
    return {
      ok: false,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
      error: beginOut.res ? `HTTP ${beginOut.res.status}` : 'تعذر بدء استبدال لقطة الخادم',
    };
  }

  for (let i = CHUNK; i < sanitizedOps.length; i += CHUNK) {
    const chunkOut = await sendPhase({
      ...baseMeta,
      phase: 'chunk',
      sessionId,
      ops: sanitizedOps.slice(i, i + CHUNK),
    });
    if (!chunkOut.json) {
      return {
        ok: false,
        pushedCount: 0,
        skippedCount: 0,
        conflictSkippedCount: 0,
        latestSeq: getStoredRelaySeq(uid),
        error: chunkOut.res ? `HTTP ${chunkOut.res.status}` : 'انقطع رفع لقطة الخادم (لم تُمس البيانات القديمة)',
      };
    }
  }

  const commitOut = await sendPhase({
    ...baseMeta,
    phase: 'commit',
    sessionId,
    ops: [],
  });
  if (!commitOut.json) {
    return {
      ok: false,
      pushedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      latestSeq: getStoredRelaySeq(uid),
      error: commitOut.res ? `HTTP ${commitOut.res.status}` : 'تعذر اعتماد لقطة الخادم الجديدة',
    };
  }

  return {
    ok: true,
    pushedCount: Number(commitOut.json.appliedCount ?? sanitizedOps.length) || 0,
    skippedCount: 0,
    conflictSkippedCount: 0,
    latestSeq: Number(commitOut.json.latestSeq ?? getStoredRelaySeq(uid)) || 0,
    rev: Number(commitOut.json.rev ?? commitOut.json.latestSeq ?? 0) || undefined,
    peerSummary: commitOut.json.peerSummary,
  };
}

export async function pullRelaySince(
  uid: string,
  sinceSeq?: number,
  ackSeq?: number,
  forceSnapshot = false,
  allowDisasterRestore = false
): Promise<SyncRelayPullResponse | null> {
  if (!uid) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const originCheck = await resolveRelayStreamOrigin();
  if (isDesktopExeLocalOrigin() && isPreviewAuthGateOrigin(originCheck)) {
    return null;
  }
  const idToken = await getFreshIdToken(uid);
  if (!idToken) return null;

  const identity = getOrCreateDeviceIdentity();
  const seqToAsk = sinceSeq !== undefined ? sinceSeq : getStoredRelaySeq(uid);
  const ackParam =
    ackSeq !== undefined
      ? `&ackSeq=${encodeURIComponent(String(Math.max(0, Math.floor(ackSeq))))}&ackRev=${encodeURIComponent(
          String(Math.max(0, Math.floor(ackSeq)))
        )}`
      : '';
  const snapParam = forceSnapshot ? '&forceSnapshot=1' : '';
  const restoreParam = allowDisasterRestore ? '&allowDisasterRestore=1' : '';
  const query = `?sinceRev=${encodeURIComponent(String(seqToAsk))}&sinceSeq=${encodeURIComponent(
    String(seqToAsk)
  )}&deviceId=${encodeURIComponent(getTabRelayDeviceId())}&platform=${encodeURIComponent(
    identity.platform
  )}&deviceName=${encodeURIComponent(identity.deviceName)}${ackParam}${snapParam}${restoreParam}`;

  const tryFetch = async (url: string): Promise<SyncRelayPullResponse | null> => {
    const res = await fetchRelayWithTimeout(
      url,
      {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      },
      forceSnapshot ? RELAY_SNAPSHOT_TIMEOUT_MS : RELAY_PULL_TIMEOUT_MS
    );
    return await parseVerifiedRelayJson<SyncRelayPullResponse>(res);
  };

  const triedUrls = new Set<string>();
  const tryUniqueFetch = async (url: string): Promise<SyncRelayPullResponse | null> => {
    if (!url || triedUrls.has(url)) return null;
    triedUrls.add(url);
    return tryFetch(url);
  };

  try {
    const primaryUrl = await resolveRelayHttpUrl(`/api/relay/delta${query}`);
    const data = await tryUniqueFetch(primaryUrl);
    if (data?.ok) return data;
  } catch {
    // Fall back to legacy pull route
  }

  try {
    const fallbackUrl = await resolveRelayHttpUrl(`/api/sync/pull${query}`);
    const data = await tryUniqueFetch(fallbackUrl);
    if (data?.ok) return data;
  } catch {
    // Fall back to direct cloud origin or EXE local proxy
  }

  try {
    const streamOrigin = await resolveRelayStreamOrigin();
    if (streamOrigin && !isPreviewAuthGateOrigin(streamOrigin)) {
      const directData = await tryUniqueFetch(`${streamOrigin}/api/relay/delta${query}`);
      if (directData?.ok) return directData;
    }
  } catch {
    // Non-fatal
  }

  if (isDesktopExeLocalOrigin()) {
    try {
      const proxyDelta = await tryUniqueFetch(`/api/relay/delta${query}`);
      if (proxyDelta?.ok) return proxyDelta;
    } catch {
      // Non-fatal
    }
    try {
      const proxyPull = await tryUniqueFetch(`/api/sync/pull${query}`);
      if (proxyPull?.ok) return proxyPull;
    } catch {
      // Non-fatal
    }
  }

  return null;
}

const pendingAckTimerByUid = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleRelayAck(uid: string, seq: number): void {
  if (!uid || !Number.isFinite(seq) || seq <= 0 || typeof window === 'undefined') return;
  const prev = pendingAckTimerByUid.get(uid);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    pendingAckTimerByUid.delete(uid);
    const stored = Math.max(seq, getStoredRelaySeq(uid));
    void pullRelaySince(uid, stored, stored, false);
  }, 600);
  pendingAckTimerByUid.set(uid, timer);
}

export interface RelayStreamSubscription {
  close: () => void;
}

export function subscribeRelayEvents(
  uid: string,
  handlers: {
    onConnectedChange?: (connected: boolean) => void;
    onDeltaEvent?: (event: SyncRelayDeltaEvent) => void;
    onSyncPing?: (payload: { latestSeq: number; count: number }) => void;
    onPeerStatus?: (summary: RelayPeerSummary) => void;
  }
): RelayStreamSubscription {
  let disposed = false;
  let es: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let retryAttempt = 0;

  const scheduleReconnect = () => {
    if (disposed || typeof window === 'undefined') return;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    const delays = [1500, 3500, 8000, 15000, 30000];
    const waitMs = delays[Math.min(retryAttempt, delays.length - 1)];
    retryAttempt += 1;
    reconnectTimer = window.setTimeout(() => {
      if (!disposed) void connect();
    }, waitMs);
  };

  const connect = async () => {
    if (disposed) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      handlers.onConnectedChange?.(false);
      scheduleReconnect();
      return;
    }
    const idToken = await getFreshIdToken(uid);
    if (!idToken || disposed) {
      handlers.onConnectedChange?.(false);
      scheduleReconnect();
      return;
    }

    const origin = await resolveRelayStreamOrigin();
    if (disposed) return;

    const identity = getOrCreateDeviceIdentity();
    let sseTicket = '';
    try {
      const ticketRes = await fetch(`${origin}/api/sync/events-ticket`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          Accept: 'application/json',
        },
      });
      if (ticketRes.ok) {
        const ticketJson = (await ticketRes.json().catch(() => ({}))) as { ticket?: string };
        if (typeof ticketJson.ticket === 'string' && ticketJson.ticket.trim()) {
          sseTicket = ticketJson.ticket.trim();
        }
      } else if (ticketRes.status === 401 || ticketRes.status === 403) {
        handlers.onConnectedChange?.(false);
        scheduleReconnect();
        return;
      }
    } catch {
      // Fall back only if ticket endpoint is unreachable
    }
    if (disposed) return;

    const authParam = sseTicket
      ? `ticket=${encodeURIComponent(sseTicket)}`
      : `token=${encodeURIComponent(idToken)}`;
    const url = `${origin}/api/sync/events?deviceId=${encodeURIComponent(
      getTabRelayDeviceId()
    )}&platform=${encodeURIComponent(identity.platform)}&deviceName=${encodeURIComponent(
      identity.deviceName
    )}&${authParam}`;

    try {
      if (es) {
        es.close();
        es = null;
      }
      es = new EventSource(url);

      es.addEventListener('hello', (msgEv: MessageEvent) => {
        if (disposed) return;
        retryAttempt = 0;
        handlers.onConnectedChange?.(true);
        try {
          const parsed = JSON.parse(String(msgEv.data || '{}')) as {
            peerSummary?: RelayPeerSummary;
          };
          if (parsed?.peerSummary) {
            handlers.onPeerStatus?.(parsed.peerSummary);
          }
        } catch {
          // ignore
        }
      });

      es.addEventListener('peer_status', (msgEv: MessageEvent) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(msgEv.data || '{}')) as {
            peerSummary?: RelayPeerSummary;
          };
          if (parsed?.peerSummary) {
            handlers.onPeerStatus?.(parsed.peerSummary);
          }
        } catch {
          // ignore
        }
      });

      es.addEventListener('delta', (msgEv: MessageEvent) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(msgEv.data || '{}')) as SyncRelayDeltaEvent;
          if (parsed && parsed.collection && parsed.docId) {
            handlers.onDeltaEvent?.(parsed);
          }
        } catch {
          // ignore malformed SSE event
        }
      });

      es.addEventListener('sync_ping', (msgEv: MessageEvent) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(msgEv.data || '{}')) as {
            latestSeq?: number;
            count?: number;
          };
          handlers.onSyncPing?.({
            latestSeq: Number(parsed.latestSeq) || 0,
            count: Number(parsed.count) || 0,
          });
        } catch {
          // ignore
        }
      });

      es.onerror = () => {
        if (disposed) return;
        handlers.onConnectedChange?.(false);
        if (es) {
          es.close();
          es = null;
        }
        scheduleReconnect();
      };
    } catch {
      handlers.onConnectedChange?.(false);
      scheduleReconnect();
    }
  };

  void connect();

  return {
    close: () => {
      disposed = true;
      if (reconnectTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(reconnectTimer);
      }
      if (es) {
        es.close();
        es = null;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Unified Backup Vault Helpers (Phone <-> Computer, works even if Firestore stops)
// ---------------------------------------------------------------------------

export interface RelayUnifiedBackupManifest {
  id: string;
  ownerId: string;
  backupDate: string;
  backupTime: string;
  triggerType: 'auto_daily' | 'manual' | 'pre_restore';
  platform: 'apk' | 'exe' | 'web';
  deviceName?: string;
  googleEmail?: string;
  appVersion?: string;
  checksumSha256?: string;
  integrityStatus?: 'verified' | 'warning' | 'missing' | 'unknown';
  counts: Record<string, number>;
  sectionKeys: string[];
  totalRecords: number;
  sizeBytes?: number;
  status: 'completed';
  storageSource: 'relay';
  unifiedBackup: true;
  createdAtMs?: number;
}

export interface RelayBackupUploadProgress {
  phase: 'preparing' | 'compressing' | 'uploading' | 'retrying' | 'done' | 'error';
  pct: number;
  detail: string;
}

function formatUploadBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function postJsonWithUploadProgress(params: {
  url: string;
  body: BodyInit;
  headers: Record<string, string>;
  timeoutMs: number;
  onByteProgress?: (loaded: number, total: number, pct: number) => void;
}): Promise<{ ok: boolean; status: number; text: string; contentType: string }> {
  const { url, body, headers, timeoutMs, onByteProgress } = params;
  if (typeof XMLHttpRequest !== 'undefined') {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };
      xhr.open('POST', url, true);
      xhr.timeout = timeoutMs;
      Object.entries(headers).forEach(([k, v]) => {
        try {
          xhr.setRequestHeader(k, v);
        } catch {
          // Ignore forbidden headers
        }
      });
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(99, Math.max(0, Math.round((ev.loaded / ev.total) * 100)));
          onByteProgress?.(ev.loaded, ev.total, pct);
        }
      };
      xhr.onload = () => {
        finish(() =>
          resolve({
            ok: xhr.status >= 200 && xhr.status < 300,
            status: xhr.status,
            text: xhr.responseText || '',
            contentType: xhr.getResponseHeader('content-type') || '',
          })
        );
      };
      xhr.onerror = () => {
        finish(() => reject(new Error('تعذر الاتصال بخادم المزامنة أثناء رفع النسخة')));
      };
      xhr.ontimeout = () => {
        finish(() => reject(new Error('انتهت مهلة الاتصال بخادم المزامنة أثناء رفع النسخة')));
      };
      xhr.onabort = () => {
        finish(() => reject(new Error('تم إلغاء رفع النسخة')));
      };
      try {
        xhr.send(body as XMLHttpRequestBodyInit);
      } catch (err) {
        finish(() => reject(err));
      }
    });
  }

  return (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
          timedOut = true;
          try {
            const reason = new Error('انتهت مهلة الاتصال بخادم المزامنة أثناء رفع النسخة');
            reason.name = 'AbortError';
            controller.abort(reason);
          } catch {
            controller.abort();
          }
        }, timeoutMs)
      : null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        ...(controller ? { signal: controller.signal } : {}),
      });
      const text = await res.text().catch(() => '');
      return {
        ok: res.ok,
        status: res.status,
        text,
        contentType: res.headers.get('content-type') || '',
      };
    } catch (err) {
      if (
        timedOut ||
        (err instanceof Error &&
          (err.name === 'AbortError' || /signal is aborted|aborted without reason/i.test(err.message)))
      ) {
        throw new Error('انتهت مهلة الاتصال بخادم المزامنة أثناء رفع النسخة');
      }
      throw err;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  })();
}

export async function uploadUnifiedBackupToRelayDetailed(
  uid: string,
  payload: unknown,
  meta: {
    backupId?: string;
    backupDate?: string;
    backupTime?: string;
    triggerType?: 'auto_daily' | 'manual' | 'pre_restore';
    platform?: 'apk' | 'exe' | 'web';
    deviceName?: string;
    googleEmail?: string;
    appVersion?: string;
    checksumSha256?: string;
    counts?: Record<string, number>;
    totalRecords?: number;
  },
  onProgress?: (info: RelayBackupUploadProgress) => void
): Promise<{ manifest: RelayUnifiedBackupManifest | null; error?: string; authGate?: boolean }> {
  if (isPhoneReadOnlyMode()) {
    return { manifest: null, error: 'الهاتف في وضع العرض فقط' };
  }
  if (!uid) return { manifest: null, error: 'لم يتم تحديد الحساب' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { manifest: null, error: 'لا يوجد اتصال بالإنترنت' };
  }

  const origin = await resolveRelayStreamOrigin();
  const exeLocal = isDesktopExeLocalOrigin();
  if (exeLocal && isPreviewAuthGateOrigin(origin)) {
    const gateNote =
      'خادم المزامنة الإضافي غير منشور بعد (رابط المعاينة محمي) — يتم الحفظ في خزنة حساب جوجل والجهاز مباشرة.';
    onProgress?.({ phase: 'error', pct: 0, detail: gateNote });
    return { manifest: null, authGate: true, error: gateNote };
  }

  onProgress?.({ phase: 'preparing', pct: 5, detail: 'جارٍ التحقق من جلسة حساب جوجل...' });
  const idToken = await getFreshIdToken(uid);
  if (!idToken) return { manifest: null, error: 'انتهت جلسة تسجيل الدخول بجوجل — أعد الربط' };

  let body = '';
  try {
    body = JSON.stringify({ payload, meta });
  } catch {
    return { manifest: null, error: 'تعذر تجهيز ملف النسخة للرفع' };
  }

  onProgress?.({
    phase: 'compressing',
    pct: 12,
    detail: `جارٍ ضغط النسخة (${formatUploadBytesCompact(body.length)})...`,
  });
  const encoded = await encodeJsonBodyWithOptionalGzip(body);
  const isGzipped = Boolean(encoded.headers['Content-Encoding']);
  const encodedSize =
    encoded.body instanceof ArrayBuffer
      ? encoded.body.byteLength
      : typeof encoded.body === 'string'
      ? encoded.body.length
      : body.length;

  const primaryUrl = await resolveRelayHttpUrl('/api/sync/backup');

  const endpointCandidates: Array<{ url: string; label: string }> = exeLocal
    ? [
        { url: '/api/sync/backup', label: 'وكيل الكمبيوتر المحلي (EXE)' },
        ...(primaryUrl !== '/api/sync/backup' && !/ais-pre-|ais-dev-/i.test(primaryUrl)
          ? [{ url: primaryUrl, label: 'الاتصال المباشر بخادم المزامنة' }]
          : []),
      ]
    : [
        { url: primaryUrl, label: 'الاتصال المباشر بخادم المزامنة' },
        ...(origin && `${origin}/api/sync/backup` !== primaryUrl
          ? [{ url: `${origin}/api/sync/backup`, label: 'الخادم السحابي البديل' }]
          : []),
      ];

  let lastError = '';
  let terminalAuthOrSizeError = false;
  let authGateDetected = false;

  const tryPost = async (
    url: string,
    payloadBody: BodyInit,
    payloadHeaders: Record<string, string>,
    attemptLabel: string,
    compressed: boolean
  ): Promise<RelayUnifiedBackupManifest | null> => {
    const modeNote = compressed ? 'مضغوطة GZip' : 'JSON مباشر';
    onProgress?.({
      phase: attemptLabel === 'الاتصال المباشر بخادم المزامنة' && compressed ? 'uploading' : 'retrying',
      pct: 18,
      detail: `جارٍ الرفع عبر ${attemptLabel} (${modeNote} — ${formatUploadBytesCompact(
        compressed ? encodedSize : body.length
      )})...`,
    });
    const res = await postJsonWithUploadProgress({
      url,
      body: payloadBody,
      headers: {
        ...payloadHeaders,
        Authorization: `Bearer ${idToken}`,
      },
      timeoutMs: 120_000,
      onByteProgress: (loaded, total, rawPct) => {
        const mappedPct = 18 + Math.round((rawPct / 100) * 76);
        onProgress?.({
          phase: 'uploading',
          pct: Math.min(95, mappedPct),
          detail: `جارٍ الرفع عبر ${attemptLabel}: ${formatUploadBytesCompact(loaded)} / ${formatUploadBytesCompact(total)} (${rawPct}%)`,
        });
      },
    });
    if (!res.ok) {
      let parsedErr: { authGate?: boolean; error?: string } | null = null;
      try {
        parsedErr = JSON.parse(res.text) as { authGate?: boolean; error?: string };
      } catch {
        parsedErr = null;
      }
      if (parsedErr?.authGate) {
        authGateDetected = true;
        lastError =
          'خادم المزامنة الإضافي غير منشور بعد (رابط المعاينة محمي) — يتم الحفظ في خزنة حساب جوجل والجهاز مباشرة.';
        terminalAuthOrSizeError = true;
      } else if (res.status === 413) {
        lastError = 'حجم النسخة أكبر من الحد المسموح على الخادم (25MB)';
        terminalAuthOrSizeError = true;
      } else if (res.status === 401 || res.status === 403) {
        lastError = 'انتهت صلاحية جلسة جوجل — يرجى إعادة تسجيل الدخول';
        terminalAuthOrSizeError = true;
      } else {
        lastError = parsedErr?.error || `رفض الخادم رفع النسخة (HTTP ${res.status})`;
      }
      return null;
    }
    const ctype = (res.contentType || '').toLowerCase();
    if (ctype.includes('text/html')) {
      lastError = 'تم استلام صفحة HTML بدلاً من استجابة الخادم — تحقق من رابط النشر العام';
      return null;
    }
    try {
      const parsed = JSON.parse(res.text) as { ok?: boolean; manifest?: RelayUnifiedBackupManifest };
      if (!parsed || parsed.ok !== true || !parsed.manifest) {
        lastError = 'استجابة غير صالحة من خادم المزامنة أثناء حفظ النسخة';
        return null;
      }
      onProgress?.({ phase: 'done', pct: 100, detail: 'تم رفع النسخة إلى خادم المزامنة بنجاح ✓' });
      return parsed.manifest;
    } catch {
      lastError = 'تعذر قراءة رد خادم المزامنة بعد الرفع';
      return null;
    }
  };

  for (const candidate of endpointCandidates) {
    if (terminalAuthOrSizeError) break;
    try {
      const resPrimary = await tryPost(
        candidate.url,
        encoded.body,
        encoded.headers,
        candidate.label,
        isGzipped
      );
      if (resPrimary) return { manifest: resPrimary };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'تعذر الاتصال بخادم المزامنة';
    }
    if (terminalAuthOrSizeError) break;

    if (isGzipped) {
      try {
        const resPlain = await tryPost(
          candidate.url,
          body,
          { 'Content-Type': 'application/json' },
          candidate.label,
          false
        );
        if (resPlain) return { manifest: resPlain };
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
      }
    }
  }

  onProgress?.({
    phase: 'error',
    pct: 0,
    detail: lastError || 'تعذر حفظ النسخة الموحدة على خادم المزامنة',
  });
  return {
    manifest: null,
    error: lastError || 'تعذر حفظ النسخة الموحدة على خادم المزامنة',
    ...(authGateDetected ? { authGate: true } : {}),
  };
}

export async function uploadUnifiedBackupToRelay(
  uid: string,
  payload: unknown,
  meta: {
    backupId?: string;
    backupDate?: string;
    backupTime?: string;
    triggerType?: 'auto_daily' | 'manual' | 'pre_restore';
    platform?: 'apk' | 'exe' | 'web';
    deviceName?: string;
    googleEmail?: string;
    appVersion?: string;
    checksumSha256?: string;
    counts?: Record<string, number>;
    totalRecords?: number;
  }
): Promise<RelayUnifiedBackupManifest | null> {
  const res = await uploadUnifiedBackupToRelayDetailed(uid, payload, meta);
  return res.manifest;
}

export async function listUnifiedBackupsFromRelay(
  uid: string
): Promise<RelayUnifiedBackupManifest[]> {
  if (!uid) return [];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return [];
  const idToken = await getFreshIdToken(uid);
  if (!idToken) return [];

  const tryGet = async (url: string): Promise<RelayUnifiedBackupManifest[] | null> => {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const parsed = await parseVerifiedRelayJson<{ ok?: boolean; backups?: RelayUnifiedBackupManifest[] }>(res);
    return Array.isArray(parsed?.backups) ? parsed.backups : null;
  };

  const primaryUrl = await resolveRelayHttpUrl('/api/sync/backups');
  try {
    const primary = await tryGet(primaryUrl);
    if (primary) return primary;
  } catch {
    // fallback below
  }
  if (isDesktopExeLocalOrigin() && primaryUrl !== '/api/sync/backups') {
    try {
      const localProxy = await tryGet('/api/sync/backups');
      if (localProxy) return localProxy;
    } catch {
      // ignore
    }
  } else {
    try {
      const origin = await resolveRelayStreamOrigin();
      if (origin && `${origin}/api/sync/backups` !== primaryUrl) {
        const direct = await tryGet(`${origin}/api/sync/backups`);
        if (direct) return direct;
      }
    } catch {
      // ignore
    }
  }
  return [];
}

export async function fetchUnifiedBackupFromRelay(
  uid: string,
  backupId: string
): Promise<Record<string, unknown> | null> {
  if (!uid || !backupId) return null;
  const idToken = await getFreshIdToken(uid);
  if (!idToken) return null;
  const endpoint = `/api/sync/backups/${encodeURIComponent(backupId)}`;

  const tryGet = async (url: string): Promise<Record<string, unknown> | null> => {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const parsed = await parseVerifiedRelayJson<{ ok?: boolean; payload?: Record<string, unknown> }>(res);
    return parsed?.payload && typeof parsed.payload === 'object' ? parsed.payload : null;
  };

  const primaryUrl = await resolveRelayHttpUrl(endpoint);
  try {
    const primary = await tryGet(primaryUrl);
    if (primary) return primary;
  } catch {
    // fallback below
  }
  if (isDesktopExeLocalOrigin() && primaryUrl !== endpoint) {
    try {
      const localProxy = await tryGet(endpoint);
      if (localProxy) return localProxy;
    } catch {
      // ignore
    }
  } else {
    try {
      const origin = await resolveRelayStreamOrigin();
      if (origin && `${origin}${endpoint}` !== primaryUrl) {
        return await tryGet(`${origin}${endpoint}`);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function deleteUnifiedBackupFromRelay(
  uid: string,
  backupId: string
): Promise<boolean> {
  if (isPhoneReadOnlyMode()) return false;
  if (!uid || !backupId) return false;
  const idToken = await getFreshIdToken(uid);
  if (!idToken) return false;
  const endpoint = `/api/sync/backups/${encodeURIComponent(backupId)}`;

  const tryDel = async (url: string): Promise<boolean> => {
    const res = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const parsed = await parseVerifiedRelayJson<{ ok?: boolean; deleted?: boolean }>(res);
    return Boolean(parsed?.ok);
  };

  const primaryUrl = await resolveRelayHttpUrl(endpoint);
  try {
    if (await tryDel(primaryUrl)) return true;
  } catch {
    // fallback below
  }
  if (isDesktopExeLocalOrigin() && primaryUrl !== endpoint) {
    try {
      if (await tryDel(endpoint)) return true;
    } catch {
      // ignore
    }
  } else {
    try {
      const origin = await resolveRelayStreamOrigin();
      if (origin && `${origin}${endpoint}` !== primaryUrl) {
        return await tryDel(`${origin}${endpoint}`);
      }
    } catch {
      // ignore
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Guarded Mobile Voucher Upsert + Offline Outbox (v2.46.0)
// Bypasses Firestore daily quota completely by routing to /api/relay/mobile-voucher-upsert
// ---------------------------------------------------------------------------

const MOBILE_VOUCHER_OUTBOX_PREFIX = 'amh_mobile_voucher_outbox_v1_';

export interface MobileVoucherOutboxItem {
  docId: string;
  voucher: Record<string, unknown>;
  updatedAtMs: number;
  platform: string;
}

function readMobileVoucherOutbox(uid: string): Map<string, MobileVoucherOutboxItem> {
  const map = new Map<string, MobileVoucherOutboxItem>();
  if (typeof window === 'undefined' || !uid) return map;
  try {
    const raw = window.localStorage.getItem(`${MOBILE_VOUCHER_OUTBOX_PREFIX}${uid}`);
    if (!raw) return map;
    const arr = JSON.parse(raw) as MobileVoucherOutboxItem[];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item && item.docId && item.voucher) {
          map.set(item.docId, item);
        }
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return map;
}

function writeMobileVoucherOutbox(uid: string, map: Map<string, MobileVoucherOutboxItem>): void {
  if (typeof window === 'undefined' || !uid) return;
  const key = `${MOBILE_VOUCHER_OUTBOX_PREFIX}${uid}`;
  try {
    if (map.size === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(Array.from(map.values()).slice(-200)));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getMobileVoucherOutboxCount(uid: string | null | undefined): number {
  if (isPhoneReadOnlyMode() || !uid) return 0;
  return readMobileVoucherOutbox(uid).size;
}

export interface MobileVoucherUpsertResult {
  ok: boolean;
  queued?: boolean;
  deduplicated?: boolean;
  latestSeq?: number;
  rev?: number;
  peerSummary?: RelayPeerSummary;
  error?: string;
}

export async function pushMobileVoucherToRelay(
  uid: string,
  voucher: Record<string, unknown>,
  options?: { platform?: string; updatedAtMs?: number }
): Promise<MobileVoucherUpsertResult> {
  if (isPhoneReadOnlyMode() || !canMutateVouchersOnMobile()) {
    return {
      ok: false,
      error: 'الهاتف في وضع العرض والمراجعة فقط — لا يتم رفع أي بيانات من الهاتف',
    };
  }
  if (!uid || !voucher || typeof voucher !== 'object') {
    return { ok: false, error: 'بيانات السند غير مكتملة' };
  }
  const docId = String(voucher.id || '').trim();
  if (!docId) {
    return { ok: false, error: 'معرف السند مفقود' };
  }
  const nowMs =
    options?.updatedAtMs && options.updatedAtMs > 0 ? options.updatedAtMs : Date.now();
  const identity = getOrCreateDeviceIdentity();
  const platform = options?.platform || identity.platform || 'apk';
  const sanitizedVoucher = sanitizeRelayDoc(
    { ...voucher, id: docId, ownerId: uid, sourceDevice: 'mobile', isDeleted: false },
    nowMs
  );

  // Always queue first so offline/interrupted submits survive app restarts
  const outbox = readMobileVoucherOutbox(uid);
  outbox.set(docId, { docId, voucher: sanitizedVoucher, updatedAtMs: nowMs, platform });
  writeMobileVoucherOutbox(uid, outbox);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: true, queued: true };
  }

  const idToken = await getFreshIdToken(uid);
  if (!idToken) {
    return { ok: true, queued: true, error: 'بانتظار توثيق جلسة Google للمزامنة' };
  }

  const bodyText = JSON.stringify({
    deviceId: getTabRelayDeviceId(),
    platform,
    deviceName: identity.deviceName,
    collection: 'vouchers',
    op: 'upsert',
    docId,
    updatedAtMs: nowMs,
    voucher: sanitizedVoucher,
  });
  const encoded = await encodeJsonBodyWithOptionalGzip(bodyText);

  const trySend = async (url: string) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...encoded.headers,
        Authorization: `Bearer ${idToken}`,
      },
      body: encoded.body,
    });
    const parsed = (await res.json().catch(() => null)) as {
      ok?: boolean;
      deduplicated?: boolean;
      latestSeq?: number;
      rev?: number;
      message?: string;
      error?: string;
      peerSummary?: RelayPeerSummary;
    } | null;
    return { status: res.status, ok: res.ok && Boolean(parsed?.ok), parsed };
  };

  try {
    let out = await trySend(await resolveRelayHttpUrl('/api/relay/mobile-voucher-upsert'));
    if (!out.ok && out.status >= 500) {
      const origin = await resolveRelayStreamOrigin();
      if (origin) {
        out = await trySend(`${origin}/api/relay/mobile-voucher-upsert`);
      }
    }
    if (out.ok) {
      const curOutbox = readMobileVoucherOutbox(uid);
      const item = curOutbox.get(docId);
      if (item && item.updatedAtMs <= nowMs) {
        curOutbox.delete(docId);
        writeMobileVoucherOutbox(uid, curOutbox);
      }
      return {
        ok: true,
        queued: false,
        deduplicated: Boolean(out.parsed?.deduplicated),
        latestSeq: out.parsed?.latestSeq,
        rev: out.parsed?.rev,
        peerSummary: out.parsed?.peerSummary,
      };
    }
    if (out.status === 400 || out.status === 403 || out.status === 409) {
      const curOutbox = readMobileVoucherOutbox(uid);
      curOutbox.delete(docId);
      writeMobileVoucherOutbox(uid, curOutbox);
      return {
        ok: false,
        error: out.parsed?.message || out.parsed?.error || `رفض الخادم السند (${out.status})`,
      };
    }
    return {
      ok: true,
      queued: true,
      error: out.parsed?.message || `تم الحفظ محلياً وبانتظار المزامنة (HTTP ${out.status})`,
    };
  } catch {
    return { ok: true, queued: true };
  }
}

let mobileVoucherFlushPromise: Promise<number> | null = null;

export async function flushMobileVoucherOutbox(uid: string): Promise<number> {
  if (!uid) return 0;
  if (isPhoneReadOnlyMode()) {
    writeMobileVoucherOutbox(uid, new Map());
    return 0;
  }
  if (mobileVoucherFlushPromise) return mobileVoucherFlushPromise;
  const task = (async () => {
    const outbox = readMobileVoucherOutbox(uid);
    if (outbox.size === 0) return 0;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
    let flushed = 0;
    for (const item of Array.from(outbox.values())) {
      const res = await pushMobileVoucherToRelay(uid, item.voucher, {
        platform: item.platform,
        updatedAtMs: item.updatedAtMs,
      });
      if (res.ok && !res.queued) {
        flushed += 1;
      }
    }
    return flushed;
  })();
  mobileVoucherFlushPromise = task;
  try {
    return await task;
  } finally {
    mobileVoucherFlushPromise = null;
  }
}

export interface MobileReminderPartyPatch {
  id: string;
  debtReminderEnabled?: boolean;
  debtReminderIncludeAmount?: boolean;
  debtReminderFrequency?: string;
  debtReminderChannel?: string;
  debtNotifyStaff?: boolean;
  nextReminderDate?: string;
  lastReminderSentAt?: string;
  debtReminderNote?: string;
  smsReminderEnabled?: boolean;
  smsReminderFrequency?: string;
  smsReminderSimSlot?: string;
  nextSmsReminderDate?: string;
  lastSmsSentAt?: string;
  customReminders?: unknown[];
  updatedAtMs?: number;
}

export interface AutoSendSettingsPushResult {
  ok: boolean;
  updatedSettings?: boolean;
  updatedPartiesCount?: number;
  latestSeq?: number;
  rev?: number;
  error?: string;
}

const MOBILE_REMINDER_OUTBOX_PREFIX = 'amh_mobile_reminder_outbox_v1_';

interface MobileReminderOutboxState {
  autoSchedule?: Record<string, unknown>;
  autoScheduleUpdatedAtMs?: number;
  parties: Record<string, MobileReminderPartyPatch>;
}

function readMobileReminderOutbox(uid: string): MobileReminderOutboxState {
  if (typeof window === 'undefined' || !uid) return { parties: {} };
  try {
    const raw = window.localStorage.getItem(`${MOBILE_REMINDER_OUTBOX_PREFIX}${uid}`);
    if (!raw) return { parties: {} };
    const parsed = JSON.parse(raw) as Partial<MobileReminderOutboxState>;
    return {
      autoSchedule:
        parsed?.autoSchedule && typeof parsed.autoSchedule === 'object'
          ? parsed.autoSchedule
          : undefined,
      autoScheduleUpdatedAtMs: Number(parsed?.autoScheduleUpdatedAtMs) || 0,
      parties:
        parsed?.parties && typeof parsed.parties === 'object' && !Array.isArray(parsed.parties)
          ? parsed.parties
          : {},
    };
  } catch {
    return { parties: {} };
  }
}

function writeMobileReminderOutbox(uid: string, state: MobileReminderOutboxState): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const hasAuto = Boolean(state.autoSchedule);
    const hasParties = Object.keys(state.parties || {}).length > 0;
    if (!hasAuto && !hasParties) {
      window.localStorage.removeItem(`${MOBILE_REMINDER_OUTBOX_PREFIX}${uid}`);
      return;
    }
    window.localStorage.setItem(`${MOBILE_REMINDER_OUTBOX_PREFIX}${uid}`, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function queueMobileReminderSettingsPatch(
  uid: string,
  patch: {
    autoSchedule?: Record<string, unknown>;
    partyUpdate?: MobileReminderPartyPatch;
    updatedAtMs?: number;
  }
): void {
  if (isPhoneReadOnlyMode() || !uid) return;
  const nowMs = patch.updatedAtMs && patch.updatedAtMs > 0 ? patch.updatedAtMs : Date.now();
  const state = readMobileReminderOutbox(uid);
  if (patch.autoSchedule && typeof patch.autoSchedule === 'object') {
    state.autoSchedule = {
      ...(state.autoSchedule || {}),
      ...patch.autoSchedule,
      updatedAtMs: nowMs,
    };
    state.autoScheduleUpdatedAtMs = nowMs;
  }
  if (patch.partyUpdate?.id) {
    const prev = state.parties[patch.partyUpdate.id] || { id: patch.partyUpdate.id };
    state.parties[patch.partyUpdate.id] = {
      ...prev,
      ...patch.partyUpdate,
      id: patch.partyUpdate.id,
      updatedAtMs: nowMs,
    };
  }
  writeMobileReminderOutbox(uid, state);
}

export async function pushAutoSendSettingsToRelay(
  uid: string,
  payload: {
    autoSchedule?: Record<string, unknown>;
    partyUpdates?: MobileReminderPartyPatch[];
    updatedAtMs?: number;
    platform?: string;
  }
): Promise<AutoSendSettingsPushResult> {
  if (isPhoneReadOnlyMode()) {
    return {
      ok: false,
      error: 'الهاتف في وضع العرض والمراجعة فقط — لا يتم رفع أي بيانات من الهاتف',
    };
  }
  if (!uid) {
    return { ok: false, error: 'يرجى تسجيل الدخول أولاً لمزامنة الإعدادات' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'لا يوجد اتصال بالإنترنت حالياً — تم الحفظ محلياً' };
  }
  const idToken = await getFreshIdToken(uid);
  if (!idToken) {
    return { ok: false, error: 'بانتظار توثيق جلسة Google للرفع إلى الكمبيوتر' };
  }
  const identity = getOrCreateDeviceIdentity();
  const nowMs = payload.updatedAtMs && payload.updatedAtMs > 0 ? payload.updatedAtMs : Date.now();
  const bodyText = JSON.stringify({
    deviceId: getTabRelayDeviceId(),
    platform: payload.platform || identity.platform || 'apk',
    deviceName: identity.deviceName,
    updatedAtMs: nowMs,
    autoSchedule: payload.autoSchedule,
    partyUpdates: payload.partyUpdates,
  });
  const encoded = await encodeJsonBodyWithOptionalGzip(bodyText);

  const trySend = async (url: string) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...encoded.headers,
        Authorization: `Bearer ${idToken}`,
      },
      body: encoded.body,
    });
    const parsed = (await res.json().catch(() => null)) as {
      ok?: boolean;
      updatedSettings?: boolean;
      updatedPartiesCount?: number;
      latestSeq?: number;
      rev?: number;
      message?: string;
      error?: string;
    } | null;
    return { status: res.status, ok: res.ok && Boolean(parsed?.ok), parsed };
  };

  try {
    let out = await trySend(await resolveRelayHttpUrl('/api/relay/auto-send-settings'));
    if (!out.ok && out.status >= 500) {
      const origin = await resolveRelayStreamOrigin();
      if (origin) {
        out = await trySend(`${origin}/api/relay/auto-send-settings`);
      }
    }
    if (out.ok) {
      return {
        ok: true,
        updatedSettings: Boolean(out.parsed?.updatedSettings),
        updatedPartiesCount: Number(out.parsed?.updatedPartiesCount) || 0,
        latestSeq: out.parsed?.latestSeq,
        rev: out.parsed?.rev,
      };
    }
    return {
      ok: false,
      error: out.parsed?.message || out.parsed?.error || `تعذّر رفع الإعدادات (HTTP ${out.status})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذّر الاتصال بسيرفر المزامنة',
    };
  }
}

let mobileReminderFlushPromise: Promise<number> | null = null;

export async function flushMobileReminderSettingsOutbox(uid: string): Promise<number> {
  if (!uid) return 0;
  if (isPhoneReadOnlyMode()) {
    writeMobileReminderOutbox(uid, { parties: {} });
    return 0;
  }
  if (mobileReminderFlushPromise) return mobileReminderFlushPromise;
  const task = (async () => {
    const state = readMobileReminderOutbox(uid);
    const partyUpdates = Object.values(state.parties || {});
    if (!state.autoSchedule && partyUpdates.length === 0) return 0;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;

    const pushMs = Math.max(
      Number(state.autoScheduleUpdatedAtMs) || 0,
      ...partyUpdates.map((p) => Number(p.updatedAtMs) || 0),
      Date.now()
    );
    const res = await pushAutoSendSettingsToRelay(uid, {
      autoSchedule: state.autoSchedule,
      partyUpdates: partyUpdates.length > 0 ? partyUpdates : undefined,
      updatedAtMs: pushMs,
    });
    if (res.ok) {
      const latest = readMobileReminderOutbox(uid);
      if (
        state.autoSchedule &&
        (Number(latest.autoScheduleUpdatedAtMs) || 0) <= (Number(state.autoScheduleUpdatedAtMs) || 0)
      ) {
        delete latest.autoSchedule;
        latest.autoScheduleUpdatedAtMs = 0;
      }
      for (const sent of partyUpdates) {
        const cur = latest.parties[sent.id];
        if (cur && (Number(cur.updatedAtMs) || 0) <= (Number(sent.updatedAtMs) || 0)) {
          delete latest.parties[sent.id];
        }
      }
      writeMobileReminderOutbox(uid, latest);
      return (res.updatedSettings ? 1 : 0) + (res.updatedPartiesCount || 0);
    }
    return 0;
  })();
  mobileReminderFlushPromise = task;
  try {
    return await task;
  } finally {
    mobileReminderFlushPromise = null;
  }
}

export async function syncPurchaseOrdersViaRelay<T extends { id: string }>(
  orders: T[],
  deletedIds: string[] = [],
  mode: 'pull' | 'merge' = 'merge'
): Promise<{ ok: boolean; orders?: T[]; deletedIds?: string[]; error?: string }> {
  if (typeof window === 'undefined') return { ok: false, error: 'no_window' };
  const tryFetch = async (url: string, init: RequestInit) => {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    };
    const res = await fetch(url, { ...init, headers });
    const parsed = (await res.json().catch(() => null)) as {
      ok?: boolean;
      orders?: T[];
      deletedIds?: string[];
      error?: string;
    } | null;
    return { status: res.status, ok: res.ok && Boolean(parsed?.ok), parsed };
  };

  const path = '/api/relay/purchase-orders';
  const init: RequestInit =
    mode === 'pull'
      ? { method: 'GET' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orders, deletedIds }),
        };

  try {
    let out = await tryFetch(await resolveRelayHttpUrl(path), init);
    if (!out.ok && out.status >= 500) {
      const origin = await resolveRelayStreamOrigin();
      if (origin) {
        out = await tryFetch(`${origin}${path}`, init);
      }
    }
    if (out.ok && Array.isArray(out.parsed?.orders)) {
      return {
        ok: true,
        orders: out.parsed.orders,
        deletedIds: Array.isArray(out.parsed.deletedIds) ? out.parsed.deletedIds : [],
      };
    }
    return { ok: false, error: out.parsed?.error || `HTTP ${out.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'relay_offline' };
  }
}



