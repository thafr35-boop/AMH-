import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import type { Request, Response } from 'express';
import { fileURLToPath } from 'url';

const gzipAsync = promisify(zlib.gzip);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RELAY_STORAGE_ROOT = path.resolve(__dirname, '..', '.amh-sync-relay');
const PERSIST_DEBOUNCE_MS = 3_000;
const MAX_DELTA_EVENTS = 5000;
const MAX_OPS_PER_PUSH = 1000;
const PEER_ONLINE_HTTP_WINDOW_MS = 45_000;
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60_000;

const BUSINESS_RELAY_COLS = [
  'accounts',
  'parties',
  'products',
  'imeis',
  'invoices',
  'repairs',
  'installments',
  'vouchers',
  'quotations',
];

export const RELAY_ALLOWED_COLLECTIONS = new Set([
  'accounts',
  'parties',
  'products',
  'imeis',
  'invoices',
  'repairs',
  'installments',
  'vouchers',
  'auditLogs',
  'shiftCloses',
  'quotations',
  'trashItems',
  'purchaseOrders',
  'settings',
  'autotext',
]);

const PC_AUTHORITATIVE_COLS = new Set([
  'settings',
  'accounts',
  'parties',
  'products',
  'imeis',
  'invoices',
  'repairs',
  'installments',
  'vouchers',
  'quotations',
]);

export interface SyncRelayIncomingOp {
  collection: string;
  docId: string;
  op: 'upsert' | 'delete';
  data?: Record<string, unknown>;
  updatedAtMs?: number;
}

export interface SyncRelayDeltaEvent {
  seq: number;
  rev: number;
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

export interface RelayPeerState {
  deviceId: string;
  baseDeviceId: string;
  platform: string;
  role: 'pc_primary' | 'mobile_secondary';
  deviceName: string;
  lastSeenMs: number;
  lastSeqAcked: number;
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
  rev: number;
  balanceChecksum?: string;
  activeSubscribers: number;
  businessDocsCount: number;
  hasBusinessData: boolean;
  collectionCounts: Record<string, number>;
}

interface StoredRelayRecord {
  id: string;
  op: 'upsert' | 'delete';
  data?: Record<string, unknown>;
  isDeleted?: boolean;
  deletedAt?: string;
  updatedAtMs: number;
  seq: number;
  rev: number;
  sourceDeviceId: string;
  sourcePlatform: string;
}

interface UserRelayState {
  uid: string;
  latestSeq: number;
  rev: number;
  balanceChecksum?: string;
  collections: Record<string, Record<string, StoredRelayRecord>>;
  events: SyncRelayDeltaEvent[];
  peers: Record<string, RelayPeerState>;
  updatedAt: number;
}

interface SseSubscriber {
  id: string;
  uid: string;
  deviceId: string;
  baseDeviceId: string;
  platform: string;
  role: 'pc_primary' | 'mobile_secondary';
  deviceName: string;
  res: Response;
  heartbeatTimer: ReturnType<typeof setInterval>;
}

const memoryStates = new Map<string, UserRelayState>();
const sseSubscribersByUid = new Map<string, Set<SseSubscriber>>();
const persistTimersByUid = new Map<string, ReturnType<typeof setTimeout>>();
const persistInFlightByUid = new Set<string>();
const persistPendingRerunByUid = new Set<string>();

function sanitizeUid(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, 128);
}

function getRelayLegacyFilePath(uid: string): string {
  const safeUid = sanitizeUid(uid);
  return path.join(RELAY_STORAGE_ROOT, safeUid, 'relay-state.json');
}

function getRelayFilePath(uid: string): string {
  const safeUid = sanitizeUid(uid);
  return path.join(RELAY_STORAGE_ROOT, safeUid, 'relay-state.json.gz');
}

export function resolvePeerRole(
  platform: string,
  hint?: { deviceRole?: string; userAgent?: string; deviceName?: string }
): 'pc_primary' | 'mobile_secondary' {
  const cleanPlatform = String(platform || '').trim().toLowerCase();
  if (cleanPlatform === 'apk' || cleanPlatform === 'mobile_web' || cleanPlatform === 'pwa_mobile') {
    return 'mobile_secondary';
  }
  if (cleanPlatform === 'exe') {
    return 'pc_primary';
  }
  const cleanRole = String(hint?.deviceRole || '').trim().toLowerCase();
  if (cleanRole === 'mobile_secondary' || cleanRole === 'mobile') return 'mobile_secondary';
  if (cleanRole === 'pc_primary' || cleanRole === 'pc' || cleanRole === 'desktop') return 'pc_primary';
  const ua = String(hint?.userAgent || '');
  if (ua && /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return 'mobile_secondary';
  }
  const dName = String(hint?.deviceName || '');
  if (dName && /هاتف|جوال|موبايل|Android|iPhone|iPad/i.test(dName)) {
    return 'mobile_secondary';
  }
  return 'pc_primary';
}

function getBaseDeviceId(deviceId: string): string {
  const clean = String(deviceId || '').trim().slice(0, 128);
  const idx = clean.indexOf(':');
  return (idx > 0 ? clean.slice(0, idx) : clean) || 'unknown';
}

function ensureState(uid: string): UserRelayState {
  const existing = memoryStates.get(uid);
  if (existing) {
    if (!existing.peers) existing.peers = {};
    if (typeof existing.rev !== 'number') existing.rev = existing.latestSeq || 0;
    return existing;
  }

  const gzPath = getRelayFilePath(uid);
  const legacyPath = getRelayLegacyFilePath(uid);
  let loaded: UserRelayState | null = null;
  let migratedFromLegacy = false;

  try {
    if (fs.existsSync(gzPath)) {
      const gzBuf = fs.readFileSync(gzPath);
      const raw = zlib.gunzipSync(gzBuf).toString('utf8');
      const parsed = JSON.parse(raw) as Partial<UserRelayState>;
      if (parsed && typeof parsed === 'object' && parsed.collections) {
        const seq = Number(parsed.latestSeq ?? parsed.rev) || 0;
        const rev = Math.max(seq, Number(parsed.rev) || 0);
        loaded = {
          uid,
          latestSeq: rev,
          rev,
          ...(typeof (parsed as { balanceChecksum?: unknown }).balanceChecksum === 'string'
            ? { balanceChecksum: String((parsed as { balanceChecksum?: string }).balanceChecksum).slice(0, 128) }
            : {}),
          collections: parsed.collections || {},
          events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_DELTA_EVENTS) : [],
          peers: parsed.peers && typeof parsed.peers === 'object' ? parsed.peers : {},
          updatedAt: Number(parsed.updatedAt) || Date.now(),
        };
      }
    } else if (fs.existsSync(legacyPath)) {
      const raw = fs.readFileSync(legacyPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<UserRelayState>;
      if (parsed && typeof parsed === 'object' && parsed.collections) {
        const seq = Number(parsed.latestSeq ?? parsed.rev) || 0;
        const rev = Math.max(seq, Number(parsed.rev) || 0);
        loaded = {
          uid,
          latestSeq: rev,
          rev,
          ...(typeof (parsed as { balanceChecksum?: unknown }).balanceChecksum === 'string'
            ? { balanceChecksum: String((parsed as { balanceChecksum?: string }).balanceChecksum).slice(0, 128) }
            : {}),
          collections: parsed.collections || {},
          events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_DELTA_EVENTS) : [],
          peers: parsed.peers && typeof parsed.peers === 'object' ? parsed.peers : {},
          updatedAt: Number(parsed.updatedAt) || Date.now(),
        };
        migratedFromLegacy = true;
      }
    }
  } catch (err) {
    console.warn(`[SyncRelay] Failed to read state for ${uid}:`, err);
    loaded = null;
  }

  const state: UserRelayState = loaded || {
    uid,
    latestSeq: 0,
    rev: 0,
    collections: {},
    events: [],
    peers: {},
    updatedAt: Date.now(),
  };
  memoryStates.set(uid, state);
  if (migratedFromLegacy) {
    // Seamlessly migrate uncompressed relay-state.json -> relay-state.json.gz in background
    schedulePersist(uid);
  }
  return state;
}

function touchPeerPresence(
  state: UserRelayState,
  info: {
    deviceId: string;
    platform?: string;
    deviceName?: string;
    lastSeqAcked?: number;
    deviceRole?: string;
    userAgent?: string;
  }
): RelayPeerState | null {
  const cleanDeviceId = String(info.deviceId || '').trim().slice(0, 128);
  if (!cleanDeviceId || cleanDeviceId === 'unknown') return null;

  const baseDeviceId = getBaseDeviceId(cleanDeviceId);
  const prev = state.peers[baseDeviceId];
  const platform =
    String(info.platform || prev?.platform || 'web')
      .trim()
      .toLowerCase()
      .slice(0, 32) || 'web';
  const role = resolvePeerRole(platform, {
    deviceRole: info.deviceRole || prev?.role,
    userAgent: info.userAgent,
    deviceName: info.deviceName || prev?.deviceName,
  });
  const deviceName =
    String(info.deviceName || prev?.deviceName || '')
      .trim()
      .slice(0, 80) || (role === 'mobile_secondary' ? 'هاتف محمول' : 'الكمبيوتر');
  const now = Date.now();
  const prevAck = Number(prev?.lastSeqAcked) || 0;
  const incomingAck =
    typeof info.lastSeqAcked === 'number' && Number.isFinite(info.lastSeqAcked)
      ? Math.max(0, Math.floor(info.lastSeqAcked))
      : 0;

  const next: RelayPeerState = {
    deviceId: cleanDeviceId,
    baseDeviceId,
    platform,
    role,
    deviceName,
    lastSeenMs: now,
    lastSeqAcked: Math.max(prevAck, incomingAck),
  };
  state.peers[baseDeviceId] = next;
  return next;
}

