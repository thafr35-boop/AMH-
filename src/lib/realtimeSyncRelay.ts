import { auth } from './firebase';
import { canMutateVouchersOnMobile, isPhoneReadOnlyMode } from './appMode';
import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from './appPackager';
import { resolveDesktopAuthBridgeCandidates } from './mobileAuthBridge';
import { getOrCreateDeviceIdentity } from './syncEngine';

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
  } catch {
    // ignore storage errors
  }
}

function readOutbox(uid: string): Map<string, SyncRelayOp> {
  const map = new Map<string, SyncRelayOp>();
  if (typeof window === 'undefined' || !uid) return map;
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
  if (typeof window === 'undefined' || !uid) return;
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
        let res = await fetch(await resolveRelayHttpUrl('/api/sync/push'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: bodyPayload,
        }).catch(() => null);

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
          if (streamOrigin) {
            res = await fetch(`${streamOrigin}/api/sync/push`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: bodyPayload,
            }).catch(() => null);
            json = await parseVerifiedRelayJson(res);
          }
        }

        if (!json) {
          lastError = res ? `HTTP ${res.status}` : 'تعذر الوصول إلى خادم المزامنة';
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
    try {
      let res = await fetch(await resolveRelayHttpUrl('/api/relay/push'), {
        method: 'POST',
        headers: {
          ...encoded.headers,
          Authorization: `Bearer ${idToken}`,
        },
        body: encoded.body,
      }).catch(() => null);

      let json = await parseVerifiedRelayJson<{
        ok?: boolean;
        appliedCount?: number;
        skippedCount?: number;
        conflictSkippedCount?: number;
        latestSeq?: number;
        rev?: number;
        peerSummary?: RelayPeerSummary;
      }>(res);

      if (!json) {
        const streamOrigin = await resolveRelayStreamOrigin();
        if (streamOrigin) {
          res = await fetch(`${streamOrigin}/api/sync/push`, {
            method: 'POST',
            headers: {
              ...encoded.headers,
              Authorization: `Bearer ${idToken}`,
            },
            body: encoded.body,
          }).catch(() => null);
          json = await parseVerifiedRelayJson(res);
        }
      }

      if (!json) {
        lastError = res ? `HTTP ${res.status}` : 'تعذر الوصول إلى خادم المزامنة';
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

  const endpointUrl = await resolveRelayHttpUrl('/api/relay/replace-snapshot');
  const streamOrigin = await resolveRelayStreamOrigin();
  const sendPhase = async (payloadObj: Record<string, unknown>) => {
    const encoded = await encodeJsonBodyWithOptionalGzip(JSON.stringify(payloadObj));
    let res = await fetch(endpointUrl, {
      method: 'POST',
      headers: { ...encoded.headers, Authorization: `Bearer ${idToken}` },
      body: encoded.body,
    }).catch(() => null);
    if (res && res.status === 404) {
      return { notFound: true as const, res, json: null };
    }
    let json = await parseVerifiedRelayJson<{
      ok?: boolean;
      appliedCount?: number;
      stagedCount?: number;
      latestSeq?: number;
      rev?: number;
      peerSummary?: RelayPeerSummary;
    }>(res);
    if (!json && streamOrigin && !endpointUrl.startsWith(streamOrigin)) {
      res = await fetch(`${streamOrigin}/api/relay/replace-snapshot`, {
        method: 'POST',
        headers: { ...encoded.headers, Authorization: `Bearer ${idToken}` },
        body: encoded.body,
      }).catch(() => null);
      if (res && res.status === 404) {
        return { notFound: true as const, res, json: null };
      }
      json = await parseVerifiedRelayJson(res);
    }
    return { notFound: false as const, res, json };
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
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    return await parseVerifiedRelayJson<SyncRelayPullResponse>(res);
  };

  try {
    const primaryUrl = await resolveRelayHttpUrl(`/api/relay/delta${query}`);
    const data = await tryFetch(primaryUrl);
    if (data?.ok) return data;
  } catch {
    // Fall back to legacy pull route
  }

  try {
    const fallbackUrl = await resolveRelayHttpUrl(`/api/sync/pull${query}`);
    const data = await tryFetch(fallbackUrl);
    if (data?.ok) return data;
  } catch {
    // Fall back to direct cloud origin
  }

  try {
    const streamOrigin = await resolveRelayStreamOrigin();
    if (streamOrigin) {
      const directData = await tryFetch(`${streamOrigin}/api/relay/delta${query}`);
      if (directData?.ok) return directData;
    }
  } catch {
    // Non-fatal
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
  }
): Promise<{ manifest: RelayUnifiedBackupManifest | null; error?: string }> {
  if (isPhoneReadOnlyMode()) {
    return { manifest: null, error: 'الهاتف في وضع العرض فقط' };
  }
  if (!uid) return { manifest: null, error: 'لم يتم تحديد الحساب' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { manifest: null, error: 'لا يوجد اتصال بالإنترنت' };
  }
  const idToken = await getFreshIdToken(uid);
  if (!idToken) return { manifest: null, error: 'انتهت جلسة تسجيل الدخول بجوجل — أعد الربط' };

  let body = '';
  try {
    body = JSON.stringify({ payload, meta });
  } catch {
    return { manifest: null, error: 'تعذر تجهيز ملف النسخة للرفع' };
  }
  const encoded = await encodeJsonBodyWithOptionalGzip(body);

  let lastError = '';
  const tryPost = async (url: string): Promise<RelayUnifiedBackupManifest | null> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...encoded.headers,
        Authorization: `Bearer ${idToken}`,
      },
      body: encoded.body,
    });
    if (!res.ok) {
      if (res.status === 413) {
        lastError = 'حجم النسخة أكبر من الحد المسموح على الخادم (25MB)';
      } else if (res.status === 401 || res.status === 403) {
        lastError = 'انتهت صلاحية جلسة جوجل — يرجى إعادة تسجيل الدخول';
      } else {
        lastError = `رفض الخادم رفع النسخة (HTTP ${res.status})`;
      }
      return null;
    }
    const parsed = await parseVerifiedRelayJson<{ ok?: boolean; manifest?: RelayUnifiedBackupManifest }>(res);
    if (!parsed?.manifest) {
      lastError = 'استجابة غير صالحة من خادم المزامنة أثناء حفظ النسخة';
      return null;
    }
    return parsed.manifest;
  };

  try {
    const primary = await tryPost(await resolveRelayHttpUrl('/api/sync/backup'));
    if (primary) return { manifest: primary };
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'تعذر الاتصال بخادم المزامنة';
  }
  try {
    const origin = await resolveRelayStreamOrigin();
    if (origin) {
      const fallback = await tryPost(`${origin}/api/sync/backup`);
      if (fallback) return { manifest: fallback };
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : lastError;
  }
  return { manifest: null, error: lastError || 'تعذر حفظ النسخة الموحدة على خادم المزامنة' };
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

  try {
    const primary = await tryGet(await resolveRelayHttpUrl('/api/sync/backups'));
    if (primary) return primary;
  } catch {
    // fallback below
  }
  try {
    const origin = await resolveRelayStreamOrigin();
    if (origin) {
      const direct = await tryGet(`${origin}/api/sync/backups`);
      if (direct) return direct;
    }
  } catch {
    // ignore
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

  try {
    const primary = await tryGet(await resolveRelayHttpUrl(endpoint));
    if (primary) return primary;
  } catch {
    // fallback below
  }
  try {
    const origin = await resolveRelayStreamOrigin();
    if (origin) return await tryGet(`${origin}${endpoint}`);
  } catch {
    // ignore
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

  try {
    if (await tryDel(await resolveRelayHttpUrl(endpoint))) return true;
  } catch {
    // fallback below
  }
  try {
    const origin = await resolveRelayStreamOrigin();
    if (origin) return await tryDel(`${origin}${endpoint}`);
  } catch {
    // ignore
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
  if (!uid) return 0;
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
  if (!uid || !voucher || typeof voucher !== 'object') {
    return { ok: false, error: 'بيانات السند غير مكتملة' };
  }
  if (!canMutateVouchersOnMobile() && isPhoneReadOnlyMode()) {
    return { ok: false, error: 'غير مسموح بهذه العملية على هذا الجهاز' };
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