export function buildPeerSummary(uid: string): RelayPeerSummary {
  const state = ensureState(uid);
  const subs = sseSubscribersByUid.get(uid);
  const activeSubscribers = subs?.size || 0;
  const now = Date.now();

  let hasPcSse = false;
  let hasMobileSse = false;
  let pcSseSub: SseSubscriber | null = null;
  let mobileSseSub: SseSubscriber | null = null;

  if (subs) {
    for (const sub of subs) {
      if (sub.role === 'pc_primary') {
        hasPcSse = true;
        pcSseSub = sub;
      } else {
        hasMobileSse = true;
        mobileSseSub = sub;
      }
    }
  }

  let latestPcPeer: RelayPeerState | null = null;
  let latestMobilePeer: RelayPeerState | null = null;
  for (const peer of Object.values(state.peers || {})) {
    if (peer.role === 'pc_primary') {
      if (!latestPcPeer || peer.lastSeenMs > latestPcPeer.lastSeenMs) {
        latestPcPeer = peer;
      }
    } else if (!latestMobilePeer || peer.lastSeenMs > latestMobilePeer.lastSeenMs) {
      latestMobilePeer = peer;
    }
  }

  const pcRecentHttp = Boolean(
    latestPcPeer && now - latestPcPeer.lastSeenMs <= PEER_ONLINE_HTTP_WINDOW_MS
  );
  const mobileRecentHttp = Boolean(
    latestMobilePeer && now - latestMobilePeer.lastSeenMs <= PEER_ONLINE_HTTP_WINDOW_MS
  );

  const pcOnlineNow = hasPcSse || pcRecentHttp;
  const mobileOnlineNow = hasMobileSse || mobileRecentHttp;
  const pcLastSeenMs = hasPcSse
    ? now
    : latestPcPeer?.lastSeenMs || 0;
  const mobileLastSeenMs = hasMobileSse
    ? now
    : latestMobilePeer?.lastSeenMs || 0;

  let businessDocsCount = 0;
  const collectionCounts: Record<string, number> = {};
  for (const colName of [...BUSINESS_RELAY_COLS, 'settings']) {
    const bucket = state.collections[colName];
    let colCount = 0;
    if (bucket) {
      for (const rec of Object.values(bucket)) {
        if (rec && rec.op === 'upsert' && !rec.isDeleted && rec.data?.isDeleted !== true) {
          colCount += 1;
        }
      }
    }
    collectionCounts[colName] = colCount;
    if (colName !== 'settings') {
      businessDocsCount += colCount;
    }
  }

  return {
    pcOnlineNow,
    pcLastSeenMs,
    pcDeviceName: pcSseSub?.deviceName || latestPcPeer?.deviceName || 'الكمبيوتر',
    pcPlatform: pcSseSub?.platform || latestPcPeer?.platform || 'exe',
    pcCaughtUp:
      state.latestSeq === 0 ||
      Boolean(latestPcPeer && latestPcPeer.lastSeqAcked >= state.latestSeq),
    mobileOnlineNow,
    mobileLastSeenMs,
    mobileDeviceName: mobileSseSub?.deviceName || latestMobilePeer?.deviceName || 'الهاتف',
    mobileCaughtUp:
      state.latestSeq === 0 ||
      Boolean(latestMobilePeer && latestMobilePeer.lastSeqAcked >= state.latestSeq),
    latestSeq: state.latestSeq,
    rev: state.rev || state.latestSeq,
    ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
    activeSubscribers,
    businessDocsCount,
    hasBusinessData: businessDocsCount > 0,
    collectionCounts,
  };
}

export function getRelayStatusSummary(uid: string): {
  ok: true;
  rev: number;
  serverRev: number;
  latestSeq: number;
  balanceChecksum?: string;
  storageFormat: 'gzip';
  hasBusinessData: boolean;
  businessDocsCount: number;
  collectionCounts: Record<string, number>;
  updatedAt: number;
} {
  const state = ensureState(uid);
  const summary = buildPeerSummary(uid);
  return {
    ok: true,
    rev: summary.rev,
    serverRev: summary.rev,
    latestSeq: summary.latestSeq,
    ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
    storageFormat: 'gzip',
    hasBusinessData: summary.hasBusinessData,
    businessDocsCount: summary.businessDocsCount,
    collectionCounts: summary.collectionCounts,
    updatedAt: state.updatedAt || 0,
  };
}

function persistStateNowSync(uid: string): void {
  const state = memoryStates.get(uid);
  if (!state) return;
  const gzPath = getRelayFilePath(uid);
  const dirPath = path.dirname(gzPath);
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const compressed = zlib.gzipSync(JSON.stringify(state), { level: zlib.constants.Z_BEST_SPEED });
    const tmpPath = `${gzPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, compressed);
    fs.renameSync(tmpPath, gzPath);
  } catch (err) {
    console.warn(`[SyncRelay] Failed to persist gzipped state on shutdown for ${uid}:`, err);
  }
}

async function persistStateNowAsync(uid: string): Promise<void> {
  if (persistInFlightByUid.has(uid)) {
    persistPendingRerunByUid.add(uid);
    return;
  }
  const state = memoryStates.get(uid);
  if (!state) return;

  persistInFlightByUid.add(uid);
  try {
    const gzPath = getRelayFilePath(uid);
    const dirPath = path.dirname(gzPath);
    const snapshotJson = JSON.stringify(state);
    const compressed = await gzipAsync(Buffer.from(snapshotJson, 'utf8'), {
      level: zlib.constants.Z_BEST_SPEED,
    });
    await fs.promises.mkdir(dirPath, { recursive: true });
    const tmpPath = `${gzPath}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmpPath, compressed);
    await fs.promises.rename(tmpPath, gzPath);
  } catch (err) {
    console.warn(`[SyncRelay] Failed to persist gzipped state for ${uid}:`, err);
  } finally {
    persistInFlightByUid.delete(uid);
    if (persistPendingRerunByUid.has(uid)) {
      persistPendingRerunByUid.delete(uid);
      void persistStateNowAsync(uid);
    }
  }
}

function schedulePersist(uid: string): void {
  const prev = persistTimersByUid.get(uid);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    persistTimersByUid.delete(uid);
    void persistStateNowAsync(uid);
  }, PERSIST_DEBOUNCE_MS);
  persistTimersByUid.set(uid, timer);
}

function extractAutoScheduleMs(docData?: Record<string, unknown>): number {
  if (!docData || typeof docData !== 'object') return 0;
  const auto = docData.autoSchedule;
  if (auto && typeof auto === 'object') {
    const ms = Number((auto as Record<string, unknown>).updatedAtMs);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

function sanitizeJsonDoc(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const clone = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  return clone;
}

function broadcastPeerStatus(uid: string, excludeDeviceId?: string): void {
  const subs = sseSubscribersByUid.get(uid);
  if (!subs || subs.size === 0) return;
  const summary = buildPeerSummary(uid);
  const payload = JSON.stringify({ peerSummary: summary, serverTs: Date.now() });
  const chunk = `event: peer_status\ndata: ${payload}\n\n`;
  for (const sub of Array.from(subs)) {
    if (excludeDeviceId && sub.deviceId === excludeDeviceId) continue;
    try {
      sub.res.write(chunk);
    } catch {
      cleanupSubscriber(sub);
    }
  }
}

function broadcastEventToSubscribers(uid: string, event: SyncRelayDeltaEvent): void {
  const subs = sseSubscribersByUid.get(uid);
  if (!subs || subs.size === 0) return;

  const payload = JSON.stringify(event);
  const chunk = `id: ${event.seq}\nevent: delta\ndata: ${payload}\n\n`;

  for (const sub of Array.from(subs)) {
    if (sub.deviceId && event.sourceDeviceId && sub.deviceId === event.sourceDeviceId) {
      continue;
    }
    try {
      sub.res.write(chunk);
    } catch {
      cleanupSubscriber(sub);
    }
  }
}

function broadcastBatchPing(uid: string, sourceDeviceId: string, latestSeq: number, count: number): void {
  const subs = sseSubscribersByUid.get(uid);
  if (!subs || subs.size === 0 || count <= 0) return;
  const payload = JSON.stringify({ latestSeq, count, sourceDeviceId, serverTs: Date.now() });
  const chunk = `id: ${latestSeq}\nevent: sync_ping\ndata: ${payload}\n\n`;
  for (const sub of Array.from(subs)) {
    if (sub.deviceId && sourceDeviceId && sub.deviceId === sourceDeviceId) {
      continue;
    }
    try {
      sub.res.write(chunk);
    } catch {
      cleanupSubscriber(sub);
    }
  }
}

function cleanupSubscriber(sub: SseSubscriber): void {
  clearInterval(sub.heartbeatTimer);
  const set = sseSubscribersByUid.get(sub.uid);
  if (set) {
    set.delete(sub);
    if (set.size === 0) {
      sseSubscribersByUid.delete(sub.uid);
    } else {
      broadcastPeerStatus(sub.uid);
    }
  }
}

export function pushSyncRelayOps(
  uid: string,
  sourceDeviceId: string,
  sourcePlatform: string,
  ops: SyncRelayIncomingOp[],
  sourceDeviceName?: string,
  sourceMeta?: { userAgent?: string; deviceRole?: string; balanceChecksum?: string }
): {
  ok: boolean;
  statusCode?: number;
  error?: string;
  latestSeq: number;
  rev: number;
  serverRev: number;
  balanceChecksum?: string;
  appliedCount: number;
  skippedCount: number;
  conflictSkippedCount: number;
  blockedReason?: string;
  peerSummary: RelayPeerSummary;
} {
  const state = ensureState(uid);
  const cleanDeviceId = String(sourceDeviceId || '').trim().slice(0, 128) || 'unknown';
  const cleanPlatform =
    String(sourcePlatform || 'web')
      .trim()
      .toLowerCase()
      .slice(0, 32) || 'web';
  const sourceRole = resolvePeerRole(cleanPlatform, {
    deviceRole: sourceMeta?.deviceRole,
    userAgent: sourceMeta?.userAgent,
    deviceName: sourceDeviceName,
  });
  const now = Date.now();
  const limitedOps = Array.isArray(ops) ? ops.slice(0, MAX_OPS_PER_PUSH) : [];

  // STRICT ONE-WAY SYNC AUTHORITY: Phone (mobile_secondary) is strictly read-only and MUST NEVER
  // push any writes, deletes, settings, or autotext changes to Relay or PC.
  if (sourceRole === 'mobile_secondary') {
    touchPeerPresence(state, {
      deviceId: cleanDeviceId,
      platform: cleanPlatform,
      deviceName: sourceDeviceName,
      deviceRole: sourceRole,
      userAgent: sourceMeta?.userAgent,
    });
    state.updatedAt = now;
    schedulePersist(uid);
    if (limitedOps.length > 0) {
      return {
        ok: false,
        statusCode: 403,
        error: 'phone_read_only',
        latestSeq: state.latestSeq,
        rev: state.rev || state.latestSeq,
        serverRev: state.rev || state.latestSeq,
        ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
        appliedCount: 0,
        skippedCount: limitedOps.length,
        conflictSkippedCount: 0,
        blockedReason: 'phone_read_only',
        peerSummary: buildPeerSummary(uid),
      };
    }
    return {
      ok: true,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
      appliedCount: 0,
      skippedCount: 0,
      conflictSkippedCount: 0,
      blockedReason: 'phone_read_only',
      peerSummary: buildPeerSummary(uid),
    };
  }

  if (
    sourceRole === 'pc_primary' &&
    typeof sourceMeta?.balanceChecksum === 'string' &&
    sourceMeta.balanceChecksum.trim().length > 0
  ) {
    state.balanceChecksum = sourceMeta.balanceChecksum.trim().slice(0, 128);
  }

  let appliedCount = 0;
  let skippedCount = 0;
  let conflictSkippedCount = 0;
  const emittedEvents: SyncRelayDeltaEvent[] = [];

  for (const rawOp of limitedOps) {
    if (!rawOp || typeof rawOp !== 'object') {
      skippedCount += 1;
      continue;
    }
    const col = String(rawOp.collection || '').trim();
    const docId = String(rawOp.docId || '').trim().slice(0, 160);
    const opType: 'upsert' | 'delete' = rawOp.op === 'delete' ? 'delete' : 'upsert';

    if (!RELAY_ALLOWED_COLLECTIONS.has(col) || !docId) {
      skippedCount += 1;
      continue;
    }

    if (!state.collections[col]) {
      state.collections[col] = {};
    }
    const bucket = state.collections[col];
    const existing = bucket[docId];
    const incomingMs =
      Number.isFinite(Number(rawOp.updatedAtMs)) && Number(rawOp.updatedAtMs) > 0
        ? Number(rawOp.updatedAtMs)
        : now;

    const incomingSoftDeleted =
      opType === 'delete' ||
      Boolean(rawOp.data && (rawOp.data as Record<string, unknown>).isDeleted === true);

    if (incomingSoftDeleted) {
      // Ignore stale duplicate delete replays so they never regress updatedAtMs or churn seq
      if (
        existing &&
        (existing.op === 'delete' || existing.isDeleted) &&
        incomingMs < existing.updatedAtMs
      ) {
        skippedCount += 1;
        continue;
      }
      // Mobile writes are already hard-blocked above; PC primary deletions are authoritative.
      state.latestSeq += 1;
      state.rev = state.latestSeq;
      const deletedAtIso =
        typeof rawOp.data?.deletedAt === 'string' && rawOp.data.deletedAt.trim()
          ? rawOp.data.deletedAt.trim()
          : new Date(incomingMs).toISOString();
      bucket[docId] = {
        id: docId,
        op: 'delete',
        isDeleted: true,
        deletedAt: deletedAtIso,
        data: { id: docId, ownerId: uid, isDeleted: true, deletedAt: deletedAtIso },
        updatedAtMs: incomingMs,
        seq: state.latestSeq,
        rev: state.rev,
        sourceDeviceId: cleanDeviceId,
        sourcePlatform: cleanPlatform,
      };
      const ev: SyncRelayDeltaEvent = {
        seq: state.latestSeq,
        rev: state.rev,
        collection: col,
        docId,
        op: 'delete',
        isDeleted: true,
        deletedAt: deletedAtIso,
        updatedAtMs: incomingMs,
        sourceDeviceId: cleanDeviceId,
        sourcePlatform: cleanPlatform,
        serverTs: now,
      };
      state.events.push(ev);
      emittedEvents.push(ev);
      appliedCount += 1;
      continue;
    }

    const sanitizedData = sanitizeJsonDoc(rawOp.data);
    sanitizedData.id = docId;
    if (!sanitizedData.ownerId) {
      sanitizedData.ownerId = uid;
    }

    // Special smart merge for settings & autotext so Debt Collection autoSchedule edits NEVER get
    // overwritten by stale PC/Mobile heartbeats, while tolerating small device clock skew.
    let finalData = sanitizedData;
    let finalUpdatedAtMs = incomingMs;

    if (col === 'settings' && existing && existing.op === 'upsert' && existing.data) {
      const existingData = existing.data;
      const existingAutoMs = extractAutoScheduleMs(existingData);
      const incomingAutoMs = extractAutoScheduleMs(sanitizedData);

      // Skip exact duplicate settings payloads (ignoring updatedAt noise) so the relay buffer never fills with spam
      const stripVolatile = (obj: Record<string, unknown>) => {
        const clone = { ...obj };
        delete clone.updatedAt;
        return JSON.stringify(clone);
      };
      if (stripVolatile(existingData) === stripVolatile(sanitizedData)) {
        skippedCount += 1;
        continue;
      }

      if (existing.updatedAtMs > incomingMs + 5000) {
        if (incomingAutoMs >= existingAutoMs && sanitizedData.autoSchedule) {
          finalData = {
            ...existingData,
            autoSchedule: sanitizedData.autoSchedule,
          };
          finalUpdatedAtMs = Math.max(existing.updatedAtMs, incomingMs);
        } else {
          skippedCount += 1;
          conflictSkippedCount += 1;
          continue;
        }
      } else {
        if (existingAutoMs > incomingAutoMs && existingData.autoSchedule) {
          finalData = {
            ...sanitizedData,
            autoSchedule: existingData.autoSchedule,
          };
        }
      }
    } else if (col === 'autotext' && existing && existing.op === 'upsert') {
      // Allow Phone AutoText & daily/weekly schedule edits even with modest clock skew (60s)
      const sameSourceDevice = existing.sourceDeviceId === cleanDeviceId;
      if (!sameSourceDevice && existing.updatedAtMs > incomingMs + 60_000) {
        skippedCount += 1;
        conflictSkippedCount += 1;
        continue;
      }
    } else if (existing) {
      // STRICT TOMBSTONE PRECEDENCE: never resurrect a deleted record (even from same device!)
      // unless the incoming upsert carries a strictly newer timestamp (e.g., explicit Trash Bin restore).
      if (
        (existing.op === 'delete' || existing.isDeleted === true) &&
        incomingMs <= existing.updatedAtMs
      ) {
        skippedCount += 1;
        conflictSkippedCount += 1;
        continue;
      }
      const sameSourceDevice = existing.sourceDeviceId === cleanDeviceId;
      // Mobile writes are hard-blocked above; apply standard stale-clock-skew guard for cross-device PC updates.
      const genuinelyStaleByClockSkewTolerance =
        !sameSourceDevice &&
        existing.updatedAtMs > incomingMs + CLOCK_SKEW_TOLERANCE_MS;

      if (genuinelyStaleByClockSkewTolerance) {
        skippedCount += 1;
        conflictSkippedCount += 1;
        continue;
      }

      // Skip exact duplicate upsert payloads (ignoring volatile rev/updatedAt) so retries
      // never churn seq/rev or append redundant delta events to the relay buffer.
      if (existing.op === 'upsert' && !existing.isDeleted && existing.data) {
        const stripVolatileDoc = (obj: Record<string, unknown>) => {
          const clone: Record<string, unknown> = {};
          for (const key of Object.keys(obj).sort()) {
            if (key === 'rev' || key === 'updatedAt' || key === 'isDeleted') continue;
            clone[key] = obj[key];
          }
          return JSON.stringify(clone);
        };
        const existingNorm = stripVolatileDoc(existing.data);
        const incomingNorm = stripVolatileDoc(sanitizedData);
        if (existingNorm === incomingNorm) {
          skippedCount += 1;
          continue;
        }
      }
    }

    state.latestSeq += 1;
    state.rev = state.latestSeq;
    const stampedData: Record<string, unknown> = {
      ...finalData,
      rev: state.rev,
      isDeleted: false,
    };
    bucket[docId] = {
      id: docId,
      op: 'upsert',
      isDeleted: false,
      data: stampedData,
      updatedAtMs: finalUpdatedAtMs,
      seq: state.latestSeq,
      rev: state.rev,
      sourceDeviceId: cleanDeviceId,
      sourcePlatform: cleanPlatform,
    };
    const ev: SyncRelayDeltaEvent = {
      seq: state.latestSeq,
      rev: state.rev,
      collection: col,
      docId,
      op: 'upsert',
      data: stampedData,
      isDeleted: false,
      updatedAtMs: finalUpdatedAtMs,
      sourceDeviceId: cleanDeviceId,
      sourcePlatform: cleanPlatform,
      serverTs: now,
    };
    state.events.push(ev);
    emittedEvents.push(ev);
    appliedCount += 1;
  }

  touchPeerPresence(state, {
    deviceId: cleanDeviceId,
    platform: cleanPlatform,
    deviceName: sourceDeviceName,
    lastSeqAcked: appliedCount > 0 ? state.latestSeq : undefined,
    deviceRole: sourceRole,
    userAgent: sourceMeta?.userAgent,
  });

  if (state.events.length > MAX_DELTA_EVENTS) {
    state.events = state.events.slice(-MAX_DELTA_EVENTS);
  }
  state.updatedAt = now;

  if (appliedCount > 0) {
    schedulePersist(uid);
    if (emittedEvents.length <= 40) {
      for (const ev of emittedEvents) {
        broadcastEventToSubscribers(uid, ev);
      }
    } else {
      broadcastBatchPing(uid, cleanDeviceId, state.latestSeq, emittedEvents.length);
    }
  } else {
    schedulePersist(uid);
  }

  const peerSummary = buildPeerSummary(uid);

  return {
    ok: true,
    latestSeq: state.latestSeq,
    rev: state.rev || state.latestSeq,
    serverRev: state.rev || state.latestSeq,
    ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
    appliedCount,
    skippedCount,
    conflictSkippedCount,
    peerSummary,
  };
}

const MOBILE_ALLOWED_VOUCHER_TYPES = new Set(['receipt', 'payment', 'transfer', 'journal']);
const MOBILE_ALLOWED_CURRENCIES = new Set(['YER', 'SAR', 'USD']);

/**
 * Controlled Mobile Write Route (v2.46.0):
 * Allows Mobile ONLY to upsert (add/edit) records in `vouchers` (receipt/payment/transfer/journal).
 * Strictly rejects any non-voucher collection, any delete/soft-delete, or malformed amounts with HTTP 403/400.
 */
export function upsertMobileVoucherRelayOp(params: {
  uid: string;
  sourceDeviceId: string;
  sourcePlatform?: string;
  sourceDeviceName?: string;
  userAgent?: string;
  collection?: string;
  op?: string;
  docId?: string;
  data?: Record<string, unknown>;
  updatedAtMs?: number;
}): {
  ok: boolean;
  statusCode?: number;
  error?: string;
  message?: string;
  deduplicated?: boolean;
  latestSeq: number;
  rev: number;
  serverRev: number;
  docId?: string;
  voucher?: Record<string, unknown>;
  peerSummary: RelayPeerSummary;
} {
  const state = ensureState(params.uid);
  const now = Date.now();
  const cleanDeviceId = String(params.sourceDeviceId || '').trim().slice(0, 128) || 'mobile-unknown';
  const cleanPlatform =
    String(params.sourcePlatform || 'apk')
      .trim()
      .toLowerCase()
      .slice(0, 32) || 'apk';

  const reqCollection = String(params.collection || 'vouchers').trim();
  if (reqCollection !== 'vouchers') {
    return {
      ok: false,
      statusCode: 403,
      error: 'mobile_voucher_only',
      message: 'يُسمح للهاتف بالإضافة أو التعديل في جدول السندات (vouchers) فقط.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const rawOpType = String(params.op || 'upsert').trim().toLowerCase();
  const rawData =
    params.data && typeof params.data === 'object' && !Array.isArray(params.data)
      ? params.data
      : null;

  if (
    rawOpType === 'delete' ||
    !rawData ||
    rawData.isDeleted === true ||
    String(rawData.status || '').toLowerCase() === 'deleted'
  ) {
    return {
      ok: false,
      statusCode: 403,
      error: 'mobile_delete_forbidden',
      message: 'لا يُسمح بحذف السندات أو مسح البيانات من الهاتف.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const docId = String(params.docId || rawData.id || '')
    .trim()
    .slice(0, 160);
  if (!docId || !/^[A-Za-z0-9._:-]+$/.test(docId)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'invalid_voucher_id',
      message: 'معرف السند غير صالح.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const voucherType = String(rawData.voucherType || '').trim().toLowerCase();
  if (!MOBILE_ALLOWED_VOUCHER_TYPES.has(voucherType)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'invalid_voucher_type',
      message: 'نوع السند غير مسموح به من الهاتف (قبض / صرف / تحويل فقط).',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const currency = String(rawData.currency || 'YER').trim().toUpperCase();
  if (!MOBILE_ALLOWED_CURRENCIES.has(currency)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'invalid_currency',
      message: 'عملة السند غير صالحة (YER / SAR / USD).',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const totalAmount = Number(rawData.totalAmount ?? 0);
  const nativeAmount =
    rawData.nativeAmount !== undefined && rawData.nativeAmount !== null
      ? Number(rawData.nativeAmount)
      : totalAmount;
  if (
    !Number.isFinite(totalAmount) ||
    totalAmount < 0 ||
    !Number.isFinite(nativeAmount) ||
    nativeAmount < 0
  ) {
    return {
      ok: false,
      statusCode: 400,
      error: 'invalid_amount',
      message: 'مبلغ السند يجب أن يكون رقماً صحيحاً موجباً.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const linesRaw = Array.isArray(rawData.lines) ? rawData.lines : [];
  let hasPositiveAmount = totalAmount > 0 || nativeAmount > 0;
  for (const line of linesRaw) {
    if (!line || typeof line !== 'object') {
      return {
        ok: false,
        statusCode: 400,
        error: 'invalid_voucher_line',
        message: 'أحد أسطر القيد في السند غير صالح.',
        latestSeq: state.latestSeq,
        rev: state.rev || state.latestSeq,
        serverRev: state.rev || state.latestSeq,
        peerSummary: buildPeerSummary(params.uid),
      };
    }
    const rec = line as Record<string, unknown>;
    const d = Number(rec.debit ?? 0);
    const c = Number(rec.credit ?? 0);
    if (!Number.isFinite(d) || d < 0 || !Number.isFinite(c) || c < 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'invalid_line_amount',
        message: 'قيم المدين والدائن في السند يجب أن تكون أرقاماً موجبة.',
        latestSeq: state.latestSeq,
        rev: state.rev || state.latestSeq,
        serverRev: state.rev || state.latestSeq,
        peerSummary: buildPeerSummary(params.uid),
      };
    }
    if (d > 0 || c > 0) hasPositiveAmount = true;
  }

  if (!hasPositiveAmount) {
    return {
      ok: false,
      statusCode: 400,
      error: 'zero_amount',
      message: 'لا يمكن حفظ سند بقيمة صفر.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  if (!state.collections.vouchers) {
    state.collections.vouchers = {};
  }
  const bucket = state.collections.vouchers;
  const existing = bucket[docId];
  const incomingMs =
    Number.isFinite(Number(params.updatedAtMs)) && Number(params.updatedAtMs) > 0
      ? Number(params.updatedAtMs)
      : now;

  // Never allow a Mobile edit/retry to resurrect a voucher deleted on the PC.
  if (existing && (existing.op === 'delete' || existing.isDeleted === true)) {
    return {
      ok: false,
      statusCode: 409,
      error: 'voucher_deleted_on_pc',
      message: 'تم حذف هذا السند من الكمبيوتر — حدّث البيانات لإزالته من الهاتف.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      docId,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  // Reject stale overwrite if PC already edited this exact voucher more recently
  if (
    existing &&
    existing.op === 'upsert' &&
    !existing.isDeleted &&
    existing.updatedAtMs > incomingMs + CLOCK_SKEW_TOLERANCE_MS
  ) {
    return {
      ok: false,
      statusCode: 409,
      error: 'stale_voucher_conflict',
      message: 'تم تعديل هذا السند من الكمبيوتر بنسخة أحدث — حدّث البيانات ثم أعد المحاولة.',
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      docId,
      voucher: existing.data,
      peerSummary: buildPeerSummary(params.uid),
    };
  }

  const sanitizedData = sanitizeJsonDoc(rawData);
  const existingRateAtTime =
    existing?.data && Number(existing.data.exchangeRateAtTime) > 0
      ? Number(existing.data.exchangeRateAtTime)
      : 0;
  const incomingRateAtTime =
    Number(sanitizedData.exchangeRateAtTime) > 0
      ? Number(sanitizedData.exchangeRateAtTime)
      : Number(sanitizedData.exchangeRate) > 0
      ? Number(sanitizedData.exchangeRate)
      : existingRateAtTime > 0
      ? existingRateAtTime
      : 1;

  // Exact retry deduplication (ignoring volatile fields)
  if (existing && existing.op === 'upsert' && !existing.isDeleted && existing.data) {
    const stripVolatile = (obj: Record<string, unknown>) => {
      const clone: Record<string, unknown> = {};
      for (const key of Object.keys(obj).sort()) {
        if (
          key === 'rev' ||
          key === 'updatedAt' ||
          key === 'isDeleted' ||
          key === 'sourceDevice' ||
          key === 'mobileEditedAt'
        ) {
          continue;
        }
        clone[key] = obj[key];
      }
      return JSON.stringify(clone);
    };
    const nextNormCandidate = {
      ...sanitizedData,
      id: docId,
      ownerId: params.uid,
      voucherType,
      currency,
      exchangeRateAtTime: incomingRateAtTime,
    };
    if (stripVolatile(existing.data) === stripVolatile(nextNormCandidate)) {
      touchPeerPresence(state, {
        deviceId: cleanDeviceId,
        platform: cleanPlatform,
        deviceName: params.sourceDeviceName,
        deviceRole: 'mobile_secondary',
        userAgent: params.userAgent,
      });
      schedulePersist(params.uid);
      return {
        ok: true,
        deduplicated: true,
        latestSeq: state.latestSeq,
        rev: state.rev || state.latestSeq,
        serverRev: state.rev || state.latestSeq,
        docId,
        voucher: existing.data,
        peerSummary: buildPeerSummary(params.uid),
      };
    }
  }

  state.latestSeq += 1;
  state.rev = state.latestSeq;
  const updatedIso = new Date(incomingMs).toISOString();
  const stampedVoucher: Record<string, unknown> = {
    ...sanitizedData,
    id: docId,
    ownerId: params.uid,
    voucherType,
    currency,
    exchangeRateAtTime: incomingRateAtTime,
    sourceDevice: 'mobile',
    mobileEditedAt: updatedIso,
    updatedAt: updatedIso,
    rev: state.rev,
    isDeleted: false,
  };

  bucket[docId] = {
    id: docId,
    op: 'upsert',
    isDeleted: false,
    data: stampedVoucher,
    updatedAtMs: incomingMs,
    seq: state.latestSeq,
    rev: state.rev,
    sourceDeviceId: cleanDeviceId,
    sourcePlatform: cleanPlatform,
  };

  const ev: SyncRelayDeltaEvent = {
    seq: state.latestSeq,
    rev: state.rev,
    collection: 'vouchers',
    docId,
    op: 'upsert',
    data: stampedVoucher,
    isDeleted: false,
    updatedAtMs: incomingMs,
    sourceDeviceId: cleanDeviceId,
    sourcePlatform: cleanPlatform,
    serverTs: now,
  };
  state.events.push(ev);
  if (state.events.length > MAX_DELTA_EVENTS) {
    state.events = state.events.slice(-MAX_DELTA_EVENTS);
  }
  state.updatedAt = now;

  touchPeerPresence(state, {
    deviceId: cleanDeviceId,
    platform: cleanPlatform,
    deviceName: params.sourceDeviceName,
    lastSeqAcked: state.latestSeq,
    deviceRole: 'mobile_secondary',
    userAgent: params.userAgent,
  });

  schedulePersist(params.uid);
  broadcastEventToSubscribers(params.uid, ev);

  return {
    ok: true,
    latestSeq: state.latestSeq,
    rev: state.rev,
    serverRev: state.rev,
    docId,
    voucher: stampedVoucher,
    peerSummary: buildPeerSummary(params.uid),
  };
}

/**
 * Controlled Auto-Send & Reminder Preferences Sync Route (Mobile -> PC):
 * Updates ONLY `settings.autoSchedule` and per-customer reminder fields
 * (`debtReminderEnabled`, `debtReminderIncludeAmount`, `debtReminderFrequency`,
 * `nextReminderDate`, `debtReminderNote`, `customReminders`) stamped with `updatedAtMs`.
 * Never touches invoices, vouchers, balances, products, or accounts, and uses zero Firestore quota.
 */
export function upsertAutoSendSettingsRelayOp(params: {
  uid: string;
  sourceDeviceId: string;
  sourcePlatform?: string;
  sourceDeviceName?: string;
  userAgent?: string;
  autoSchedule?: Record<string, unknown>;
  partyUpdates?: Array<{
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
  }>;
  updatedAtMs?: number;
}): {
  ok: boolean;
  statusCode?: number;
  error?: string;
  message?: string;
  updatedSettings: boolean;
  updatedPartiesCount: number;
  latestSeq: number;
  rev: number;
  serverRev: number;
  peerSummary: RelayPeerSummary;
} {
  const state = ensureState(params.uid);
  const now = Date.now();
  const incomingMs =
    Number.isFinite(Number(params.updatedAtMs)) && Number(params.updatedAtMs) > 0
      ? Number(params.updatedAtMs)
      : now;
  const cleanDeviceId = String(params.sourceDeviceId || '').trim().slice(0, 128) || 'mobile-unknown';
  const cleanPlatform =
    String(params.sourcePlatform || 'apk')
      .trim()
      .toLowerCase()
      .slice(0, 32) || 'apk';

  let updatedSettings = false;
  let updatedPartiesCount = 0;

  if (params.autoSchedule && typeof params.autoSchedule === 'object' && !Array.isArray(params.autoSchedule)) {
    if (!state.collections.settings) {
      state.collections.settings = {};
    }
    const existingEntry = state.collections.settings[params.uid];
    const existingData: Record<string, unknown> =
      existingEntry && existingEntry.data && typeof existingEntry.data === 'object'
        ? { ...existingEntry.data }
        : { id: params.uid, ownerId: params.uid };
    const prevAuto =
      existingData.autoSchedule && typeof existingData.autoSchedule === 'object'
        ? (existingData.autoSchedule as Record<string, unknown>)
        : {};
    const prevAutoMs = Number(prevAuto.updatedAtMs) || 0;
    const incomingAuto = sanitizeJsonDoc(params.autoSchedule);
    const incomingAutoMs = Number(incomingAuto.updatedAtMs) || incomingMs;
    if (incomingAutoMs >= prevAutoMs) {
      const mergedAuto = {
        ...prevAuto,
        ...incomingAuto,
        updatedAtMs: incomingAutoMs,
      };
      const updatedIso = new Date(incomingAutoMs).toISOString();
      state.latestSeq += 1;
      state.rev = state.latestSeq;
      const stampedSettings: Record<string, unknown> = {
        ...existingData,
        id: params.uid,
        ownerId: params.uid,
        autoSchedule: mergedAuto,
        updatedAt: updatedIso,
        rev: state.rev,
      };
      state.collections.settings[params.uid] = {
        id: params.uid,
        op: 'upsert',
        isDeleted: false,
        data: stampedSettings,
        updatedAtMs: incomingAutoMs,
        seq: state.latestSeq,
        rev: state.rev,
        sourceDeviceId: cleanDeviceId,
        sourcePlatform: cleanPlatform,
      };
      const ev: SyncRelayDeltaEvent = {
        seq: state.latestSeq,
        rev: state.rev,
        collection: 'settings',
        docId: params.uid,
        op: 'upsert',
        data: stampedSettings,
        isDeleted: false,
        updatedAtMs: incomingAutoMs,
        sourceDeviceId: cleanDeviceId,
        sourcePlatform: cleanPlatform,
        serverTs: now,
      };
      state.events.push(ev);
      broadcastEventToSubscribers(params.uid, ev);
      updatedSettings = true;
    }
  }

  if (Array.isArray(params.partyUpdates) && params.partyUpdates.length > 0) {
    if (!state.collections.parties) {
      state.collections.parties = {};
    }
    const bucket = state.collections.parties;
    for (const rawUpd of params.partyUpdates.slice(0, 500)) {
      if (!rawUpd || typeof rawUpd !== 'object') continue;
      const docId = String(rawUpd.id || '').trim().slice(0, 160);
      if (!docId || !/^[A-Za-z0-9._:-]+$/.test(docId)) continue;
      const existing = bucket[docId];
      if (!existing || existing.isDeleted || !existing.data) continue;
      const nextData = { ...existing.data };
      let changed = false;
      if (typeof rawUpd.debtReminderEnabled === 'boolean') {
        nextData.debtReminderEnabled = rawUpd.debtReminderEnabled;
        changed = true;
      }
      if (typeof rawUpd.debtReminderIncludeAmount === 'boolean') {
        nextData.debtReminderIncludeAmount = rawUpd.debtReminderIncludeAmount;
        changed = true;
      }
      if (typeof rawUpd.debtReminderFrequency === 'string') {
        nextData.debtReminderFrequency = rawUpd.debtReminderFrequency.trim().slice(0, 32);
        changed = true;
      }
      if (typeof rawUpd.debtReminderChannel === 'string') {
        nextData.debtReminderChannel = rawUpd.debtReminderChannel.trim().slice(0, 32);
        changed = true;
      }
      if (typeof rawUpd.debtNotifyStaff === 'boolean') {
        nextData.debtNotifyStaff = rawUpd.debtNotifyStaff;
        changed = true;
      }
      if (typeof rawUpd.nextReminderDate === 'string') {
        nextData.nextReminderDate = rawUpd.nextReminderDate.trim().slice(0, 32);
        changed = true;
      }
      if (typeof rawUpd.lastReminderSentAt === 'string') {
        nextData.lastReminderSentAt = rawUpd.lastReminderSentAt.trim().slice(0, 40);
        changed = true;
      }
      if (typeof rawUpd.debtReminderNote === 'string') {
        nextData.debtReminderNote = rawUpd.debtReminderNote.trim().slice(0, 400);
        changed = true;
      }
      if (typeof rawUpd.smsReminderEnabled === 'boolean') {
        nextData.smsReminderEnabled = rawUpd.smsReminderEnabled;
        changed = true;
      }
      if (typeof rawUpd.smsReminderFrequency === 'string') {
        nextData.smsReminderFrequency = rawUpd.smsReminderFrequency.trim().slice(0, 32);
        changed = true;
      }
      if (typeof rawUpd.smsReminderSimSlot === 'string') {
        nextData.smsReminderSimSlot = rawUpd.smsReminderSimSlot.trim().slice(0, 16);
        changed = true;
      }
      if (typeof rawUpd.nextSmsReminderDate === 'string') {
        nextData.nextSmsReminderDate = rawUpd.nextSmsReminderDate.trim().slice(0, 32);
        changed = true;
      }
      if (typeof rawUpd.lastSmsSentAt === 'string') {
        nextData.lastSmsSentAt = rawUpd.lastSmsSentAt.trim().slice(0, 40);
        changed = true;
      }
      if (Array.isArray(rawUpd.customReminders)) {
        const sanitizedList = rawUpd.customReminders
          .filter((r) => r && typeof r === 'object')
          .slice(0, 50)
          .map((r) => sanitizeJsonDoc(r as Record<string, unknown>));
        nextData.customReminders = sanitizedList;
        changed = true;
      }
      if (!changed) continue;
      const pMs =
        Number.isFinite(Number(rawUpd.updatedAtMs)) && Number(rawUpd.updatedAtMs) > 0
          ? Number(rawUpd.updatedAtMs)
          : incomingMs;
      state.latestSeq += 1;
      state.rev = state.latestSeq;
      const updatedIso = new Date(pMs).toISOString();
      nextData.updatedAt = updatedIso;
      nextData.rev = state.rev;
      bucket[docId] = {
        ...existing,
        data: nextData,
        updatedAtMs: pMs,
        seq: state.latestSeq,
        rev: state.rev,
        sourceDeviceId: cleanDeviceId,
        sourcePlatform: cleanPlatform,
      };
      const ev: SyncRelayDeltaEvent = {
        seq: state.latestSeq,
        rev: state.rev,
        collection: 'parties',
        docId,
        op: 'upsert',
        data: nextData,
        isDeleted: false,
        updatedAtMs: pMs,
        sourceDeviceId: cleanDeviceId,
        sourcePlatform: cleanPlatform,
        serverTs: now,
      };
      state.events.push(ev);
      broadcastEventToSubscribers(params.uid, ev);
      updatedPartiesCount += 1;
    }
  }

  if (state.events.length > MAX_DELTA_EVENTS) {
    state.events = state.events.slice(-MAX_DELTA_EVENTS);
  }
  state.updatedAt = now;
  touchPeerPresence(state, {
    deviceId: cleanDeviceId,
    platform: cleanPlatform,
    deviceName: params.sourceDeviceName,
    lastSeqAcked: state.latestSeq,
    deviceRole: cleanPlatform === 'apk' || cleanPlatform === 'mobile' ? 'mobile_secondary' : undefined,
    userAgent: params.userAgent,
  });
  if (updatedSettings || updatedPartiesCount > 0) {
    schedulePersist(params.uid);
  }

  return {
    ok: true,
    updatedSettings,
    updatedPartiesCount,
    latestSeq: state.latestSeq,
    rev: state.rev || state.latestSeq,
    serverRev: state.rev || state.latestSeq,
    peerSummary: buildPeerSummary(params.uid),
  };
}

export function pullSyncRelaySince(
  uid: string,
  sinceSeqRaw: number,
  excludeDeviceId?: string,
  peerMeta?: {
    platform?: string;
    deviceName?: string;
    ackSeq?: number;
    deviceRole?: string;
    userAgent?: string;
    forceSnapshot?: boolean;
    allowDisasterRestore?: boolean;
  }
): {
  ok: true;
  mode: 'noop' | 'delta' | 'snapshot';
  latestSeq: number;
  rev: number;
  serverRev: number;
  events?: SyncRelayDeltaEvent[];
  collections?: Record<string, Array<{ id: string; data: Record<string, unknown>; op: 'upsert' | 'delete'; isDeleted?: boolean; deletedAt?: string; rev?: number; updatedAtMs: number }>>;
  activeSubscribers: number;
  peerSummary: RelayPeerSummary;
} {
  const state = ensureState(uid);
  const currentRev = state.rev || state.latestSeq;
  const sinceSeq = Math.max(0, Math.floor(Number(sinceSeqRaw) || 0));
  const ackSeq =
    typeof peerMeta?.ackSeq === 'number' && Number.isFinite(peerMeta.ackSeq)
      ? Math.max(0, Math.floor(peerMeta.ackSeq))
      : sinceSeq;
  const callerRole = resolvePeerRole(String(peerMeta?.platform || 'web'), {
    deviceRole: peerMeta?.deviceRole,
    userAgent: peerMeta?.userAgent,
    deviceName: peerMeta?.deviceName,
  });

  if (excludeDeviceId) {
    touchPeerPresence(state, {
      deviceId: excludeDeviceId,
      platform: peerMeta?.platform,
      deviceName: peerMeta?.deviceName,
      lastSeqAcked: Math.min(state.latestSeq, ackSeq),
      deviceRole: peerMeta?.deviceRole,
      userAgent: peerMeta?.userAgent,
    });
  }

  const peerSummary = buildPeerSummary(uid);
  const activeSubscribers = peerSummary.activeSubscribers;
  const forceSnapshot = Boolean(peerMeta?.forceSnapshot);
  const allowDisasterRestore = Boolean(peerMeta?.allowDisasterRestore);

  // STRICT ONE-WAY MOBILE AUTHORITY + BIDIRECTIONAL PC <-> WEB SYNC:
  // - PC (pc_primary: Web & Windows EXE) accepts mobile-authored `vouchers` upserts AND
  //   all upserts/deletes pushed by OTHER pc_primary peers (e.g. Web -> EXE, EXE -> Web).
  // - Non-voucher collections and deletes originating from mobile_secondary remain strictly blocked.
  if (callerRole === 'pc_primary' && !allowDisasterRestore && state.latestSeq > 0) {
    const isMobilePlatform = (plat?: string) => {
      const p = String(plat || '').toLowerCase();
      return (
        p === 'apk' ||
        p === 'ios' ||
        p === 'mobile' ||
        p === 'android' ||
        p === 'mobile_web' ||
        p === 'pwa_mobile'
      );
    };
    const isMobileVoucherData = (data?: Record<string, unknown>) =>
      Boolean(data && String(data.sourceDevice || '').toLowerCase() === 'mobile');
    const isPcPrimarySource = (plat?: string, data?: Record<string, unknown>) =>
      !isMobilePlatform(plat) && !isMobileVoucherData(data);
    const isAllowedForPc = (
      col: string,
      op: string,
      isDel: boolean | undefined,
      plat?: string,
      data?: Record<string, unknown>
    ) => {
      if (isPcPrimarySource(plat, data)) return true;
      return (
        col === 'vouchers' &&
        op === 'upsert' &&
        !isDel &&
        data?.isDeleted !== true &&
        (isMobilePlatform(plat) || isMobileVoucherData(data))
      );
    };

    const oldestEventSeq = state.events.length > 0 ? state.events[0].seq : state.latestSeq + 1;
    const canServeDelta =
      !forceSnapshot &&
      sinceSeq > 0 &&
      sinceSeq <= state.latestSeq &&
      sinceSeq + 1 >= oldestEventSeq;

    if (canServeDelta) {
      if (sinceSeq === state.latestSeq) {
        return {
          ok: true,
          mode: 'noop',
          latestSeq: state.latestSeq,
          rev: currentRev,
          serverRev: currentRev,
          events: [],
          activeSubscribers,
          peerSummary,
        };
      }

      const eventsByKey = new Map<string, SyncRelayDeltaEvent>();
      for (const ev of state.events) {
        if (
          ev.seq > sinceSeq &&
          (!excludeDeviceId || ev.sourceDeviceId !== excludeDeviceId) &&
          isAllowedForPc(ev.collection, ev.op, ev.isDeleted, ev.sourcePlatform, ev.data)
        ) {
          eventsByKey.set(`${ev.collection}/${ev.docId}`, {
            ...ev,
            rev: ev.rev || ev.seq,
          });
        }
      }

      // Fallback scan of materialized vouchers bucket in case ring buffer rotated while PC was offline
      const voucherBucket = state.collections.vouchers;
      if (voucherBucket) {
        for (const [docId, entry] of Object.entries(voucherBucket)) {
          if (
            entry &&
            entry.op === 'upsert' &&
            !entry.isDeleted &&
            entry.seq > sinceSeq &&
            (!excludeDeviceId || entry.sourceDeviceId !== excludeDeviceId) &&
            (isMobilePlatform(entry.sourcePlatform) || isMobileVoucherData(entry.data)) &&
            !eventsByKey.has(`vouchers/${docId}`)
          ) {
            eventsByKey.set(`vouchers/${docId}`, {
              seq: entry.seq,
              rev: entry.rev || entry.seq,
              collection: 'vouchers',
              op: 'upsert',
              docId,
              data: entry.data,
              isDeleted: false,
              updatedAtMs: entry.updatedAtMs,
              sourceDeviceId: entry.sourceDeviceId,
              sourcePlatform: entry.sourcePlatform,
              serverTs: entry.updatedAtMs || Date.now(),
            });
          }
        }
      }

      if (eventsByKey.size > 0) {
        const deltaEvents = Array.from(eventsByKey.values()).sort((a, b) => a.seq - b.seq);
        return {
          ok: true,
          mode: 'delta',
          latestSeq: state.latestSeq,
          rev: currentRev,
          serverRev: currentRev,
          events: deltaEvents,
          activeSubscribers,
          peerSummary,
        };
      }

      return {
        ok: true,
        mode: 'noop',
        latestSeq: state.latestSeq,
        rev: currentRev,
        serverRev: currentRev,
        events: [],
        activeSubscribers,
        peerSummary,
      };
    }

    // Snapshot path for pc_primary when lagging beyond ring buffer, sinceSeq === 0, or forceSnapshot=true
    const filteredCollections: Record<
      string,
      Array<{ id: string; data: Record<string, unknown>; op: 'upsert' | 'delete'; isDeleted?: boolean; deletedAt?: string; rev?: number; updatedAtMs: number }>
    > = {};
    for (const [col, bucket] of Object.entries(state.collections)) {
      const rows: Array<{
        id: string;
        data: Record<string, unknown>;
        op: 'upsert' | 'delete';
        isDeleted?: boolean;
        deletedAt?: string;
        rev?: number;
        updatedAtMs: number;
      }> = [];
      for (const [docId, rec] of Object.entries(bucket)) {
        if (!rec) continue;
        if (!isAllowedForPc(col, rec.op, rec.isDeleted, rec.sourcePlatform, rec.data)) continue;
        if (rec.op === 'upsert' && !rec.isDeleted && rec.data) {
          rows.push({
            id: docId,
            data: rec.data,
            op: 'upsert',
            isDeleted: false,
            rev: rec.rev || rec.seq,
            updatedAtMs: rec.updatedAtMs,
          });
        } else if (rec.op === 'delete' || rec.isDeleted) {
          const deletedAt = rec.deletedAt || new Date(rec.updatedAtMs).toISOString();
          rows.push({
            id: docId,
            data: { id: docId, isDeleted: true, deletedAt },
            op: 'delete',
            isDeleted: true,
            deletedAt,
            rev: rec.rev || rec.seq,
            updatedAtMs: rec.updatedAtMs,
          });
        }
      }
      if (rows.length > 0) {
        filteredCollections[col] = rows;
      }
    }

    return {
      ok: true,
      mode: 'snapshot',
      latestSeq: state.latestSeq,
      rev: currentRev,
      serverRev: currentRev,
      collections: filteredCollections,
      activeSubscribers,
      peerSummary,
    };
  }

  const isClientAheadOfServer = sinceSeq > state.latestSeq;
  if (!forceSnapshot && sinceSeq === state.latestSeq && sinceSeq > 0) {
    return {
      ok: true,
      mode: 'noop',
      latestSeq: state.latestSeq,
      rev: currentRev,
      serverRev: currentRev,
      events: [],
      activeSubscribers,
      peerSummary,
    };
  }
  if (isClientAheadOfServer && state.latestSeq === 0) {
    return {
      ok: true,
      mode: 'snapshot',
      latestSeq: 0,
      rev: 0,
      serverRev: 0,
      collections: {},
      activeSubscribers,
      peerSummary,
    };
  }

  const oldestEventSeq = state.events.length > 0 ? state.events[0].seq : state.latestSeq + 1;

  if (!forceSnapshot && sinceSeq > 0 && sinceSeq + 1 >= oldestEventSeq) {
    const events = state.events
      .filter((ev) => ev.seq > sinceSeq && (!excludeDeviceId || ev.sourceDeviceId !== excludeDeviceId))
      .map((ev) => ({
        ...ev,
        rev: ev.rev || ev.seq,
      }));
    return {
      ok: true,
      mode: 'delta',
      latestSeq: state.latestSeq,
      rev: currentRev,
      serverRev: currentRev,
      events,
      activeSubscribers,
      peerSummary,
    };
  }

  // Full snapshot fallback (first connection, forceSnapshot catch-up, or client lagged beyond ring buffer)
  const collections: Record<
    string,
    Array<{ id: string; data: Record<string, unknown>; op: 'upsert' | 'delete'; isDeleted?: boolean; deletedAt?: string; rev?: number; updatedAtMs: number }>
  > = {};

  for (const [col, bucket] of Object.entries(state.collections)) {
    const rows: Array<{
      id: string;
      data: Record<string, unknown>;
      op: 'upsert' | 'delete';
      isDeleted?: boolean;
      deletedAt?: string;
      rev?: number;
      updatedAtMs: number;
    }> = [];
    for (const [docId, rec] of Object.entries(bucket)) {
      if (rec.op === 'upsert' && !rec.isDeleted && rec.data) {
        rows.push({
          id: docId,
          data: rec.data,
          op: 'upsert',
          isDeleted: false,
          rev: rec.rev || rec.seq,
          updatedAtMs: rec.updatedAtMs,
        });
      } else if (rec.op === 'delete' || rec.isDeleted) {
        const deletedAt = rec.deletedAt || new Date(rec.updatedAtMs).toISOString();
        rows.push({
          id: docId,
          data: { id: docId, isDeleted: true, deletedAt },
          op: 'delete',
          isDeleted: true,
          deletedAt,
          rev: rec.rev || rec.seq,
          updatedAtMs: rec.updatedAtMs,
        });
      }
    }
    if (rows.length > 0) {
      collections[col] = rows;
    }
  }

  return {
    ok: true,
    mode: 'snapshot',
    latestSeq: state.latestSeq,
    rev: currentRev,
    serverRev: currentRev,
    collections,
    activeSubscribers,
    peerSummary,
  };
}

export function subscribeSyncRelaySse(
  uid: string,
  deviceId: string,
  req: Request,
  res: Response,
  peerMeta?: {
    platform?: string;
    deviceName?: string;
    deviceRole?: string;
    userAgent?: string;
  }
): void {
  const state = ensureState(uid);
  const cleanDeviceId = String(deviceId || '').trim().slice(0, 128) || 'unknown';
  const baseDeviceId = getBaseDeviceId(cleanDeviceId);
  const existingPeer = state.peers[baseDeviceId];
  const cleanPlatform =
    String(peerMeta?.platform || existingPeer?.platform || 'web')
      .trim()
      .toLowerCase()
      .slice(0, 32) || 'web';
  const role = resolvePeerRole(cleanPlatform, {
    deviceRole: peerMeta?.deviceRole || existingPeer?.role,
    userAgent: peerMeta?.userAgent,
    deviceName: peerMeta?.deviceName || existingPeer?.deviceName,
  });
  const deviceName =
    String(peerMeta?.deviceName || existingPeer?.deviceName || '')
      .trim()
      .slice(0, 80) || (role === 'mobile_secondary' ? 'هاتف محمول' : 'الكمبيوتر');

  touchPeerPresence(state, {
    deviceId: cleanDeviceId,
    platform: cleanPlatform,
    deviceName,
    deviceRole: role,
    userAgent: peerMeta?.userAgent,
  });
  schedulePersist(uid);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const subId = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const heartbeatTimer = setInterval(() => {
    try {
      const peer = state.peers[baseDeviceId];
      if (peer) peer.lastSeenMs = Date.now();
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      cleanupSubscriber(subscriber);
    }
  }, 20_000);

  const subscriber: SseSubscriber = {
    id: subId,
    uid,
    deviceId: cleanDeviceId,
    baseDeviceId,
    platform: cleanPlatform,
    role,
    deviceName,
    res,
    heartbeatTimer,
  };

  let set = sseSubscribersByUid.get(uid);
  if (!set) {
    set = new Set();
    sseSubscribersByUid.set(uid, set);
  }
  set.add(subscriber);

  const summary = buildPeerSummary(uid);

  try {
    res.write(
      `event: hello\ndata: ${JSON.stringify({
        ok: true,
        latestSeq: state.latestSeq,
        activeSubscribers: set.size,
        peerSummary: summary,
        serverTs: Date.now(),
      })}\n\n`
    );
  } catch {
    cleanupSubscriber(subscriber);
    return;
  }

  broadcastPeerStatus(uid, cleanDeviceId);

  req.on('close', () => {
    cleanupSubscriber(subscriber);
  });
  req.on('aborted', () => {
    cleanupSubscriber(subscriber);
  });
}

export function flushAllRelayStatesSync(): void {
  for (const [uid, timer] of Array.from(persistTimersByUid.entries())) {
    clearTimeout(timer);
    persistTimersByUid.delete(uid);
    persistStateNowSync(uid);
  }
}

const handleShutdownSignal = () => {
  try {
    flushAllRelayStatesSync();
  } catch {
    // ignore flush errors during shutdown
  }
  process.exit(0);
};

process.once('SIGTERM', handleShutdownSignal);
process.once('SIGINT', handleShutdownSignal);

// =========================================================================
// UNIFIED GOOGLE / RELAY BACKUP VAULT (Phone <-> Computer, even if Firestore stops)
// =========================================================================

export interface RelayBackupManifest {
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
  sizeBytes: number;
  status: 'completed';
  storageSource: 'relay';
  unifiedBackup: true;
  createdAtMs: number;
}

const MAX_RELAY_BACKUPS_PER_USER = 30;

function sanitizeBackupId(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, 96);
  return clean && !clean.includes('..') ? clean : '';
}

function getRelayBackupsDir(uid: string): string {
  return path.join(RELAY_STORAGE_ROOT, sanitizeUid(uid), 'backups');
}

function getRelayBackupsIndexPath(uid: string): string {
  return path.join(getRelayBackupsDir(uid), 'index.json');
}

function readBackupIndex(uid: string): RelayBackupManifest[] {
  const idxPath = getRelayBackupsIndexPath(uid);
  try {
    if (!fs.existsSync(idxPath)) return [];
    const raw = fs.readFileSync(idxPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === 'string')
      .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
  } catch {
    return [];
  }
}

function writeBackupIndex(uid: string, list: RelayBackupManifest[]): void {
  const dir = getRelayBackupsDir(uid);
  fs.mkdirSync(dir, { recursive: true });
  const idxPath = getRelayBackupsIndexPath(uid);
  const tmpPath = `${idxPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(list, null, 0), 'utf8');
  fs.renameSync(tmpPath, idxPath);
}

export function saveRelayUnifiedBackup(
  uid: string,
  payload: Record<string, unknown>,
  meta?: {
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
): RelayBackupManifest {
  const safeUid = sanitizeUid(uid);
  if (!safeUid) throw new Error('Invalid user id');
  const dir = getRelayBackupsDir(safeUid);
  fs.mkdirSync(dir, { recursive: true });

  const now = new Date();
  const backupDate = String(meta?.backupDate || payload.backupDate || now.toISOString().slice(0, 10)).slice(0, 32);
  const backupTime = String(meta?.backupTime || now.toTimeString().slice(0, 8)).slice(0, 32);
  const rawId =
    meta?.backupId ||
    `rlbkp_${backupDate.replace(/-/g, '')}_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
  const id = sanitizeBackupId(rawId) || `rlbkp_${now.getTime()}`;

  const json = JSON.stringify(payload);
  const compressed = zlib.gzipSync(Buffer.from(json, 'utf8'), {
    level: zlib.constants.Z_BEST_SPEED,
  });
  const sizeBytes = compressed.byteLength;
  const dataPath = path.join(dir, `${id}.json.gz`);
  const tmpDataPath = `${dataPath}.tmp`;
  fs.writeFileSync(tmpDataPath, compressed);
  fs.renameSync(tmpDataPath, dataPath);

  const countsRaw = (meta?.counts || payload.counts || {}) as Record<string, unknown>;
  const counts: Record<string, number> = {
    accounts: Math.max(0, Number(countsRaw.accounts) || 0),
    parties: Math.max(0, Number(countsRaw.parties) || 0),
    products: Math.max(0, Number(countsRaw.products) || 0),
    imeis: Math.max(0, Number(countsRaw.imeis) || 0),
    invoices: Math.max(0, Number(countsRaw.invoices) || 0),
    repairs: Math.max(0, Number(countsRaw.repairs) || 0),
    installments: Math.max(0, Number(countsRaw.installments) || 0),
    vouchers: Math.max(0, Number(countsRaw.vouchers) || 0),
  };
  const totalRecords =
    typeof meta?.totalRecords === 'number' && Number.isFinite(meta.totalRecords)
      ? Math.max(0, Math.floor(meta.totalRecords))
      : Object.values(counts).reduce((s, n) => s + n, 0);

  const manifest: RelayBackupManifest = {
    id,
    ownerId: uid,
    backupDate,
    backupTime,
    triggerType:
      meta?.triggerType === 'auto_daily' || meta?.triggerType === 'pre_restore'
        ? meta.triggerType
        : 'manual',
    platform:
      meta?.platform === 'apk' || meta?.platform === 'exe' ? meta.platform : 'web',
    deviceName: String(meta?.deviceName || payload.deviceName || '').slice(0, 80),
    googleEmail: String(meta?.googleEmail || payload.googleEmail || '').slice(0, 120),
    appVersion: String(meta?.appVersion || payload.appVersion || '').slice(0, 32),
    ...(meta?.checksumSha256 || payload.checksumSha256
      ? { checksumSha256: String(meta?.checksumSha256 || payload.checksumSha256).slice(0, 128) }
      : {}),
    integrityStatus: 'verified',
    counts,
    sectionKeys: ['relay_unified'],
    totalRecords,
    sizeBytes,
    status: 'completed',
    storageSource: 'relay',
    unifiedBackup: true,
    createdAtMs: now.getTime(),
  };

  const existing = readBackupIndex(safeUid).filter((m) => m.id !== id);
  const next = [manifest, ...existing].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  // Prune only excess auto_daily backups beyond retention cap while keeping user data safe
  if (next.length > MAX_RELAY_BACKUPS_PER_USER) {
    const keep: RelayBackupManifest[] = [];
    const remove: RelayBackupManifest[] = [];
    for (const item of next) {
      if (keep.length < MAX_RELAY_BACKUPS_PER_USER) {
        keep.push(item);
      } else if (item.triggerType === 'auto_daily') {
        remove.push(item);
      } else {
        keep.push(item);
      }
    }
    for (const dead of remove) {
      try {
        const safeDeadId = sanitizeBackupId(dead.id);
        const gzP = path.join(dir, `${safeDeadId}.json.gz`);
        const jsonP = path.join(dir, `${safeDeadId}.json`);
        if (fs.existsSync(gzP)) fs.unlinkSync(gzP);
        if (fs.existsSync(jsonP)) fs.unlinkSync(jsonP);
      } catch {
        // ignore
      }
    }
    writeBackupIndex(safeUid, keep);
  } else {
    writeBackupIndex(safeUid, next);
  }

  return manifest;
}

export function listRelayUnifiedBackups(uid: string): RelayBackupManifest[] {
  const safeUid = sanitizeUid(uid);
  if (!safeUid) return [];
  return readBackupIndex(safeUid);
}

export function getRelayUnifiedBackup(
  uid: string,
  backupId: string
): { manifest: RelayBackupManifest; payload: Record<string, unknown> } | null {
  const safeUid = sanitizeUid(uid);
  const safeId = sanitizeBackupId(backupId);
  if (!safeUid || !safeId) return null;
  const manifest = readBackupIndex(safeUid).find((m) => m.id === safeId);
  const gzPath = path.join(getRelayBackupsDir(safeUid), `${safeId}.json.gz`);
  const legacyPath = path.join(getRelayBackupsDir(safeUid), `${safeId}.json`);
  if (!fs.existsSync(gzPath) && !fs.existsSync(legacyPath)) return null;
  try {
    const raw = fs.existsSync(gzPath)
      ? zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8')
      : fs.readFileSync(legacyPath, 'utf8');
    const payload = JSON.parse(raw) as Record<string, unknown>;
    return {
      manifest: manifest || {
        id: safeId,
        ownerId: uid,
        backupDate: String(payload.backupDate || ''),
        backupTime: '00:00:00',
        triggerType: 'manual',
        platform: 'web',
        counts: (payload.counts as Record<string, number>) || {},
        sectionKeys: ['relay_unified'],
        totalRecords: 0,
        sizeBytes: Buffer.byteLength(raw, 'utf8'),
        status: 'completed',
        storageSource: 'relay',
        unifiedBackup: true,
        createdAtMs: 0,
      },
      payload,
    };
  } catch {
    return null;
  }
}

export function deleteRelayUnifiedBackup(uid: string, backupId: string): boolean {
  const safeUid = sanitizeUid(uid);
  const safeId = sanitizeBackupId(backupId);
  if (!safeUid || !safeId) return false;
  const dir = getRelayBackupsDir(safeUid);
  const gzPath = path.join(dir, `${safeId}.json.gz`);
  const legacyPath = path.join(dir, `${safeId}.json`);
  try {
    if (fs.existsSync(gzPath)) fs.unlinkSync(gzPath);
    if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath);
  } catch {
    // ignore
  }
  const prev = readBackupIndex(safeUid);
  const next = prev.filter((m) => m.id !== safeId);
  writeBackupIndex(safeUid, next);
  return next.length !== prev.length;
}

interface ReplaceStagingSession {
  uid: string;
  sourceDeviceId: string;
  sourcePlatform: string;
  sourceDeviceName?: string;
  balanceChecksum?: string;
  collections: Record<string, Record<string, StoredRelayRecord>>;
  opCount: number;
  createdAtMs: number;
}

const REPLACE_STAGING_TTL_MS = 5 * 60_000;
const replaceStagingSessions = new Map<string, ReplaceStagingSession>();

function pruneStaleReplaceSessions(): void {
  const now = Date.now();
  for (const [k, s] of replaceStagingSessions.entries()) {
    if (now - s.createdAtMs > REPLACE_STAGING_TTL_MS) {
      replaceStagingSessions.delete(k);
    }
  }
}

/**
 * Atomically replaces Relay's collections for a workspace with a verbatim mirror of the PC primary
 * database (purging stale/orphan records not present on PC). Uses a staged session so an interrupted
 * chunked upload NEVER wipes or corrupts the live Relay state.
 */
export function replaceRelayWithAuthoritativeSnapshot(params: {
  uid: string;
  sourceDeviceId: string;
  sourcePlatform: string;
  sourceDeviceName?: string;
  deviceRole?: string;
  userAgent?: string;
  balanceChecksum?: string;
  phase: 'single' | 'begin' | 'chunk' | 'commit';
  sessionId?: string;
  ops?: SyncRelayIncomingOp[];
}): {
  ok: boolean;
  error?: string;
  statusCode?: number;
  phase: string;
  sessionId?: string;
  stagedCount?: number;
  appliedCount: number;
  latestSeq: number;
  rev: number;
  serverRev: number;
  balanceChecksum?: string;
  peerSummary?: RelayPeerSummary;
} {
  pruneStaleReplaceSessions();
  const {
    uid,
    sourceDeviceId,
    sourcePlatform,
    sourceDeviceName,
    deviceRole,
    userAgent,
    balanceChecksum,
    phase,
    ops,
  } = params;
  const cleanDeviceId = String(sourceDeviceId || '').trim().slice(0, 128) || 'unknown';
  const cleanPlatform =
    String(sourcePlatform || 'web')
      .trim()
      .toLowerCase()
      .slice(0, 32) || 'web';
  const sourceRole = resolvePeerRole(cleanPlatform, {
    deviceRole,
    userAgent,
    deviceName: sourceDeviceName,
  });
  const state = ensureState(uid);

  if (sourceRole !== 'pc_primary') {
    return {
      ok: false,
      statusCode: 403,
      error: 'phone_read_only',
      phase,
      appliedCount: 0,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
      ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
    };
  }

  const safeSessionId = String(params.sessionId || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, 80);
  const stagingKey = `${uid}:${safeSessionId}`;
  const now = Date.now();

  const applyOpsToStaging = (session: ReplaceStagingSession, incoming: SyncRelayIncomingOp[] | undefined) => {
    const list = Array.isArray(incoming) ? incoming.slice(0, MAX_OPS_PER_PUSH) : [];
    for (const rawOp of list) {
      if (!rawOp || typeof rawOp !== 'object') continue;
      const col = String(rawOp.collection || '').trim();
      const docId = String(rawOp.docId || '').trim().slice(0, 160);
      if (!RELAY_ALLOWED_COLLECTIONS.has(col) || !docId) continue;

      if (!session.collections[col]) session.collections[col] = {};
      const incomingMs =
        Number.isFinite(Number(rawOp.updatedAtMs)) && Number(rawOp.updatedAtMs) > 0
          ? Number(rawOp.updatedAtMs)
          : now;
      const isDel =
        rawOp.op === 'delete' ||
        Boolean(rawOp.data && (rawOp.data as Record<string, unknown>).isDeleted === true);

      if (isDel) {
        const deletedAtIso =
          typeof rawOp.data?.deletedAt === 'string' && rawOp.data.deletedAt.trim()
            ? rawOp.data.deletedAt.trim()
            : new Date(incomingMs).toISOString();
        session.collections[col][docId] = {
          id: docId,
          op: 'delete',
          isDeleted: true,
          deletedAt: deletedAtIso,
          data: { id: docId, ownerId: uid, isDeleted: true, deletedAt: deletedAtIso },
          updatedAtMs: incomingMs,
          seq: 0,
          rev: 0,
          sourceDeviceId: cleanDeviceId,
          sourcePlatform: cleanPlatform,
        };
      } else {
        const sanitized = sanitizeJsonDoc(rawOp.data);
        sanitized.id = docId;
        if (!sanitized.ownerId) sanitized.ownerId = uid;
        sanitized.isDeleted = false;
        session.collections[col][docId] = {
          id: docId,
          op: 'upsert',
          isDeleted: false,
          data: sanitized,
          updatedAtMs: incomingMs,
          seq: 0,
          rev: 0,
          sourceDeviceId: cleanDeviceId,
          sourcePlatform: cleanPlatform,
        };
      }
      session.opCount += 1;
    }
  };

  const finalizeSwap = (session: ReplaceStagingSession) => {
    const nextRev = state.latestSeq + 1;
    let docCount = 0;
    for (const bucket of Object.values(session.collections)) {
      for (const rec of Object.values(bucket)) {
        rec.seq = nextRev;
        rec.rev = nextRev;
        if (rec.data) rec.data.rev = nextRev;
        if (rec.op === 'upsert' && !rec.isDeleted) docCount += 1;
      }
    }
    state.collections = session.collections;
    state.latestSeq = nextRev;
    state.rev = nextRev;
    // Clear old delta ring buffer so lagging Phones immediately pull this clean full snapshot
    state.events = [];
    if (typeof session.balanceChecksum === 'string' && session.balanceChecksum.trim().length > 0) {
      state.balanceChecksum = session.balanceChecksum.trim().slice(0, 128);
    }
    state.updatedAt = now;

    touchPeerPresence(state, {
      deviceId: cleanDeviceId,
      platform: cleanPlatform,
      deviceName: sourceDeviceName || session.sourceDeviceName,
      lastSeqAcked: state.latestSeq,
      deviceRole: sourceRole,
      userAgent,
    });
    schedulePersist(uid);
    broadcastBatchPing(uid, cleanDeviceId, state.latestSeq, docCount);

    return {
      ok: true,
      phase,
      sessionId: safeSessionId || undefined,
      stagedCount: session.opCount,
      appliedCount: docCount,
      latestSeq: state.latestSeq,
      rev: state.rev,
      serverRev: state.rev,
      ...(state.balanceChecksum ? { balanceChecksum: state.balanceChecksum } : {}),
      peerSummary: buildPeerSummary(uid),
    };
  };

  if (phase === 'single') {
    const session: ReplaceStagingSession = {
      uid,
      sourceDeviceId: cleanDeviceId,
      sourcePlatform: cleanPlatform,
      sourceDeviceName,
      balanceChecksum,
      collections: {},
      opCount: 0,
      createdAtMs: now,
    };
    applyOpsToStaging(session, ops);
    return finalizeSwap(session);
  }

  if (!safeSessionId) {
    return {
      ok: false,
      statusCode: 400,
      error: 'missing_session_id',
      phase,
      appliedCount: 0,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
    };
  }

  if (phase === 'begin') {
    const session: ReplaceStagingSession = {
      uid,
      sourceDeviceId: cleanDeviceId,
      sourcePlatform: cleanPlatform,
      sourceDeviceName,
      balanceChecksum,
      collections: {},
      opCount: 0,
      createdAtMs: now,
    };
    if (Array.isArray(ops) && ops.length > 0) {
      applyOpsToStaging(session, ops);
    }
    replaceStagingSessions.set(stagingKey, session);
    return {
      ok: true,
      phase,
      sessionId: safeSessionId,
      stagedCount: session.opCount,
      appliedCount: 0,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
    };
  }

  const existingSession = replaceStagingSessions.get(stagingKey);
  if (!existingSession || existingSession.uid !== uid) {
    return {
      ok: false,
      statusCode: 409,
      error: 'replace_session_expired',
      phase,
      appliedCount: 0,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
    };
  }

  if (typeof balanceChecksum === 'string' && balanceChecksum.trim().length > 0) {
    existingSession.balanceChecksum = balanceChecksum.trim().slice(0, 128);
  }
  existingSession.createdAtMs = now;

  if (phase === 'chunk') {
    applyOpsToStaging(existingSession, ops);
    return {
      ok: true,
      phase,
      sessionId: safeSessionId,
      stagedCount: existingSession.opCount,
      appliedCount: 0,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
    };
  }

  // phase === 'commit'
  if (Array.isArray(ops) && ops.length > 0) {
    applyOpsToStaging(existingSession, ops);
  }
  if (existingSession.opCount === 0) {
    replaceStagingSessions.delete(stagingKey);
    return {
      ok: false,
      statusCode: 400,
      error: 'refusing_empty_replace',
      phase,
      appliedCount: 0,
      latestSeq: state.latestSeq,
      rev: state.rev || state.latestSeq,
      serverRev: state.rev || state.latestSeq,
    };
  }
  replaceStagingSessions.delete(stagingKey);
  return finalizeSwap(existingSession);
}

// ---------------------------------------------------------------------------
// Dedicated Relay Purchase Orders Sync (PC <-> Mobile, 0 Firestore Quota)
// Isolated from accounting ledgers & Firestore security rules.
// ---------------------------------------------------------------------------
interface RelayPoStoreFile {
  orders: Record<string, Record<string, unknown>>;
  deleted: Record<string, string>; // id -> deletedAtIso
}

function getPoFilePath(uid: string): string {
  const safeUid = String(uid || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return path.join(RELAY_STORAGE_ROOT, `po_${safeUid}.json`);
}

function readRelayPoStore(uid: string): RelayPoStoreFile {
  const filePath = getPoFilePath(uid);
  try {
    if (!fs.existsSync(filePath)) return { orders: {}, deleted: {} };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<RelayPoStoreFile>;
    return {
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      deleted: parsed.deleted && typeof parsed.deleted === 'object' ? parsed.deleted : {},
    };
  } catch {
    return { orders: {}, deleted: {} };
  }
}

function writeRelayPoStore(uid: string, store: RelayPoStoreFile): void {
  const filePath = getPoFilePath(uid);
  fs.mkdirSync(RELAY_STORAGE_ROOT, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function getRelayPurchaseOrders(uid: string): {
  ok: true;
  orders: Record<string, unknown>[];
  deletedIds: string[];
} {
  const store = readRelayPoStore(uid);
  const orders = Object.values(store.orders).sort((a, b) =>
    String(b.updatedAtIso || b.createdAtIso || '').localeCompare(
      String(a.updatedAtIso || a.createdAtIso || '')
    )
  );
  return { ok: true, orders, deletedIds: Object.keys(store.deleted) };
}

export function mergeRelayPurchaseOrders(
  uid: string,
  incomingOrders: unknown[],
  deletedIds: string[] = []
): {
  ok: true;
  orders: Record<string, unknown>[];
  deletedIds: string[];
  mergedCount: number;
} {
  const store = readRelayPoStore(uid);
  const nowIso = new Date().toISOString();
  let mergedCount = 0;

  for (const rawId of deletedIds) {
    const id = String(rawId || '').trim().slice(0, 120);
    if (!id) continue;
    if (store.orders[id]) {
      delete store.orders[id];
      mergedCount += 1;
    }
    store.deleted[id] = store.deleted[id] || nowIso;
  }

  for (const raw of incomingOrders.slice(0, 500)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = String(item.id || '').trim().slice(0, 120);
    if (!id) continue;
    const incomingIso = String(item.updatedAtIso || item.createdAtIso || nowIso);
    const deletedIso = store.deleted[id];
    if (deletedIso && deletedIso >= incomingIso) {
      continue; // Keep tombstone if delete is newer or equal
    }
    const existing = store.orders[id];
    const existingIso = existing
      ? String(existing.updatedAtIso || existing.createdAtIso || '')
      : '';
    if (!existing || incomingIso >= existingIso) {
      store.orders[id] = item;
      delete store.deleted[id];
      mergedCount += 1;
    }
  }

  writeRelayPoStore(uid, store);
  const orders = Object.values(store.orders).sort((a, b) =>
    String(b.updatedAtIso || b.createdAtIso || '').localeCompare(
      String(a.updatedAtIso || a.createdAtIso || '')
    )
  );
  return { ok: true, orders, deletedIds: Object.keys(store.deleted), mergedCount };
}



