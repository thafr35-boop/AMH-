import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type GroupMetadata,
  type SignalKeyStore,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WA_SESSIONS_ROOT = path.resolve(__dirname, '..', '.amh-wa-sessions');
const FIREBASE_CONFIG_PATH = path.resolve(__dirname, '..', 'firebase-applet-config.json');

const BUNDLE_MAGIC = Buffer.from('AMH1', 'ascii');
// Raw JSON compresses ~4.5x with gzip; enforce final base64 <= 700KB (Firestore rule allows 750KB)
const MAX_BUNDLE_RAW_BYTES = 1_800_000;
const MAX_BUNDLE_B64_CHARS = 700_000;
const MAX_BUNDLE_FILES = 590;
const SAFE_AUTH_FILENAME_RE = /^[A-Za-z0-9._@-]{1,120}$/;

const FALLBACK_WA_VERSION: [number, number, number] = [2, 3000, 1057568012];
let cachedWaVersion: { version: [number, number, number]; fetchedAt: number } | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallbackValue);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallbackValue);
        }
      });
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface FirebaseServerConfig {
  apiKey: string;
  projectId: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseServerConfig | null = null;
function getFirebaseServerConfig(): FirebaseServerConfig {
  if (cachedFirebaseConfig !== null) return cachedFirebaseConfig;
  try {
    const raw = fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      apiKey?: string;
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    cachedFirebaseConfig = {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
      firestoreDatabaseId:
        typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
          ? parsed.firestoreDatabaseId.trim()
          : '(default)',
    };
  } catch {
    cachedFirebaseConfig = { apiKey: '', projectId: '', firestoreDatabaseId: '(default)' };
  }
  return cachedFirebaseConfig;
}

function getFirestoreDocumentsBaseUrl(): string | null {
  const cfg = getFirebaseServerConfig();
  if (!cfg.projectId) return null;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
}

function getWaSessionDocName(uid: string): string | null {
  const cfg = getFirebaseServerConfig();
  const safeUid = sanitizeUid(uid);
  if (!cfg.projectId || !safeUid) return null;
  return `projects/${cfg.projectId}/databases/${cfg.firestoreDatabaseId}/documents/waSessions/${safeUid}`;
}

interface VerifiedUser {
  uid: string;
  email: string;
  idToken: string;
  expiresAt: number;
}

const verifiedTokenCache = new Map<string, VerifiedUser>();

/**
 * Verifies a Firebase Auth ID Token on the server against Google Identity Toolkit.
 * Caches valid tokens briefly (60s) to keep heartbeats fast while enforcing strict authentication.
 */
export async function verifyFirebaseBearerToken(
  authHeader: string | undefined
): Promise<{ uid: string; email: string; idToken: string } | null> {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]+)$/i);
  if (!match) return null;
  const idToken = match[1];
  if (idToken.length < 40 || idToken.length > 8192) return null;

  const now = Date.now();
  const cached = verifiedTokenCache.get(idToken);
  if (cached && cached.expiresAt > now) {
    return { uid: cached.uid, email: cached.email, idToken: cached.idToken };
  }

  const { apiKey } = getFirebaseServerConfig();
  if (!apiKey) return null;

  try {
    const res = await fetchWithTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      7000
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; disabled?: boolean; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user || !user.localId || user.disabled || user.emailVerified === false) return null;

    const uid = user.localId;
    const email = user.email || '';
    verifiedTokenCache.set(idToken, { uid, email, idToken, expiresAt: now + 60_000 });
    if (verifiedTokenCache.size > 200) {
      for (const [k, v] of verifiedTokenCache.entries()) {
        if (v.expiresAt <= now) verifiedTokenCache.delete(k);
      }
    }
    return { uid, email, idToken };
  } catch {
    return null;
  }
}

export type BackgroundWaConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'pairing'
  | 'connected';

export interface BackgroundWaStatusPayload {
  status: BackgroundWaConnectionState;
  connected: boolean;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  sentTotal: number;
  hasSavedSession: boolean;
  cloudBacked: boolean;
  reconnecting: boolean;
  standby?: boolean;
  phoneUnlinkedWarning?: boolean;
}

interface UserWaSession {
  uid: string;
  sessionDir: string;
  sock: WASocket | null;
  socketGen: number;
  status: BackgroundWaConnectionState;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  sentTotal: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempts: number;
  consecutiveDeviceRemovedCount: number;
  connectingLock: boolean;
  connectingStartedAt: number;
  inFlightConnect: Promise<BackgroundWaStatusPayload> | null;
  inFlightStartedAt: number;
  manualDisconnect: boolean;
  /**
   * True when another Cloud Run instance / peer server (e.g. ais-pre vs ais-dev)
   * currently holds the single live WhatsApp WebSocket (440 Connection Replaced).
   * In standby mode we NEVER fight in a 440 reconnect loop (which would make WhatsApp
   * revoke the device!). Instead we stay quietly ready and take over cleanly on-demand
   * only when a message is actually sent from this server.
   */
  yieldedToPeer: boolean;
  yieldedAt: number;
  /**
   * STRICTLY ONLY serializes local disk `saveCreds()` calls — NEVER chain cloud sync inside this queue!
   */
  credsSaveQueue: Promise<void>;
  lastIdToken: string | null;
  lastIdTokenAt: number;
  lastIdTokenExpiresAt: number;
  lastRefreshToken: string | null;
  tokenRefreshInFlight: Promise<string | null> | null;
  cloudBacked: boolean;
  cloudRevision: number;
  lastCloudHash: string | null;
  lastCloudSyncAt: number;
  cloudSyncBlockedUntilMs: number;
  cloudSyncDueAtMs: number;
  cloudSyncTimer: ReturnType<typeof setTimeout> | null;
  cloudSyncInFlight: Promise<void> | null;
  cloudRestoreChecked: boolean;
  lastOpenAt: number;
  phoneUnlinkedWarning: boolean;
  lifecycleEvents: string[];
  groupDebugEvents: string[];
  peerConflictCount: number;
  lastClientActivityAt: number;
  lastPreKeyHealAt: number;
  needsFreshPreKeyUpload: boolean;
}

const ROUTINE_CLOUD_SYNC_MIN_INTERVAL_MS = 15 * 60 * 1000;
const CLOUD_QUOTA_BACKOFF_MS = 30 * 60 * 1000;
let globalWaCloudSyncBlockedUntilMs = 0;
let lastGlobalWaCloudQuotaNoticeAt = 0;

function isWaCloudSyncBlocked(rec: UserWaSession, now = Date.now()): boolean {
  return now < globalWaCloudSyncBlockedUntilMs || now < rec.cloudSyncBlockedUntilMs;
}

function markWaCloudQuotaBlocked(rec: UserWaSession, status: number, errBody = ''): void {
  const now = Date.now();
  const blockedUntil = now + CLOUD_QUOTA_BACKOFF_MS;
  globalWaCloudSyncBlockedUntilMs = Math.max(globalWaCloudSyncBlockedUntilMs, blockedUntil);
  rec.cloudSyncBlockedUntilMs = Math.max(rec.cloudSyncBlockedUntilMs, blockedUntil);
  rec.cloudSyncDueAtMs = 0;
  if (rec.cloudSyncTimer) {
    clearTimeout(rec.cloudSyncTimer);
    rec.cloudSyncTimer = null;
  }
  if (now - lastGlobalWaCloudQuotaNoticeAt >= CLOUD_QUOTA_BACKOFF_MS) {
    lastGlobalWaCloudQuotaNoticeAt = now;
    const isQuota =
      status === 429 ||
      errBody.includes('RESOURCE_EXHAUSTED') ||
      errBody.includes('resource-exhausted') ||
      errBody.includes('Quota limit exceeded');
    console.info(
      isQuota
        ? '[AMH WA Cloud Sync] Firestore daily quota reached; pausing cloud session backups for 30m (local session stays active).'
        : `[AMH WA Cloud Sync] Cloud sync paused for 30m (HTTP ${status}).`
    );
  }
}

const LIBSIGNAL_GUARD_SYMBOL = Symbol.for('amh.libsignal.console.guard');

/**
 * Prevents expected libsignal internal ratchet-retry logs ("Failed to decrypt message with any
 * known session..." / "Session error:Error: Bad MAC") from flooding stderr while our Baileys
 * wrapper immediately purges the stale session and sends/completes the encrypted retry.
 */
function installLibsignalNoiseGuard(): void {
  const g = globalThis as unknown as Record<symbol, boolean>;
  if (g[LIBSIGNAL_GUARD_SYMBOL]) return;
  g[LIBSIGNAL_GUARD_SYMBOL] = true;

  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const first = typeof args[0] === 'string' ? args[0] : '';
    if (
      first === 'Failed to decrypt message with any known session...' ||
      /^Session error:\s*(?:Error:\s*Bad MAC|SessionError:|MessageCounterError:|Error:\s*Over 2000 messages|Error:\s*Key used already or never filled)/i.test(
        first
      )
    ) {
      return;
    }
    origError(...args);
  };
}

const silentLogger = {
  level: 'silent',
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  fatal: () => {},
  child: () => silentLogger,
};

function formatWaLogArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.message;
  if (arg && typeof arg === 'object') {
    const o = arg as Record<string, unknown>;
    const msg = typeof o.msg === 'string' ? o.msg : '';
    const errObj = o.err as { message?: string } | undefined;
    const errStr = errObj?.message || (typeof o.error === 'string' ? o.error : '');
    const combined = [msg, errStr].filter(Boolean).join(' ');
    if (combined) return combined;
    try {
      return JSON.stringify(arg).slice(0, 140);
    } catch {
      return '[obj]';
    }
  }
  return String(arg ?? '');
}

function createSessionWaLogger(rec: UserWaSession) {
  const pushWarnOrErr = (level: 'warn' | 'error', args: unknown[]) => {
    const msg = args.map(formatWaLogArg).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!msg) return;
    if (/pre-key|stream|sync|history|app state|transaction failed/i.test(msg) && level === 'warn') return;
    if (/transaction failed, rolling back/i.test(msg)) return;
    pushLifecycleEvent(rec, `wa-${level}: ${msg.slice(0, 140)}`);
  };
  const loggerObj = {
    level: 'warn',
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: (...args: unknown[]) => pushWarnOrErr('warn', args),
    error: (...args: unknown[]) => pushWarnOrErr('error', args),
    fatal: (...args: unknown[]) => pushWarnOrErr('error', args),
    child: () => loggerObj,
  };
  return loggerObj;
}

const userSessions = new Map<string, UserWaSession>();
const recentRawMessagesCache = new Map<string, WAMessage['message']>();

function rememberRawMessage(msg?: WAMessage | null): void {
  const id = msg?.key?.id;
  if (!id || !msg?.message) return;
  recentRawMessagesCache.set(id, msg.message);
  if (recentRawMessagesCache.size > 400) {
    const first = recentRawMessagesCache.keys().next().value;
    if (first) recentRawMessagesCache.delete(first);
  }
}

function wipeAuthFilesPreservingGroupBot(sessionDir: string): void {
  try {
    if (!fs.existsSync(sessionDir)) return;
    const entries = fs.readdirSync(sessionDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'group-bot.json' || entry.name === 'group-bot-snapshot.json') {
        continue;
      }
      const target = path.resolve(sessionDir, entry.name);
      if (target.startsWith(sessionDir + path.sep)) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    }
  } catch {
    // ignore wipe errors
  }
}

function sanitizeUid(uid: string): string {
  return String(uid || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
}

function getSafeUserSessionDir(uid: string): string {
  const safeUid = sanitizeUid(uid);
  if (!safeUid) {
    throw new Error('معرّف المستخدم غير صالح.');
  }
  fs.mkdirSync(WA_SESSIONS_ROOT, { recursive: true });
  const resolved = path.resolve(WA_SESSIONS_ROOT, safeUid);
  if (!resolved.startsWith(WA_SESSIONS_ROOT + path.sep)) {
    throw new Error('مسار جلسة غير مسموح.');
  }
  return resolved;
}

function readParsedCreds(sessionDir: string): Record<string, unknown> | null {
  try {
    const credsPath = path.join(sessionDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return null;
    const raw = fs.readFileSync(credsPath, 'utf8');
    if (!raw || raw.length < 20) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * A genuinely paired WhatsApp linked-device session ALWAYS has a WhatsApp-signed
 * `creds.account` object (`accountSignature` / `deviceSignature` / `details`) AND `creds.me.id`.
 */
function hasValidRegisteredCreds(sessionDir: string): boolean {
  const parsed = readParsedCreds(sessionDir);
  if (!parsed) return false;
  const me = parsed.me as { id?: unknown } | undefined;
  const hasMeId = typeof me?.id === 'string' && me.id.length > 4;
  const account = parsed.account as Record<string, unknown> | undefined;
  const hasSignedAccount = Boolean(
    account &&
      typeof account === 'object' &&
      (account.accountSignature || account.deviceSignature || account.details)
  );
  return hasMeId && hasSignedAccount;
}

function getOrCreateSessionRecord(uid: string, idToken?: string): UserWaSession {
  let rec = userSessions.get(uid);
  if (!rec) {
    const sessionDir = getSafeUserSessionDir(uid);
    const valid = hasValidRegisteredCreds(sessionDir);
    const parsed = valid ? readParsedCreds(sessionDir) : null;
    const me = parsed?.me as { id?: string; name?: string } | undefined;
    const phoneOnly = typeof me?.id === 'string' ? me.id.split(':')[0]?.split('@')[0] || '' : '';
    rec = {
      uid,
      sessionDir,
      sock: null,
      socketGen: 0,
      status: 'disconnected',
      qrDataUrl: null,
      pairingCode: null,
      connectedPhone: phoneOnly ? `+${phoneOnly}` : null,
      connectedName: typeof me?.name === 'string' && me.name !== '~' ? me.name : null,
      lastError: null,
      sentTotal: 0,
      reconnectTimer: null,
      reconnectAttempts: 0,
      consecutiveDeviceRemovedCount: 0,
      connectingLock: false,
      connectingStartedAt: 0,
      inFlightConnect: null,
      inFlightStartedAt: 0,
      manualDisconnect: false,
      yieldedToPeer: false,
      yieldedAt: 0,
      credsSaveQueue: Promise.resolve(),
      lastIdToken: null,
      lastIdTokenAt: 0,
      lastIdTokenExpiresAt: 0,
      lastRefreshToken: null,
      tokenRefreshInFlight: null,
      cloudBacked: false,
      cloudRevision: 0,
      lastCloudHash: null,
      lastCloudSyncAt: 0,
      cloudSyncBlockedUntilMs: 0,
      cloudSyncDueAtMs: 0,
      cloudSyncTimer: null,
      cloudSyncInFlight: null,
      cloudRestoreChecked: false,
      lastOpenAt: 0,
      phoneUnlinkedWarning: false,
      lifecycleEvents: [],
      groupDebugEvents: [],
      peerConflictCount: 0,
      lastClientActivityAt: 0,
      lastPreKeyHealAt: 0,
      needsFreshPreKeyUpload: false,
    };
    userSessions.set(uid, rec);
  }
  if (idToken) {
    rec.lastIdToken = idToken;
    rec.lastIdTokenAt = Date.now();
    rec.lastIdTokenExpiresAt = Date.now() + 55 * 60 * 1000;
  }
  return rec;
}

/**
 * Exchanges a Firebase refresh token for a fresh ID token using Firebase Secure Token API.
 * Used both by `/api/whatsapp/*` auth fallback and proactively before the 1-hour expiry in the watchdog.
 */
export async function refreshFirebaseIdToken(
  refreshToken: string
): Promise<{ idToken: string; refreshToken: string; expiresInSec: number } | null> {
  const clean = (refreshToken || '').trim();
  if (!clean || clean.length < 20 || clean.length > 4096) return null;
  const { apiKey } = getFirebaseServerConfig();
  if (!apiKey) return null;
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: clean,
    }).toString();
    const res = await fetchWithTimeout(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      },
      8000
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      id_token?: string;
      refresh_token?: string;
      expires_in?: string | number;
    };
    if (!data.id_token || typeof data.id_token !== 'string') return null;
    const expSec = Math.max(300, Math.min(86_400, Number(data.expires_in) || 3600));
    return {
      idToken: data.id_token,
      refreshToken:
        typeof data.refresh_token === 'string' && data.refresh_token.trim()
          ? data.refresh_token.trim()
          : clean,
      expiresInSec: expSec,
    };
  } catch {
    return null;
  }
}

export function updateSessionAuthTokens(
  uid: string,
  idToken?: string | null,
  refreshToken?: string | null,
  expiresInSec?: number
): void {
  if (!uid) return;
  const rec = getOrCreateSessionRecord(uid, idToken || undefined);
  if (idToken) {
    const safeExpSec = Math.max(300, Math.min(86_400, Number(expiresInSec) || 3600));
    rec.lastIdToken = idToken;
    rec.lastIdTokenAt = Date.now();
    rec.lastIdTokenExpiresAt = Date.now() + safeExpSec * 1000;
  }
  if (typeof refreshToken === 'string' && refreshToken.trim().length >= 20) {
    rec.lastRefreshToken = refreshToken.trim();
  }
}

async function ensureFreshSessionIdToken(rec: UserWaSession): Promise<string | null> {
  const now = Date.now();
  const hasValidToken =
    Boolean(rec.lastIdToken) &&
    (rec.lastIdTokenExpiresAt === 0 || now < rec.lastIdTokenExpiresAt - 5 * 60 * 1000);
  if (hasValidToken) {
    return rec.lastIdToken;
  }
  if (!rec.lastRefreshToken) {
    return rec.lastIdToken;
  }
  if (rec.tokenRefreshInFlight) {
    return rec.tokenRefreshInFlight;
  }
  rec.tokenRefreshInFlight = (async () => {
    try {
      const refreshed = await refreshFirebaseIdToken(rec.lastRefreshToken!);
      if (!refreshed) return rec.lastIdToken;
      rec.lastIdToken = refreshed.idToken;
      rec.lastRefreshToken = refreshed.refreshToken;
      rec.lastIdTokenAt = Date.now();
      rec.lastIdTokenExpiresAt = Date.now() + refreshed.expiresInSec * 1000;
      // Clear any previous auth-induced cloud sync pause immediately
      if (rec.cloudSyncBlockedUntilMs > Date.now() && rec.cloudSyncBlockedUntilMs < Date.now() + 6 * 60 * 1000) {
        rec.cloudSyncBlockedUntilMs = 0;
      }
      pushLifecycleEvent(rec, 'auth: proactively refreshed Firebase ID token');
      return rec.lastIdToken;
    } finally {
      rec.tokenRefreshInFlight = null;
    }
  })();
  return rec.tokenRefreshInFlight;
}

/**
 * Best-effort flush of all registered local WhatsApp sessions to Firestore before Cloud Run shutdown.
 * Respects quota blocks and bounds total wait time so container termination stays clean.
 */
export async function flushAllWhatsAppSessionsToCloud(maxWaitMs = 3500): Promise<void> {
  const tasks: Array<Promise<void>> = [];
  for (const rec of userSessions.values()) {
    if (rec.manualDisconnect || isWaCloudSyncBlocked(rec)) continue;
    if (!hasValidRegisteredCreds(rec.sessionDir)) continue;
    if (!rec.lastIdToken && !rec.lastRefreshToken) continue;
    if (rec.cloudSyncTimer) {
      clearTimeout(rec.cloudSyncTimer);
      rec.cloudSyncTimer = null;
      rec.cloudSyncDueAtMs = 0;
    }
    tasks.push(persistSessionToCloud(rec, true).catch(() => {}));
  }
  if (tasks.length === 0) return;
  await withTimeout(Promise.allSettled(tasks), maxWaitMs, undefined);
}

function pushLifecycleEvent(rec: UserWaSession, msg: string): void {
  const stamp = new Date().toISOString().slice(11, 23);
  rec.lifecycleEvents = [`[${stamp}] ${msg}`, ...(rec.lifecycleEvents || [])].slice(0, 40);
}

function pushGroupDebugEvent(rec: UserWaSession, msg: string): void {
  const stamp = new Date().toISOString().slice(11, 23);
  rec.groupDebugEvents = [`[${stamp}] ${msg}`, ...(rec.groupDebugEvents || [])].slice(0, 60);
  pushLifecycleEvent(rec, msg);
}

export function getBackgroundWhatsAppDebugInfo(uid: string): Record<string, unknown> | null {
  const rec = userSessions.get(uid);
  if (!rec) return null;
  const ws = (rec.sock as unknown as { ws?: { isOpen?: boolean; readyState?: number } } | null)?.ws;
  return {
    status: rec.status,
    socketGen: rec.socketGen,
    connectingLock: rec.connectingLock,
    connectingAgeMs: rec.connectingStartedAt ? Date.now() - rec.connectingStartedAt : 0,
    hasInFlight: Boolean(rec.inFlightConnect),
    hasReconnectTimer: Boolean(rec.reconnectTimer),
    reconnectAttempts: rec.reconnectAttempts,
    yieldedToPeer: rec.yieldedToPeer,
    yieldedAgeMs: rec.yieldedAt ? Date.now() - rec.yieldedAt : 0,
    peerConflictCount: rec.peerConflictCount,
    manualDisconnect: rec.manualDisconnect,
    lastError: rec.lastError,
    wsIsOpen: ws?.isOpen ?? null,
    wsReadyState: ws?.readyState ?? null,
    groupDebugEvents: rec.groupDebugEvents || [],
    lifecycleEvents: rec.lifecycleEvents || [],
  };
}

function formatStatus(rec: UserWaSession): BackgroundWaStatusPayload {
  const hasLocal = hasValidRegisteredCreds(rec.sessionDir);
  const hasSavedSession = hasLocal || rec.cloudBacked;
  const isStandbyReady =
    rec.yieldedToPeer &&
    rec.yieldedAt > 0 &&
    Date.now() - rec.yieldedAt < 35_000 &&
    hasSavedSession &&
    !rec.manualDisconnect;
  const isConnected = (rec.status === 'connected' && Boolean(rec.sock) && isSocketHealthy(rec.sock)) || isStandbyReady;
  const reconnecting =
    !rec.manualDisconnect &&
    !isStandbyReady &&
    hasSavedSession &&
    (rec.status === 'connecting' || Boolean(rec.reconnectTimer) || rec.connectingLock);
  return {
    status: isStandbyReady ? 'connected' : rec.status,
    connected: isConnected,
    qrDataUrl: rec.qrDataUrl,
    pairingCode: rec.pairingCode,
    connectedPhone: rec.connectedPhone,
    connectedName: rec.connectedName,
    lastError: isConnected ? null : rec.lastError,
    sentTotal: rec.sentTotal,
    hasSavedSession,
    cloudBacked: rec.cloudBacked,
    reconnecting,
    standby: isStandbyReady,
    phoneUnlinkedWarning: !isConnected && rec.phoneUnlinkedWarning,
  };
}

// ---------------------------------------------------------------------------
// Binary Gzipped Session Archiver + Firestore Cloud Persistence (No Admin IAM)
// ---------------------------------------------------------------------------

/**
 * Prioritize critical cryptographic identity & Signal session files FIRST so cached
 * recipient `device-list-*` files can NEVER evict `creds.json`, `pre-key-*`, or `session-*`!
 */
function getAuthFilePriority(fileName: string): number {
  if (fileName === 'creds.json' || fileName === 'group-bot.json' || fileName === 'group-bot-snapshot.json') {
    return 0;
  }
  if (
    fileName.startsWith('sender-key-') ||
    fileName.startsWith('session-') ||
    fileName.startsWith('app-state-sync-key-') ||
    fileName.startsWith('app-state-sync-version-')
  ) {
    return 1;
  }
  if (
    fileName.startsWith('identity-key-') ||
    fileName.startsWith('lid-mapping-') ||
    fileName.startsWith('tctoken-')
  ) {
    return 2;
  }
  if (fileName.startsWith('pre-key-')) {
    return 3;
  }
  if (fileName.startsWith('device-list-')) {
    return 4;
  }
  return 2;
}

function packSessionDir(sessionDir: string): { bundleGzipB64: string; fileCount: number } | null {
  try {
    if (!hasValidRegisteredCreds(sessionDir)) return null;
    const rawEntries = fs.readdirSync(sessionDir, { withFileTypes: true });
    const candidates: Array<{ name: string; fullPath: string; priority: number; mtimeMs: number }> = [];

    for (const entry of rawEntries) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (!name.endsWith('.json') || !SAFE_AUTH_FILENAME_RE.test(name)) continue;
      const fullPath = path.resolve(sessionDir, name);
      if (!fullPath.startsWith(sessionDir + path.sep)) continue;
      try {
        const stat = fs.statSync(fullPath);
        const maxFileSize = name === 'group-bot-snapshot.json' ? 1_200_000 : 150_000;
        if (stat.size <= 0 || stat.size > maxFileSize) continue;
        candidates.push({
          name,
          fullPath,
          priority: getAuthFilePriority(name),
          mtimeMs: stat.mtimeMs,
        });
      } catch {
        // skip unreadable file
      }
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.mtimeMs - a.mtimeMs;
    });

    const frames: Buffer[] = [];
    let totalRawBytes = 0;
    let includedCount = 0;
    let includedPreKeys = 0;
    const MAX_BUNDLE_PREKEYS = 180;

    for (const item of candidates) {
      if (includedCount >= MAX_BUNDLE_FILES) break;
      if (item.name.startsWith('pre-key-')) {
        if (includedPreKeys >= MAX_BUNDLE_PREKEYS) continue;
      }
      let fileBytes: Buffer;
      try {
        fileBytes = fs.readFileSync(item.fullPath);
      } catch {
        continue;
      }
      const nameBytes = Buffer.from(item.name, 'utf8');
      const frameSize = 2 + nameBytes.length + 4 + fileBytes.length;
      if (includedCount > 0 && totalRawBytes + frameSize > MAX_BUNDLE_RAW_BYTES) {
        continue;
      }
      const header = Buffer.allocUnsafe(2 + nameBytes.length + 4);
      header.writeUInt16BE(nameBytes.length, 0);
      nameBytes.copy(header, 2);
      header.writeUInt32BE(fileBytes.length, 2 + nameBytes.length);
      frames.push(header, fileBytes);
      totalRawBytes += frameSize;
      includedCount += 1;
      if (item.name.startsWith('pre-key-')) {
        includedPreKeys += 1;
      }
    }

    if (includedCount === 0) return null;

    const countBuf = Buffer.allocUnsafe(2);
    countBuf.writeUInt16BE(includedCount, 0);
    const rawArchive = Buffer.concat([BUNDLE_MAGIC, countBuf, ...frames]);
    const compressed = zlib.gzipSync(rawArchive, { level: 6 });
    const bundleGzipB64 = compressed.toString('base64');

    if (!bundleGzipB64 || bundleGzipB64.length > MAX_BUNDLE_B64_CHARS) {
      // Fallback: pack only priority <= 2 files (creds + group-bot + sender-keys + sessions), excluding device-list-*
      const coreFrames: Buffer[] = [];
      let coreCount = 0;
      let coreBytes = 0;
      for (const item of candidates) {
        if (item.priority > 2 || coreCount >= 350) continue;
        let fileBytes: Buffer;
        try {
          fileBytes = fs.readFileSync(item.fullPath);
        } catch {
          continue;
        }
        const nameBytes = Buffer.from(item.name, 'utf8');
        const frameSize = 2 + nameBytes.length + 4 + fileBytes.length;
        if (coreCount > 0 && coreBytes + frameSize > 900_000) continue;
        const header = Buffer.allocUnsafe(2 + nameBytes.length + 4);
        header.writeUInt16BE(nameBytes.length, 0);
        nameBytes.copy(header, 2);
        header.writeUInt32BE(fileBytes.length, 2 + nameBytes.length);
        coreFrames.push(header, fileBytes);
        coreBytes += frameSize;
        coreCount += 1;
      }
      if (coreCount > 0) {
        const cBuf = Buffer.allocUnsafe(2);
        cBuf.writeUInt16BE(coreCount, 0);
        const coreCompressed = zlib.gzipSync(Buffer.concat([BUNDLE_MAGIC, cBuf, ...coreFrames]), {
          level: 7,
        });
        const coreB64 = coreCompressed.toString('base64');
        if (coreB64.length <= MAX_BUNDLE_B64_CHARS) {
          return { bundleGzipB64: coreB64, fileCount: coreCount };
        }
      }

      // Ultimate minimal fallback: creds.json only
      const credsBytes = fs.readFileSync(path.join(sessionDir, 'creds.json'));
      const nameBytes = Buffer.from('creds.json', 'utf8');
      const header = Buffer.allocUnsafe(2 + nameBytes.length + 4);
      header.writeUInt16BE(nameBytes.length, 0);
      nameBytes.copy(header, 2);
      header.writeUInt32BE(credsBytes.length, 2 + nameBytes.length);
      const oneCount = Buffer.allocUnsafe(2);
      oneCount.writeUInt16BE(1, 0);
      const minimal = zlib.gzipSync(Buffer.concat([BUNDLE_MAGIC, oneCount, header, credsBytes]), {
        level: 6,
      });
      const minB64 = minimal.toString('base64');
      if (minB64.length > MAX_BUNDLE_B64_CHARS) return null;
      return { bundleGzipB64: minB64, fileCount: 1 };
    }

    return { bundleGzipB64, fileCount: includedCount };
  } catch {
    return null;
  }
}

function isSnapshotEmpty(snap: unknown): boolean {
  if (!snap || typeof snap !== 'object') return true;
  const s = snap as Record<string, unknown>;
  const parties = Array.isArray(s.partiesDirectory) ? s.partiesDirectory.length : 0;
  const products = Array.isArray(s.productsDirectory) ? s.productsDirectory.length : 0;
  const unpaid = Array.isArray(s.unpaidRecentCreditInvoices)
    ? s.unpaidRecentCreditInvoices.length
    : 0;
  const todaySummary = (s.todaySummary as Record<string, unknown> | undefined) || {};
  const salesCount = Number(todaySummary.salesCount) || 0;
  const receiptsCount = Number(todaySummary.receiptsCount) || 0;
  const totals = (s.totals as Record<string, unknown> | undefined) || {};
  const totalDebtors = Number(totals.totalDebtorsCount) || 0;
  return (
    parties === 0 &&
    products === 0 &&
    unpaid === 0 &&
    salesCount === 0 &&
    receiptsCount === 0 &&
    totalDebtors === 0
  );
}

function unpackSessionBundle(sessionDir: string, bundleGzipB64: string): boolean {
  try {
    const compressed = Buffer.from(bundleGzipB64, 'base64');
    const raw = zlib.gunzipSync(compressed);
    if (raw.length < 6 || !raw.subarray(0, 4).equals(BUNDLE_MAGIC)) {
      return false;
    }
    const count = raw.readUInt16BE(4);
    if (count < 1 || count > 600) return false;

    fs.mkdirSync(sessionDir, { recursive: true });
    let offset = 6;
    let wroteCreds = false;

    for (let i = 0; i < count; i++) {
      if (offset + 2 > raw.length) break;
      const nameLen = raw.readUInt16BE(offset);
      offset += 2;
      if (offset + nameLen + 4 > raw.length) break;
      const fileName = raw.subarray(offset, offset + nameLen).toString('utf8');
      offset += nameLen;
      const dataLen = raw.readUInt32BE(offset);
      offset += 4;
      if (offset + dataLen > raw.length) break;
      const dataBytes = raw.subarray(offset, offset + dataLen);
      offset += dataLen;

      if (!SAFE_AUTH_FILENAME_RE.test(fileName) || !fileName.endsWith('.json')) {
        continue;
      }
      const targetPath = path.resolve(sessionDir, fileName);
      if (!targetPath.startsWith(sessionDir + path.sep)) {
        continue;
      }
      if (fileName === 'group-bot-snapshot.json') {
        try {
          const incomingSnap = JSON.parse(dataBytes.toString('utf8')) as Record<string, unknown>;
          if (fs.existsSync(targetPath)) {
            const existingSnap = JSON.parse(fs.readFileSync(targetPath, 'utf8')) as Record<string, unknown>;
            if (isSnapshotEmpty(incomingSnap) && !isSnapshotEmpty(existingSnap)) {
              continue;
            }
          }
        } catch {
          continue;
        }
      }
      const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, dataBytes);
      fs.renameSync(tmpPath, targetPath);
      if (fileName === 'creds.json') wroteCreds = true;
    }

    return wroteCreds && hasValidRegisteredCreds(sessionDir);
  } catch {
    return false;
  }
}

async function restoreSessionFromCloud(
  rec: UserWaSession,
  _forceOverwrite = false
): Promise<boolean> {
  // CRITICAL: Never overwrite valid local Signal keys / creds.json with Firestore backup,
  // because Firestore daily quota limits can leave an older revision in cloud storage with
  // stale nextPreKeyId and cause WhatsApp PreKeyError / session desync!
  const localValid = hasValidRegisteredCreds(rec.sessionDir);
  if (localValid) {
    rec.cloudRestoreChecked = true;
    return true;
  }
  if (isWaCloudSyncBlocked(rec)) return false;
  const activeToken = await ensureFreshSessionIdToken(rec);
  if (!activeToken) return false;
  const baseUrl = getFirestoreDocumentsBaseUrl();
  const safeUid = sanitizeUid(rec.uid);
  if (!baseUrl || !safeUid) return false;

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/waSessions/${encodeURIComponent(safeUid)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${activeToken}`,
          Accept: 'application/json',
        },
      },
      8000
    );
    rec.cloudRestoreChecked = true;
    if (res.status === 429) {
      markWaCloudQuotaBlocked(rec, res.status);
      return false;
    }
    if (res.status === 404) {
      return false;
    }
    if (!res.ok) {
      return false;
    }
    const doc = (await res.json()) as {
      fields?: {
        bundleGzipB64?: { stringValue?: string };
        connectedPhone?: { stringValue?: string };
        connectedName?: { stringValue?: string };
        revision?: { integerValue?: string; doubleValue?: number };
      };
    };
    const b64 = doc.fields?.bundleGzipB64?.stringValue;
    if (!b64) return false;

    const cloudRev = Number(
      doc.fields?.revision?.integerValue ?? doc.fields?.revision?.doubleValue ?? 1
    );
    const ok = unpackSessionBundle(rec.sessionDir, b64);
    if (!ok) {
      return false;
    }
    groupBotStates.delete(rec.uid);
    getOrCreateGroupBotState(rec.uid);
    rec.cloudRevision = Number.isFinite(cloudRev) && cloudRev > 0 ? cloudRev : 1;
    rec.lastCloudHash = crypto.createHash('sha1').update(b64).digest('hex');
    rec.cloudBacked = true;
    if (doc.fields?.connectedPhone?.stringValue) {
      rec.connectedPhone = doc.fields.connectedPhone.stringValue;
    }
    if (doc.fields?.connectedName?.stringValue) {
      rec.connectedName = doc.fields.connectedName.stringValue;
    }
    return true;
  } catch {
    return false;
  }
}

async function persistSessionToCloud(
  rec: UserWaSession,
  forceBypassInterval = false
): Promise<void> {
  const now = Date.now();
  if (rec.manualDisconnect || isWaCloudSyncBlocked(rec, now)) return;
  if (
    !forceBypassInterval &&
    rec.cloudBacked &&
    rec.lastCloudSyncAt > 0 &&
    now - rec.lastCloudSyncAt < ROUTINE_CLOUD_SYNC_MIN_INTERVAL_MS
  ) {
    return;
  }
  const activeToken = await ensureFreshSessionIdToken(rec);
  if (!activeToken) return;
  const baseUrl = getFirestoreDocumentsBaseUrl();
  const docName = getWaSessionDocName(rec.uid);
  if (!baseUrl || !docName) return;

  // Wait briefly (max 2.5s) for any pending disk saveCreds — safe because cloud sync is NEVER chained inside credsSaveQueue!
  await withTimeout(rec.credsSaveQueue, 2500, undefined);
  if (isWaCloudSyncBlocked(rec)) return;

  // Strictly NEVER upload unregistered / half-paired creds!
  const packed = packSessionDir(rec.sessionDir);
  if (!packed) return;

  const hash = crypto
    .createHash('sha1')
    .update(packed.bundleGzipB64)
    .update('|')
    .update(rec.connectedPhone || '')
    .update('|')
    .update(rec.connectedName || '')
    .digest('hex');

  if (hash === rec.lastCloudHash && rec.cloudBacked) {
    rec.lastCloudSyncAt = Date.now();
    return;
  }

  const nextRevision = Math.max(1, (rec.cloudRevision || 0) + 1);
  const fields: Record<string, { stringValue?: string; integerValue?: string }> = {
    ownerId: { stringValue: rec.uid },
    bundleGzipB64: { stringValue: packed.bundleGzipB64 },
    fileCount: { integerValue: String(packed.fileCount) },
    revision: { integerValue: String(nextRevision) },
  };
  if (rec.connectedPhone) {
    fields.connectedPhone = { stringValue: rec.connectedPhone.slice(0, 40) };
  }
  if (rec.connectedName) {
    fields.connectedName = { stringValue: rec.connectedName.slice(0, 120) };
  }

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}:commit`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docName,
                fields,
              },
              updateTransforms: [
                {
                  fieldPath: 'updatedAt',
                  setToServerValue: 'REQUEST_TIME',
                },
              ],
            },
          ],
        }),
      },
      9000
    );
    if (res.ok) {
      rec.cloudRevision = nextRevision;
      rec.lastCloudHash = hash;
      rec.cloudBacked = true;
      rec.lastCloudSyncAt = Date.now();
      rec.cloudSyncBlockedUntilMs = 0;
    } else {
      const errBody = await res.text().catch(() => '');
      const isQuotaError =
        res.status === 429 ||
        errBody.includes('RESOURCE_EXHAUSTED') ||
        errBody.includes('resource-exhausted') ||
        errBody.includes('Quota limit exceeded');
      if (isQuotaError) {
        markWaCloudQuotaBlocked(rec, res.status, errBody);
      } else if (res.status === 401 || res.status === 403) {
        rec.cloudSyncBlockedUntilMs = Date.now() + 5 * 60 * 1000;
      } else {
        rec.cloudSyncBlockedUntilMs = Date.now() + 2 * 60 * 1000;
        console.warn('[AMH WA Cloud Sync] Temporary error:', res.status);
      }
    }
  } catch (err) {
    rec.cloudSyncBlockedUntilMs = Date.now() + 60_000;
    console.warn('[AMH WA Cloud Sync] Network error:', err instanceof Error ? err.message : 'unknown');
  }
}

function scheduleCloudSessionSync(rec: UserWaSession, delayMs = 1500): void {
  const now = Date.now();
  if (rec.manualDisconnect || !rec.lastIdToken || isWaCloudSyncBlocked(rec, now)) {
    if (rec.cloudSyncTimer) {
      clearTimeout(rec.cloudSyncTimer);
      rec.cloudSyncTimer = null;
      rec.cloudSyncDueAtMs = 0;
    }
    return;
  }
  if (!hasValidRegisteredCreds(rec.sessionDir)) return;

  // Enforce at least 15 minutes between routine backups once initial pairing is backed up
  // so Signal key ratchets never burn Firestore daily write quota.
  let effectiveDelayMs = Math.max(200, delayMs);
  if (rec.cloudBacked && rec.lastCloudSyncAt > 0) {
    const elapsed = Math.max(0, now - rec.lastCloudSyncAt);
    const remaining = Math.max(0, ROUTINE_CLOUD_SYNC_MIN_INTERVAL_MS - elapsed);
    if (remaining > effectiveDelayMs) {
      effectiveDelayMs = remaining;
    }
  }

  const desiredDueAt = now + effectiveDelayMs;
  if (rec.cloudSyncTimer && rec.cloudSyncDueAtMs > 0 && rec.cloudSyncDueAtMs <= desiredDueAt + 500) {
    return;
  }
  if (rec.cloudSyncTimer) {
    clearTimeout(rec.cloudSyncTimer);
    rec.cloudSyncTimer = null;
  }

  rec.cloudSyncDueAtMs = desiredDueAt;
  rec.cloudSyncTimer = setTimeout(() => {
    rec.cloudSyncTimer = null;
    rec.cloudSyncDueAtMs = 0;
    if (rec.manualDisconnect || isWaCloudSyncBlocked(rec)) return;
    const run = async () => {
      await persistSessionToCloud(rec);
    };
    rec.cloudSyncInFlight = (rec.cloudSyncInFlight || Promise.resolve())
      .then(run)
      .catch(() => {});
  }, effectiveDelayMs);
}

async function deleteSessionFromCloud(rec: UserWaSession): Promise<void> {
  if (rec.cloudSyncTimer) {
    clearTimeout(rec.cloudSyncTimer);
    rec.cloudSyncTimer = null;
  }
  rec.cloudSyncDueAtMs = 0;
  rec.cloudBacked = false;
  rec.lastCloudHash = null;
  rec.cloudRevision = 0;

  if (isWaCloudSyncBlocked(rec)) return;
  const activeToken = await ensureFreshSessionIdToken(rec);
  if (!activeToken) return;
  const baseUrl = getFirestoreDocumentsBaseUrl();
  const safeUid = sanitizeUid(rec.uid);
  if (!baseUrl || !safeUid) return;

  try {
    await fetchWithTimeout(
      `${baseUrl}/waSessions/${encodeURIComponent(safeUid)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${activeToken}`,
        },
      },
      8000
    );
  } catch {
    // ignore cloud delete error
  }
}

// ---------------------------------------------------------------------------
// Socket Lifecycle & Baileys Version Helper
// ---------------------------------------------------------------------------

async function getBaileysVersionCached(): Promise<[number, number, number]> {
  const now = Date.now();
  if (cachedWaVersion && now - cachedWaVersion.fetchedAt < 6 * 60 * 60 * 1000) {
    return cachedWaVersion.version;
  }
  try {
    const waWeb = await withTimeout(fetchLatestWaWebVersion(), 3500, null);
    if (waWeb && waWeb.isLatest !== false && Array.isArray(waWeb.version) && waWeb.version.length === 3) {
      cachedWaVersion = { version: waWeb.version, fetchedAt: now };
      return waWeb.version;
    }
  } catch {
    // try fallback source below
  }
  try {
    const latest = await withTimeout(fetchLatestBaileysVersion(), 3500, null);
    if (latest && latest.isLatest === true && Array.isArray(latest.version) && latest.version.length === 3) {
      cachedWaVersion = { version: latest.version, fetchedAt: now };
      return latest.version;
    }
  } catch {
    // fall back below
  }
  return cachedWaVersion?.version || FALLBACK_WA_VERSION;
}

function cleanupSocket(rec: UserWaSession) {
  if (rec.reconnectTimer) {
    clearTimeout(rec.reconnectTimer);
    rec.reconnectTimer = null;
  }
  if (rec.sock) {
    const oldSock = rec.sock;
    rec.sock = null;
    try {
      oldSock.ev.removeAllListeners('connection.update');
      oldSock.ev.removeAllListeners('creds.update');
      oldSock.ev.removeAllListeners('messages.upsert');
      oldSock.ev.removeAllListeners('messages.update');
      oldSock.ev.removeAllListeners('groups.update');
      oldSock.ev.removeAllListeners('group-participants.update');
      oldSock.end(undefined);
    } catch {
      // ignore socket cleanup errors
    }
  }
}

function isSocketHealthy(sock: WASocket | null): boolean {
  if (!sock) return false;
  try {
    const ws = (sock as unknown as { ws?: { isOpen?: boolean; readyState?: number } }).ws;
    if (!ws) return true;
    if (typeof ws.isOpen === 'boolean') return ws.isOpen;
    if (typeof ws.readyState === 'number') return ws.readyState === 1;
    return true;
  } catch {
    return true;
  }
}

function scheduleAutoReconnect(rec: UserWaSession, delayMs: number): void {
  if (rec.manualDisconnect || rec.yieldedToPeer) return;
  if (rec.reconnectTimer) {
    clearTimeout(rec.reconnectTimer);
    rec.reconnectTimer = null;
  }
  rec.status = 'connecting';
  rec.connectingStartedAt = Date.now();
  rec.reconnectTimer = setTimeout(() => {
    rec.reconnectTimer = null;
    if (rec.manualDisconnect || rec.yieldedToPeer) return;
    void connectBackgroundWhatsApp(rec.uid, {}, rec.lastIdToken || undefined).catch(() => {});
  }, delayMs);
}

function forceResetHungConnect(rec: UserWaSession): void {
  pushLifecycleEvent(rec, `forceResetHungConnect gen=${rec.socketGen} prevStatus=${rec.status}`);
  rec.socketGen += 1;
  cleanupSocket(rec);
  rec.connectingLock = false;
  rec.connectingStartedAt = 0;
  rec.inFlightConnect = null;
  rec.inFlightStartedAt = 0;
  rec.status = 'disconnected';
}

const SERVER_KNOWN_COUNTRY_CODES = [
  '967', '966', '971', '965', '968', '974', '973', '962', '963', '964', '961',
  '249', '212', '213', '216', '218', '20', '90', '44', '49', '33', '86', '91', '1',
];

function cleanPhoneInputAscii(raw: string): string {
  return String(raw || '')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function sanitizeWhatsAppPhoneDigits(raw: string, defaultCountryCode = '967'): string {
  const cleaned = cleanPhoneInputAscii(raw).replace(/[^\d+]/g, '').trim();
  const cc = cleanPhoneInputAscii(defaultCountryCode).replace(/\D/g, '') || '967';
  if (!cleaned) return '';

  let digits = '';
  if (cleaned.startsWith('+')) {
    digits = cleaned.slice(1).replace(/\D/g, '');
  } else if (cleaned.startsWith('00')) {
    digits = cleaned.slice(2).replace(/\D/g, '');
  } else {
    const rawDigits = cleaned.replace(/\D/g, '');
    if (!rawDigits) return '';
    if (rawDigits.startsWith('0')) {
      digits = `${cc}${rawDigits.replace(/^0+/, '')}`;
    } else if (rawDigits.startsWith(cc) && rawDigits.length >= cc.length + 7) {
      digits = rawDigits;
    } else if (
      rawDigits.length >= 11 &&
      SERVER_KNOWN_COUNTRY_CODES.some((p) => rawDigits.startsWith(p))
    ) {
      digits = rawDigits;
    } else if (rawDigits.length <= 10) {
      digits = `${cc}${rawDigits}`;
    } else {
      digits = rawDigits;
    }
  }

  for (const prefix of SERVER_KNOWN_COUNTRY_CODES) {
    if (digits.startsWith(`${prefix}0`) && digits.length > prefix.length + 7) {
      digits = `${prefix}${digits.slice(prefix.length + 1).replace(/^0+/, '')}`;
      break;
    }
  }
  return digits;
}

export function isValidWhatsAppDigits(digits: string): boolean {
  return /^\d{8,15}$/.test(digits);
}

const resolvedJidCache = new Map<string, { jid: string; cachedAt: number }>();
const JID_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

async function resolveWhatsAppTargetJid(
  sock: WASocket,
  digits: string,
  forceFresh = false
): Promise<string> {
  const candidates = new Set<string>([digits]);
  for (const prefix of SERVER_KNOWN_COUNTRY_CODES) {
    if (digits.startsWith(`${prefix}0`) && digits.length > prefix.length + 7) {
      candidates.add(`${prefix}${digits.slice(prefix.length + 1).replace(/^0+/, '')}`);
    }
  }
  const primaryDigits = Array.from(candidates)[0];
  const fallbackJid = `${primaryDigits}@s.whatsapp.net`;

  if (!forceFresh) {
    const cached = resolvedJidCache.get(primaryDigits);
    if (cached && Date.now() - cached.cachedAt < JID_CACHE_TTL_MS) {
      return cached.jid;
    }
  }

  try {
    const jidQueries = Array.from(candidates).map((d) => `${d}@s.whatsapp.net`);
    const lookup = await withTimeout(sock.onWhatsApp(...jidQueries), 3500, undefined);
    if (Array.isArray(lookup)) {
      const hit = lookup.find((entry) => entry && entry.exists && entry.jid);
      if (hit?.jid) {
        resolvedJidCache.set(primaryDigits, { jid: hit.jid, cachedAt: Date.now() });
        return hit.jid;
      }
    }
    const bareLookup = await withTimeout(sock.onWhatsApp(...Array.from(candidates)), 3000, undefined);
    if (Array.isArray(bareLookup)) {
      const bareHit = bareLookup.find((entry) => entry && entry.exists && entry.jid);
      if (bareHit?.jid) {
        resolvedJidCache.set(primaryDigits, { jid: bareHit.jid, cachedAt: Date.now() });
        return bareHit.jid;
      }
    }
  } catch {
    // Do not block sending on transient onWhatsApp query errors or false negatives
  }
  return fallbackJid;
}

async function waitForSessionState(
  rec: UserWaSession,
  maxWaitMs: number,
  stopOnAuthChallenge: boolean,
  waitForPairingCode = false
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    if ((rec.status === 'connected' && rec.sock && isSocketHealthy(rec.sock)) || rec.yieldedToPeer) {
      return;
    }
    if (rec.lastError && !rec.reconnectTimer && !hasValidRegisteredCreds(rec.sessionDir)) return;
    if (stopOnAuthChallenge) {
      if (waitForPairingCode) {
        if (rec.pairingCode) return;
      } else if (rec.qrDataUrl || rec.pairingCode) {
        return;
      }
    }
    if (rec.status === 'disconnected' && !rec.connectingLock && !rec.reconnectTimer) return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

// ---------------------------------------------------------------------------
// Active Health Watchdog (Self-Heals Zombie & Stuck Connecting Sockets Forever)
// ---------------------------------------------------------------------------

let watchdogStarted = false;
function ensureSessionWatchdog(): void {
  if (watchdogStarted) return;
  watchdogStarted = true;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const rec of userSessions.values()) {
      if (rec.manualDisconnect) continue;
      const hasSaved = hasValidRegisteredCreds(rec.sessionDir);

      // If Group Bot is enabled AND this server recently had active client traffic (or hasn't looped yet),
      // reclaim yieldedToPeer after a progressive cooldown without causing an infinite 440 fight loop
      // between idle Cloud Run instances.
      if (rec.yieldedToPeer) {
        const botState = getOrCreateGroupBotState(rec.uid);
        const cooldownMs = Math.min(180_000, 25_000 * Math.max(1, rec.peerConflictCount));
        const hasRecentClientHere =
          rec.peerConflictCount === 0 ||
          (rec.lastClientActivityAt > 0 && now - rec.lastClientActivityAt < 240_000);
        if (
          hasSaved &&
          botState?.enabled !== false &&
          hasRecentClientHere &&
          rec.yieldedAt > 0 &&
          now - rec.yieldedAt > cooldownMs
        ) {
          rec.yieldedToPeer = false;
          rec.yieldedAt = 0;
          pushLifecycleEvent(
            rec,
            `watchdog: reclaim yieldedToPeer (conflicts=${rec.peerConflictCount})`
          );
          scheduleAutoReconnect(rec, 1200);
        }
        continue;
      }

      // 1. Recover hung inFlightConnect promises (>25s)
      if (rec.inFlightConnect && rec.inFlightStartedAt > 0 && now - rec.inFlightStartedAt > 25_000) {
        pushLifecycleEvent(rec, 'watchdog: recover hung inFlightConnect (>25s)');
        forceResetHungConnect(rec);
        if (hasSaved) {
          scheduleAutoReconnect(rec, 1500);
        }
        continue;
      }

      // 2. Verify connected socket health & keep cloud keys freshly backed up
      if (rec.status === 'connected') {
        if (!isSocketHealthy(rec.sock)) {
          pushLifecycleEvent(rec, 'watchdog: connected socket unhealthy -> reconnecting');
          rec.status = 'connecting';
          cleanupSocket(rec);
          scheduleAutoReconnect(rec, 1500);
          continue;
        }
        // Proactively renew Firebase ID token ~10 minutes before the 1-hour expiry
        if (
          rec.lastRefreshToken &&
          rec.lastIdTokenExpiresAt > 0 &&
          now >= rec.lastIdTokenExpiresAt - 10 * 60 * 1000
        ) {
          void ensureFreshSessionIdToken(rec);
        }
        if (
          (rec.lastIdToken || rec.lastRefreshToken) &&
          !isWaCloudSyncBlocked(rec, now) &&
          (!rec.cloudBacked || now - rec.lastCloudSyncAt >= ROUTINE_CLOUD_SYNC_MIN_INTERVAL_MS)
        ) {
          scheduleCloudSessionSync(rec, 200);
        }
        continue;
      }

      // 3. Recover stuck 'connecting' state (>28s without open/close/reconnectTimer)
      if (
        rec.status === 'connecting' &&
        hasSaved &&
        !rec.reconnectTimer &&
        rec.connectingStartedAt > 0 &&
        now - rec.connectingStartedAt > 28_000
      ) {
        pushLifecycleEvent(rec, 'watchdog: recover stuck connecting (>28s)');
        forceResetHungConnect(rec);
        scheduleAutoReconnect(rec, 1500);
        continue;
      }

      // 4. Auto-revive any saved session that fell back to disconnected
      if (
        rec.status === 'disconnected' &&
        !rec.connectingLock &&
        !rec.reconnectTimer &&
        hasSaved
      ) {
        const delay = rec.consecutiveDeviceRemovedCount >= 3 ? 60_000 : 2000;
        scheduleAutoReconnect(rec, delay);
      }
    }
  }, 20_000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

/**
 * Automatically reconnects any previously linked WhatsApp sessions stored on disk
 * when the server starts, so silent background sending is immediately ready.
 */
export function prewarmSavedWhatsAppSessions(): void {
  installLibsignalNoiseGuard();
  ensureSessionWatchdog();
  try {
    if (!fs.existsSync(WA_SESSIONS_ROOT)) return;
    const entries = fs.readdirSync(WA_SESSIONS_ROOT, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const uid = sanitizeUid(entry.name);
      if (!uid) continue;
      const sessionDir = path.resolve(WA_SESSIONS_ROOT, uid);
      getOrCreateGroupBotState(uid);
      if (hasValidRegisteredCreds(sessionDir)) {
        void connectBackgroundWhatsApp(uid, {}).catch(() => {});
      }
    }
  } catch {
    // ignore startup prewarm errors
  }
}

/**
 * Returns the user's current WhatsApp background connection status.
 * Transparently restores the session from Cloud Firestore if local container disk was wiped,
 * auto-recovers hung sockets, and reclaims the socket when the active client has Group Bot enabled.
 */
export async function getBackgroundWhatsAppStatus(
  uid: string,
  idToken?: string
): Promise<BackgroundWaStatusPayload> {
  ensureSessionWatchdog();
  const rec = getOrCreateSessionRecord(uid, idToken);
  const now = Date.now();
  if (idToken) {
    rec.lastClientActivityAt = now;
  }

  // Self-heal any hung connecting state immediately on status probe
  if (
    !rec.manualDisconnect &&
    hasValidRegisteredCreds(rec.sessionDir) &&
    ((rec.inFlightConnect && rec.inFlightStartedAt > 0 && now - rec.inFlightStartedAt > 25_000) ||
      (rec.status === 'connecting' &&
        !rec.reconnectTimer &&
        rec.connectingStartedAt > 0 &&
        now - rec.connectingStartedAt > 25_000))
  ) {
    forceResetHungConnect(rec);
  }

  // If yielded to a peer instance, stay in standby during the progressive cooldown;
  // after cooldown, if the user's browser is actively polling THIS server and Group Bot is enabled,
  // reclaim the live socket so Group Bot listener runs on the active server!
  if (rec.yieldedToPeer && !rec.manualDisconnect && (hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked)) {
    const botState = getOrCreateGroupBotState(uid);
    const reclaimCooldownMs = Math.min(180_000, 25_000 * Math.max(1, rec.peerConflictCount));
    if (!botState.enabled || (rec.yieldedAt > 0 && now - rec.yieldedAt < reclaimCooldownMs)) {
      return formatStatus(rec);
    }
    rec.yieldedToPeer = false;
    rec.yieldedAt = 0;
  }

  if (rec.status === 'connected' && rec.sock && isSocketHealthy(rec.sock)) {
    if (
      rec.lastIdToken &&
      !isWaCloudSyncBlocked(rec, now) &&
      (!rec.cloudBacked || now - rec.lastCloudSyncAt >= ROUTINE_CLOUD_SYNC_MIN_INTERVAL_MS)
    ) {
      scheduleCloudSessionSync(rec, 500);
    }
    return formatStatus(rec);
  }

  if (rec.status === 'connected' && !isSocketHealthy(rec.sock)) {
    rec.status = 'connecting';
    cleanupSocket(rec);
    void connectBackgroundWhatsApp(uid, {}, idToken).catch(() => {});
    await waitForSessionState(rec, 2500, false);
    return formatStatus(rec);
  }

  if (
    !rec.manualDisconnect &&
    !hasValidRegisteredCreds(rec.sessionDir) &&
    rec.lastIdToken &&
    (!rec.cloudRestoreChecked || rec.status === 'disconnected')
  ) {
    const restored = await restoreSessionFromCloud(rec, false);
    if (restored) {
      rec.consecutiveDeviceRemovedCount = 0;
      rec.phoneUnlinkedWarning = false;
      rec.yieldedToPeer = false;
      rec.yieldedAt = 0;
      rec.lastError = null;
      void connectBackgroundWhatsApp(uid, {}, idToken).catch(() => {});
      await waitForSessionState(rec, 3500, false);
      return formatStatus(rec);
    }
  }

  if (
    rec.status === 'disconnected' &&
    !rec.connectingLock &&
    !rec.manualDisconnect &&
    !rec.reconnectTimer &&
    hasValidRegisteredCreds(rec.sessionDir)
  ) {
    void connectBackgroundWhatsApp(uid, {}, idToken).catch(() => {});
    await waitForSessionState(rec, 2500, false);
  } else if (rec.status === 'connecting' && hasValidRegisteredCreds(rec.sessionDir)) {
    await waitForSessionState(rec, 1500, false);
  }

  return formatStatus(rec);
}

/**
 * Connects or initiates QR / 8-digit Pairing Code linking for the authenticated user.
 * NEVER wipes valid registered credentials unless `options.reset === true` is explicitly requested!
 */
export async function connectBackgroundWhatsApp(
  uid: string,
  options: { pairingPhone?: string; reset?: boolean; forceQr?: boolean } = {},
  idToken?: string
): Promise<BackgroundWaStatusPayload> {
  installLibsignalNoiseGuard();
  ensureSessionWatchdog();
  const rec = getOrCreateSessionRecord(uid, idToken);
  if (idToken) {
    rec.lastClientActivityAt = Date.now();
  }

  const pairingDigits = options.pairingPhone
    ? sanitizeWhatsAppPhoneDigits(options.pairingPhone)
    : '';
  if (options.pairingPhone && !isValidWhatsAppDigits(pairingDigits)) {
    rec.lastError = 'يرجى إدخال رقم واتساب دولي صحيح مع مفتاح الدولة (مثال: 967771418679).';
    return formatStatus(rec);
  }

  // First check if a valid saved session already exists locally or in cloud
  const hadValidLocalBefore = hasValidRegisteredCreds(rec.sessionDir);
  if (!options.reset && !hadValidLocalBefore && rec.lastIdToken && !pairingDigits && !options.forceQr) {
    await restoreSessionFromCloud(rec, false);
  }
  const hasSavedLocal = hasValidRegisteredCreds(rec.sessionDir);

  // CRITICAL PROTECTION:
  // NEVER wipe valid registered credentials unless the user EXPLICITLY passed `reset: true`!
  // If a saved session exists and reset !== true, we ALWAYS resume the saved session instead of wiping it.
  const shouldWipeForFreshLink = Boolean(
    options.reset || (!hasSavedLocal && (options.forceQr || pairingDigits))
  );

  // If already healthy & connected and user didn't explicitly ask to reset, return immediately
  if (!shouldWipeForFreshLink && rec.status === 'connected' && rec.sock && isSocketHealthy(rec.sock)) {
    return formatStatus(rec);
  }

  // Do NOT silently swallow a pairing/QR request when saved credentials still exist without reset
  if (!shouldWipeForFreshLink && hasSavedLocal && (pairingDigits || options.forceQr)) {
    rec.lastError =
      'توجد جلسة واتساب محفوظة حالياً على الخادم. لتوليد رمز ربط جديد اضغط «فصل الربط يدوياً» أو «بدء ربط جديد وتوليد رمز».';
    return formatStatus(rec);
  }

  // Recover stale inFlightConnect (>20s) instead of waiting forever
  if (rec.inFlightConnect && rec.inFlightStartedAt > 0 && Date.now() - rec.inFlightStartedAt > 20_000) {
    forceResetHungConnect(rec);
  }

  if (!shouldWipeForFreshLink && rec.inFlightConnect) {
    await withTimeout(rec.inFlightConnect, 12_000, formatStatus(rec));
    return formatStatus(rec);
  }

  // Re-acquiring from standby or explicitly reconnecting clears yieldedToPeer & manualDisconnect
  rec.yieldedToPeer = false;
  rec.yieldedAt = 0;
  rec.manualDisconnect = false;

  if (shouldWipeForFreshLink) {
    rec.socketGen += 1;
    cleanupSocket(rec);
    await withTimeout(rec.credsSaveQueue, 2500, undefined);
    wipeAuthFilesPreservingGroupBot(rec.sessionDir);
    if (options.reset) {
      await deleteSessionFromCloud(rec);
    } else {
      rec.cloudBacked = false;
    }
    rec.status = 'disconnected';
    rec.qrDataUrl = null;
    rec.pairingCode = null;
    rec.connectedPhone = null;
    rec.connectedName = null;
    rec.lastError = null;
    rec.connectingLock = false;
    rec.connectingStartedAt = 0;
    rec.reconnectAttempts = 0;
    rec.consecutiveDeviceRemovedCount = 0;
    rec.phoneUnlinkedWarning = false;
    rec.cloudRestoreChecked = true;
  } else if (!hasValidRegisteredCreds(rec.sessionDir)) {
    // Only wipe half-baked/unpaired local creds (NO WhatsApp accountSignature) before starting fresh pairing
    wipeAuthFilesPreservingGroupBot(rec.sessionDir);
  }

  // Effective pairing digits only apply when we are actually linking a fresh unregistered session
  const activePairingDigits = hasValidRegisteredCreds(rec.sessionDir) ? '' : pairingDigits;

  const runConnect = async (): Promise<BackgroundWaStatusPayload> => {
    rec.connectingLock = true;
    rec.connectingStartedAt = Date.now();
    rec.manualDisconnect = false;
    rec.lastError = null;
    if (!hasValidRegisteredCreds(rec.sessionDir)) {
      rec.qrDataUrl = null;
      rec.pairingCode = null;
    }
    rec.status = 'connecting';

    const myGen = ++rec.socketGen;
    pushLifecycleEvent(
      rec,
      `runConnect start gen=${myGen} savedCreds=${hasValidRegisteredCreds(rec.sessionDir)} pairing=${Boolean(activePairingDigits)}`
    );
    cleanupSocket(rec);

    await withTimeout(rec.credsSaveQueue, 2500, undefined);

    fs.mkdirSync(rec.sessionDir, { recursive: true });

    // Repair pre-key ID watermark BEFORE Baileys loads creds.json so existing pre-keys
    // on disk are NEVER overwritten with lower IDs, and ensure accountSyncCounter >= 1 so
    // Baileys never stalls live incoming messages in a 20s initial-history buffer!
    try {
      const credsPath = path.join(rec.sessionDir, 'creds.json');
      if (fs.existsSync(credsPath)) {
        const rawCreds = JSON.parse(fs.readFileSync(credsPath, 'utf8')) as Record<string, unknown>;
        const files = fs.readdirSync(rec.sessionDir);
        let maxPreKeyId = 0;
        for (const f of files) {
          if (f.startsWith('pre-key-') && f.endsWith('.json')) {
            const idNum = Number(f.slice(8, -5));
            if (Number.isInteger(idNum) && idNum > maxPreKeyId) maxPreKeyId = idNum;
          }
        }
        let dirty = false;
        const currNext = Number(rawCreds.nextPreKeyId) || 1;
        const currUnuploaded = Number(rawCreds.firstUnuploadedPreKeyId) || 1;
        if (maxPreKeyId > 0 && (currNext <= maxPreKeyId || currUnuploaded <= maxPreKeyId)) {
          rawCreds.nextPreKeyId = maxPreKeyId + 1;
          rawCreds.firstUnuploadedPreKeyId = maxPreKeyId + 1;
          rec.needsFreshPreKeyUpload = true;
          dirty = true;
          pushLifecycleEvent(
            rec,
            `repaired preKey watermark ${currNext}->${maxPreKeyId + 1}`
          );
        }
        if ((Number(rawCreds.accountSyncCounter) || 0) < 1 && rawCreds.me) {
          rawCreds.accountSyncCounter = 1;
          dirty = true;
        }
        if (dirty) {
          const tmp = `${credsPath}.tmp-${process.pid}-${Date.now()}`;
          fs.writeFileSync(tmp, JSON.stringify(rawCreds), 'utf8');
          fs.renameSync(tmp, credsPath);
        }
      }
    } catch {
      // non-fatal pre-boot repair
    }

    try {
      const { state, saveCreds } = await useMultiFileAuthState(rec.sessionDir);
      const version = await getBaileysVersionCached();
      pushLifecycleEvent(rec, `resolved waVersion=${version.join('.')} gen=${myGen}`);

      if (rec.socketGen !== myGen || rec.manualDisconnect) {
        return formatStatus(rec);
      }

      // Wrap Signal keys with Baileys cacheable store + automatic Cloud Firestore backup on key rotation.
      // CRITICAL: Never delete pre-key files when libsignal calls removePreKey ({ 'pre-key': { [id]: null } }),
      // so repeated pkmsg envelopes (e.g. group senderKeyDistributionMessage before a 1-to-1 reply or after
      // session counter recovery) can always re-derive the X3DH session from the same preKeyId!
      const sanitizeSignalKeySetData = (
        data: Parameters<SignalKeyStore['set']>[0]
      ): Parameters<SignalKeyStore['set']>[0] => {
        if (!data || !data['pre-key']) return data;
        const preKeyMap = data['pre-key'];
        const filteredPreKeys: Record<string, (typeof preKeyMap)[string]> = {};
        let hasNonNull = false;
        for (const [k, v] of Object.entries(preKeyMap)) {
          if (v !== null && v !== undefined) {
            filteredPreKeys[k] = v;
            hasNonNull = true;
          }
        }
        const clone = { ...data };
        if (hasNonNull) {
          clone['pre-key'] = filteredPreKeys;
        } else {
          delete clone['pre-key'];
        }
        return clone;
      };

      const keysWithCloudHook: SignalKeyStore = {
        get: (type, ids) => state.keys.get(type, ids),
        set: async (data) => {
          const safeData = sanitizeSignalKeySetData(data);
          if (Object.keys(safeData).length > 0) {
            await state.keys.set(safeData);
          }
          if (rec.socketGen === myGen && hasValidRegisteredCreds(rec.sessionDir)) {
            scheduleCloudSessionSync(rec, 2500);
          }
        },
      };
      const rawCachedKeys = makeCacheableSignalKeyStore(
        keysWithCloudHook,
        silentLogger as unknown as Parameters<typeof makeCacheableSignalKeyStore>[1]
      );
      const cachedKeys: SignalKeyStore = {
        get: (type, ids) => rawCachedKeys.get(type, ids),
        set: (data) => rawCachedKeys.set(sanitizeSignalKeySetData(data)),
        ...(typeof rawCachedKeys.clear === 'function' ? { clear: () => rawCachedKeys.clear!() } : {}),
      };

      const sessionWaLogger = createSessionWaLogger(rec);
      const sock = makeWASocket({
        version,
        auth: {
          creds: state.creds,
          keys: cachedKeys,
        },
        printQRInTerminal: false,
        logger: sessionWaLogger as unknown as Parameters<typeof makeWASocket>[0]['logger'],
        browser: Browsers.macOS('Chrome'),
        syncFullHistory: false,
        // Never block live incoming messages in Baileys' 20-30s AwaitingInitialSync buffer!
        shouldSyncHistoryMessage: () => false,
        enableAutoSessionRecreation: true,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 45_000,
        defaultQueryTimeoutMs: 45_000,
        keepAliveIntervalMs: 20_000,
        retryRequestDelayMs: 350,
        cachedGroupMetadata: async (jid) => getCachedGroupMeta(rec.uid, jid),
        getMessage: async (key) => (key?.id ? recentRawMessagesCache.get(key.id) || undefined : undefined),
      });

      // Self-heal Signal 1-to-1 and group sender-key counter desyncs ("Key used already or never filled", "Bad MAC").
      // In Baileys v7:
      // 1) storage.loadSession maps PN -> LID via resolveLIDSignalAddress, whereas libsignalRepository.deleteSession
      //    only converts raw jids without resolving PN<->LID! So deleting a broken PN or LID session leaves the
      //    actual corrupted session file intact, causing repeating Bad MAC failures.
      // 2) If decryptMessage throws "Key used already or never filled", messages-recv drops it without sending a retry
      //    receipt unless normalized.
      const sigRepo = (sock as unknown as {
        signalRepository?: {
          decryptMessage?: (params: { jid: string; type: 'pkmsg' | 'msg'; ciphertext: Uint8Array }) => Promise<Uint8Array>;
          decryptGroupMessage?: (params: { group: string; authorJid: string; msg: Uint8Array }) => Promise<Uint8Array>;
          deleteSession?: (jids: string[]) => Promise<unknown>;
          jidToSignalProtocolAddress?: (jid: string) => string;
          lidMapping?: {
            getLIDForPN?: (pn: string) => Promise<string | null>;
            getPNForLID?: (lid: string) => Promise<string | null>;
          };
        };
      }).signalRepository;

      const expandPnAndLidJids = async (jids: string[]): Promise<string[]> => {
        const expanded = new Set<string>();
        const lidStore = sigRepo?.lidMapping;
        for (const rawJid of jids) {
          if (!rawJid) continue;
          expanded.add(rawJid);
          try {
            if (lidStore?.getLIDForPN && (rawJid.includes('@s.whatsapp.net') || rawJid.includes('@hosted'))) {
              const lid = await lidStore.getLIDForPN(rawJid);
              if (lid) expanded.add(lid);
            }
            if (lidStore?.getPNForLID && rawJid.includes('@lid')) {
              const pn = await lidStore.getPNForLID(rawJid);
              if (pn) expanded.add(pn);
            }
          } catch {
            // ignore lid lookup failure
          }
        }
        return Array.from(expanded);
      };

      const origDeleteSession =
        sigRepo && typeof sigRepo.deleteSession === 'function'
          ? sigRepo.deleteSession.bind(sigRepo)
          : null;

      const purgeAllMatchingSignalSessions = async (jids: string[]): Promise<void> => {
        if (!jids.length) return;
        const allJids = await expandPnAndLidJids(jids);
        if (origDeleteSession) {
          try {
            await origDeleteSession(allJids);
          } catch {
            // ignore
          }
        }
        if (typeof sigRepo?.jidToSignalProtocolAddress === 'function') {
          const sessionNullMap: Record<string, null> = {};
          for (const j of allJids) {
            try {
              const addr = sigRepo.jidToSignalProtocolAddress(j);
              if (addr) sessionNullMap[addr] = null;
            } catch {
              // skip invalid jid
            }
          }
          if (Object.keys(sessionNullMap).length > 0) {
            try {
              await cachedKeys.set({ session: sessionNullMap });
            } catch {
              // ignore
            }
          }
        }
      };

      if (sigRepo && origDeleteSession) {
        sigRepo.deleteSession = async (jids: string[]) => purgeAllMatchingSignalSessions(jids);
      }

      if (sigRepo && typeof sigRepo.decryptMessage === 'function') {
        const origDecryptMessage = sigRepo.decryptMessage.bind(sigRepo);
        sigRepo.decryptMessage = async (params) => {
          try {
            return await origDecryptMessage(params);
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);

            // Invalid PreKey ID means the sender used an old/evicted preKeyId from WhatsApp servers.
            // NEVER delete an existing working 1:1 session! Instead upload fresh pre-keys so future
            // X3DH handshakes and retries use valid keys that exist locally.
            if (errMsg.includes('Invalid PreKey ID')) {
              const nowMs = Date.now();
              if (nowMs - rec.lastPreKeyHealAt > 120_000) {
                rec.lastPreKeyHealAt = nowMs;
                const uploader = (sock as unknown as { uploadPreKeys?: (c?: number) => Promise<void> }).uploadPreKeys;
                if (typeof uploader === 'function') {
                  void uploader(25)
                    .then(() => {
                      pushLifecycleEvent(rec, 'healed: uploaded 25 fresh pre-keys after PreKeyError');
                    })
                    .catch(() => {});
                }
              }
              throw err;
            }

            const isDesyncOrBadSession =
              errMsg.includes('Key used already or never filled') ||
              errMsg.includes('No matching sessions') ||
              errMsg.includes('Bad MAC') ||
              errMsg.includes('No session record') ||
              errMsg.includes('Over 2000 messages');

            if (isDesyncOrBadSession) {
              await purgeAllMatchingSignalSessions([params.jid]);
              if (params.type === 'pkmsg') {
                try {
                  return await origDecryptMessage(params);
                } catch (retryErr) {
                  const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
                  if (retryMsg.includes('Key used already or never filled')) {
                    throw new Error('Session counter desync reset; requesting fresh prekey retry');
                  }
                  throw retryErr;
                }
              }
            }
            if (errMsg.includes('Key used already or never filled')) {
              throw new Error('Session counter desync reset; requesting fresh retry');
            }
            throw err;
          }
        };
      }

      if (sigRepo && typeof sigRepo.decryptGroupMessage === 'function') {
        const origDecryptGroupMessage = sigRepo.decryptGroupMessage.bind(sigRepo);
        sigRepo.decryptGroupMessage = async (params) => {
          try {
            return await origDecryptGroupMessage(params);
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            pushGroupDebugEvent(
              rec,
              `decryptGroupErr group=${params.group?.slice(0, 22) || ''} author=${params.authorJid?.slice(0, 20) || ''} err=${errMsg.slice(0, 80)}`
            );

            // If the sender's group sender-key cipher failed MAC/decryption, purge that specific
            // (group, author) sender-key entry so Baileys' retry receipt installs a clean SKDM.
            const isBadGroupSenderKey =
              errMsg.includes('Bad MAC') ||
              errMsg.includes('InvalidMessageException') ||
              errMsg.includes('Over 2000 messages');
            if (
              isBadGroupSenderKey &&
              params.group &&
              params.authorJid &&
              typeof sigRepo.jidToSignalProtocolAddress === 'function'
            ) {
              try {
                const candidateAuthors = await expandPnAndLidJids([params.authorJid]);
                const senderKeyNulls: Record<string, null> = {};
                for (const authorCandidate of candidateAuthors) {
                  try {
                    const addrStr = sigRepo.jidToSignalProtocolAddress(authorCandidate);
                    const lastDot = addrStr.lastIndexOf('.');
                    if (lastDot > 0) {
                      const senderId = addrStr.slice(0, lastDot);
                      const deviceId = addrStr.slice(lastDot + 1);
                      senderKeyNulls[`${params.group}::${senderId}::${deviceId}`] = null;
                    }
                  } catch {
                    // skip unparseable candidate
                  }
                }
                if (Object.keys(senderKeyNulls).length > 0) {
                  await cachedKeys.set({ 'sender-key': senderKeyNulls });
                }
              } catch {
                // ignore sender-key purge error
              }
            }

            // Ensure 1:1 session exists with the author so retry SKDM pkmsg can decrypt,
            // and reset outbound sender-key-memory for the group.
            const assertFn = (
              sock as unknown as { assertSessions?: (jids: string[], force?: boolean) => Promise<boolean> }
            ).assertSessions;
            if (params.authorJid && typeof assertFn === 'function') {
              void assertFn([params.authorJid], isBadGroupSenderKey).catch(() => {});
            }
            if (params.group) {
              try {
                await cachedKeys.set({ 'sender-key-memory': { [params.group]: null } });
              } catch {
                // ignore
              }
            }
            if (errMsg.includes('Key used already or never filled')) {
              throw new Error('Group sender-key counter desync; requesting fresh skdm retry');
            }
            throw err;
          }
        };
      }

      rec.sock = sock;

      sock.ev.on('groups.update', (updates) => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;
        for (const u of updates || []) {
          if (u?.id) invalidateCachedGroupMeta(rec.uid, u.id);
        }
      });

      sock.ev.on('group-participants.update', (ev) => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;
        if (ev?.id) invalidateCachedGroupMeta(rec.uid, ev.id);
      });

      const enqueueSaveCreds = (): Promise<void> => {
        const nextSave = rec.credsSaveQueue
          .then(async () => {
            await saveCreds();
          })
          .catch(() => {});
        rec.credsSaveQueue = nextSave;
        return nextSave;
      };

      sock.ev.on('creds.update', () => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;
        void enqueueSaveCreds().then(() => {
          // Trigger cloud backup OUTSIDE credsSaveQueue (never deadlocks!)
          if (rec.socketGen === myGen && hasValidRegisteredCreds(rec.sessionDir)) {
            scheduleCloudSessionSync(rec, 1200);
          }
        });
      });

      sock.ev.on('messages.upsert', (upsert) => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;
        if (!Array.isArray(upsert.messages) || upsert.messages.length === 0) return;
        const isNotify = upsert.type === 'notify';
        const isAppend = upsert.type === 'append';
        const groupMsgs = upsert.messages.filter((m) => resolveIncomingGroupJid(m).endsWith('@g.us'));
        if (groupMsgs.length > 0) {
          pushGroupDebugEvent(
            rec,
            `upsert type=${upsert.type} total=${upsert.messages.length} groups=${groupMsgs.length} ids=${groupMsgs.map((m) => `${m.key?.id?.slice(0, 10)}(${m.key?.fromMe ? 'me' : 'other'})`).join(',')}`
          );
        }
        if (!isNotify && !isAppend) return;
        const nowSec = Math.floor(Date.now() / 1000);
        for (const incomingMsg of upsert.messages) {
          rememberRawMessage(incomingMsg);
          const groupJid = resolveIncomingGroupJid(incomingMsg);
          const msgSec = extractMessageTimestampSec(incomingMsg.messageTimestamp);
          if (isAppend) {
            // Only process freshly sent append messages (e.g., sent from the owner's own WhatsApp Business phone in the group)
            // and never replay old historical sync messages (>1 hour old)
            if (msgSec > 0 && Math.abs(nowSec - msgSec) > 3600) {
              if (groupJid.endsWith('@g.us')) {
                pushGroupDebugEvent(rec, `groupSkip stale-append ageSec=${Math.abs(nowSec - msgSec)}`);
              }
              continue;
            }
            if (msgSec === 0 && !incomingMsg.key?.fromMe) {
              if (groupJid.endsWith('@g.us')) {
                pushGroupDebugEvent(rec, `groupSkip append-no-ts-not-fromMe`);
              }
              continue;
            }
          }
          const isOwnSelfTarget = isOwnSelfChatMessage(sock, incomingMsg);
          if (groupJid.endsWith('@g.us')) {
            void handleIncomingSmartGroupMessage(rec, sock, myGen, incomingMsg).catch((err) => {
              const errMsg = err instanceof Error ? err.message : String(err);
              pushGroupDebugEvent(rec, `groupHandlerErr: ${errMsg.slice(0, 120)}`);
              console.warn('[AMH WA GroupBot] Incoming handler error:', errMsg);
              appendGroupBotLog(rec.uid, {
                senderName: 'النظام',
                question: 'خطأ في معالجة رسالة المجموعة',
                replyPreview: errMsg.slice(0, 180),
                kind: 'system',
              });
            });
          } else if (
            isOwnSelfTarget &&
            (!isAppend || (msgSec > 0 && Math.abs(nowSec - msgSec) <= 120))
          ) {
            void handleIncomingSelfChatCommand(rec, sock, myGen, incomingMsg).catch(() => {});
          }
        }
      });

      // Also listen to messaging-history.set for RECENT / ON_DEMAND sync chunks so any group
      // message sent from the owner's primary phone that arrives via history sync (<300s old) is answered
      sock.ev.on('messaging-history.set', (historyData) => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;
        const msgs = Array.isArray(historyData?.messages) ? historyData.messages : [];
        if (msgs.length === 0) return;
        const nowSec = Math.floor(Date.now() / 1000);
        for (const histMsg of msgs) {
          const remoteJid = resolveIncomingGroupJid(histMsg);
          if (!remoteJid.endsWith('@g.us')) continue;
          const msgSec = extractMessageTimestampSec(histMsg.messageTimestamp);
          if (msgSec <= 0 || Math.abs(nowSec - msgSec) > 300) continue;
          rememberRawMessage(histMsg);
          pushGroupDebugEvent(rec, `history-recent group=${remoteJid.slice(0, 22)} msgId=${histMsg.key?.id || ''}`);
          void handleIncomingSmartGroupMessage(rec, sock, myGen, histMsg).catch(() => {});
        }
      });

      // Also listen to messages.update so PDO placeholder resends / retry-decrypted group messages
      // or edited group messages are processed immediately once cleartext arrives
      sock.ev.on('messages.update', (updates) => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;
        if (!Array.isArray(updates) || updates.length === 0) return;
        for (const u of updates) {
          const remoteJid = String(u?.key?.remoteJid || '').trim();
          const remoteJidAlt = String((u?.key as { remoteJidAlt?: string } | undefined)?.remoteJidAlt || '').trim();
          const targetGroup = remoteJid.endsWith('@g.us')
            ? remoteJid
            : remoteJidAlt.endsWith('@g.us')
            ? remoteJidAlt
            : '';
          if (!targetGroup || !u?.update?.message) continue;
          pushLifecycleEvent(rec, `messages.update group msgId=${u?.key?.id || ''}`);
          const synthesized: WAMessage = {
            key: u.key,
            message: u.update.message,
            messageTimestamp: u.update.messageTimestamp || Math.floor(Date.now() / 1000),
          };
          rememberRawMessage(synthesized);
          void handleIncomingSmartGroupMessage(rec, sock, myGen, synthesized).catch((err) => {
            console.warn(
              '[AMH WA GroupBot] messages.update handler error:',
              err instanceof Error ? err.message : String(err)
            );
          });
        }
      });

      let pairingRequested = false;

      sock.ev.on('connection.update', async (update) => {
        if (rec.socketGen !== myGen || rec.sock !== sock) return;

        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          pushLifecycleEvent(rec, `qr received gen=${myGen}`);
          try {
            const dataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
            if (rec.socketGen === myGen && rec.sock === sock) {
              rec.qrDataUrl = dataUrl;
              if (!rec.pairingCode) {
                rec.status = activePairingDigits ? 'pairing' : 'qr';
              }
            }
          } catch {
            if (!activePairingDigits) {
              rec.lastError = 'تعذر توليد صورة رمز QR.';
            }
          }

          if (activePairingDigits && !hasValidRegisteredCreds(rec.sessionDir) && !pairingRequested) {
            pairingRequested = true;
            try {
              await new Promise((r) => setTimeout(r, 400));
              if (rec.socketGen !== myGen || rec.sock !== sock) return;
              let rawCode = '';
              let lastPairErr: unknown = null;
              for (const waitMs of [0, 700, 1200]) {
                if (waitMs > 0) {
                  await new Promise((r) => setTimeout(r, waitMs));
                  if (rec.socketGen !== myGen || rec.sock !== sock) return;
                }
                try {
                  rawCode = await sock.requestPairingCode(activePairingDigits);
                  if (rawCode && String(rawCode).trim()) break;
                } catch (e) {
                  lastPairErr = e;
                }
              }
              if (!rawCode || !String(rawCode).trim()) {
                throw lastPairErr || new Error('Empty pairing code');
              }
              if (rec.socketGen !== myGen || rec.sock !== sock) return;
              const cleanCode = String(rawCode || '')
                .replace(/[^A-Za-z0-9]/g, '')
                .toUpperCase();
              rec.pairingCode =
                cleanCode.length === 8
                  ? `${cleanCode.slice(0, 4)}-${cleanCode.slice(4)}`
                  : cleanCode || rawCode;
              rec.status = 'pairing';
              rec.lastError = null;
              pushLifecycleEvent(rec, `pairingCode issued gen=${myGen}`);
            } catch (pairErr) {
              if (rec.socketGen !== myGen || rec.sock !== sock) return;
              const reason = pairErr instanceof Error ? pairErr.message : '';
              pushLifecycleEvent(rec, `pairingCode failed gen=${myGen}: ${reason.slice(0, 80)}`);
              rec.status = rec.qrDataUrl ? 'qr' : 'disconnected';
              rec.lastError =
                'تعذر إصدار رمز الـ 8 أرقام لهذا الرقم حالياً — يمكنك مسح رمز QR الظاهر أمامك فوراً أو إعادة طلب الرمز.';
            }
          } else if (!activePairingDigits) {
            rec.pairingCode = null;
            rec.lastError = null;
          }
        }

        if (connection === 'open') {
          rec.status = 'connected';
          rec.yieldedToPeer = false;
          rec.yieldedAt = 0;
          if (rec.peerConflictCount > 0) {
            const stableGen = myGen;
            setTimeout(() => {
              if (rec.socketGen === stableGen && rec.status === 'connected' && !rec.yieldedToPeer) {
                rec.peerConflictCount = 0;
              }
            }, 90_000);
          }
          rec.qrDataUrl = null;
          rec.pairingCode = null;
          rec.lastError = null;
          rec.connectingLock = false;
          rec.connectingStartedAt = 0;
          rec.reconnectAttempts = 0;
          rec.consecutiveDeviceRemovedCount = 0;
          rec.phoneUnlinkedWarning = false;
          rec.lastOpenAt = Date.now();
          const meId = sock.user?.id || '';
          const phoneOnly = meId.split(':')[0]?.split('@')[0] || '';
          if (phoneOnly) {
            rec.connectedPhone = `+${phoneOnly}`;
          }
          if (sock.user?.name && sock.user.name !== '~') {
            rec.connectedName = sock.user.name;
          }
          pushLifecycleEvent(rec, `open gen=${myGen} phone=${rec.connectedPhone || meId}`);
          // Safety flush in case Baileys initial event buffer hasn't flushed after 2.5s
          setTimeout(() => {
            if (rec.socketGen !== myGen || rec.sock !== sock) return;
            try {
              const evAny = sock.ev as unknown as { isBuffering?: () => boolean; flush?: () => boolean };
              if (evAny.isBuffering?.()) {
                evAny.flush?.();
                pushLifecycleEvent(rec, 'safety-flushed initial ev buffer');
              }
            } catch {
              // ignore
            }
          }, 2500);
          // If pre-key watermark was repaired (or stale server keys suspected), upload fresh pre-keys once cleanly
          if (rec.needsFreshPreKeyUpload && Date.now() - rec.lastPreKeyHealAt > 60_000) {
            rec.needsFreshPreKeyUpload = false;
            rec.lastPreKeyHealAt = Date.now();
            setTimeout(() => {
              if (rec.socketGen !== myGen || rec.sock !== sock || rec.status !== 'connected') return;
              const uploader = (sock as unknown as { uploadPreKeys?: (c?: number) => Promise<void> }).uploadPreKeys;
              if (typeof uploader === 'function') {
                void uploader(30)
                  .then(() => {
                    pushLifecycleEvent(rec, 'uploaded 30 fresh pre-keys after watermark repair');
                    void enqueueSaveCreds();
                  })
                  .catch(() => {});
              }
            }, 900);
          }
          // CRITICAL FIX: saveCreds inside credsSaveQueue, and trigger cloud sync OUTSIDE it (zero deadlock!)
          void enqueueSaveCreds().then(() => {
            if (rec.socketGen === myGen && !rec.manualDisconnect) {
              scheduleCloudSessionSync(rec, 350);
              setTimeout(() => {
                if (rec.socketGen === myGen && !rec.manualDisconnect && rec.status === 'connected') {
                  scheduleCloudSessionSync(rec, 200);
                }
              }, 4500);
            }
          });
          // Quietly resolve/join the linked Smart Accountant WhatsApp group once connected
          setTimeout(() => {
            if (rec.socketGen === myGen && rec.sock === sock && rec.status === 'connected') {
              void ensureSmartGroupLinkedIfConfigured(rec.uid, sock).catch(() => {});
            }
          }, 1200);
        }

        if (connection === 'close') {
          rec.connectingLock = false;
          rec.connectingStartedAt = 0;
          await withTimeout(rec.credsSaveQueue, 2500, undefined);
          if (rec.socketGen !== myGen || rec.sock !== sock) return;

          const errObj = lastDisconnect?.error as
            | {
                message?: string;
                output?: { statusCode?: number };
                data?: {
                  tag?: string;
                  reason?: string;
                  attrs?: { type?: string };
                  content?: Array<{ attrs?: { type?: string } }>;
                };
              }
            | undefined;
          const statusCode = errObj?.output?.statusCode;
          const conflictType = String(
            errObj?.data?.attrs?.type || errObj?.data?.content?.[0]?.attrs?.type || ''
          ).toLowerCase();
          const isExplicitPhoneUnlink = conflictType === 'device_removed';
          pushLifecycleEvent(
            rec,
            `close gen=${myGen} code=${statusCode ?? 'none'} conflict=${conflictType || 'none'} err=${String(errObj?.message || '').slice(0, 80)}`
          );

          if (rec.manualDisconnect) {
            rec.status = 'disconnected';
            cleanupSocket(rec);
            return;
          }

          // Case 1: 515 restartRequired — NORMAL right after scanning QR / entering 8-digit code!
          if (statusCode === DisconnectReason.restartRequired || statusCode === 515) {
            rec.reconnectAttempts = 0;
            rec.lastError = null;
            if (hasValidRegisteredCreds(rec.sessionDir)) {
              scheduleCloudSessionSync(rec, 200);
            }
            cleanupSocket(rec);
            scheduleAutoReconnect(rec, 900);
            return;
          }

          // Case 2: 440 connectionReplaced — ANOTHER server instance (e.g. Phone Shared App vs PC Dev)
          // currently holds the single WhatsApp WebSocket! Yield peacefully instead of a 440 fight loop.
          if (statusCode === DisconnectReason.connectionReplaced || statusCode === 440) {
            cleanupSocket(rec);
            if (hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked) {
              rec.peerConflictCount += 1;
              rec.yieldedToPeer = true;
              rec.yieldedAt = Date.now();
              rec.status = 'disconnected';
              rec.lastError = null;
              rec.reconnectAttempts = 0;
            } else {
              rec.status = 'disconnected';
            }
            return;
          }

          // Case 3: 401 loggedOut / 403 forbidden
          const isLoggedOut =
            statusCode === DisconnectReason.loggedOut || statusCode === 401 || statusCode === 403;
          if (isLoggedOut) {
            const registered = hasValidRegisteredCreds(rec.sessionDir);

            // Subcase 3a: User hadn't finished scanning QR / entering pairing code yet
            if (!registered) {
              cleanupSocket(rec);
              wipeAuthFilesPreservingGroupBot(rec.sessionDir);
              rec.status = 'disconnected';
              rec.qrDataUrl = null;
              rec.pairingCode = null;
              rec.lastError =
                'انتهت مهلة رمز الربط قبل إتمام المسح — اضغط طلب رمز جديد وأدخله خلال دقيقة.';
              return;
            }

            // Subcase 3b: PERMANENT LOCK GUARANTEE — NEVER auto-delete local or cloud credentials!
            // Restore latest cloud backup if available and retry calmly with progressive backoff.
            cleanupSocket(rec);
            rec.reconnectAttempts += 1;
            if (isExplicitPhoneUnlink) {
              rec.consecutiveDeviceRemovedCount += 1;
              if (rec.consecutiveDeviceRemovedCount >= 3) {
                rec.phoneUnlinkedWarning = true;
                rec.lastError =
                  'يبدو أن الجهاز أُزيل من «الأجهزة المرتبطة» في واتساب على الهاتف — الجلسة لا تزال محفوظة؛ إذا قمت بحذفها من الهاتف افتح القفل واضغط فصل ثم أعد الربط.';
              }
            }
            const retryDelay =
              rec.consecutiveDeviceRemovedCount >= 3
                ? 90_000
                : Math.min(30_000, 4000 * rec.reconnectAttempts);
            rec.status = 'connecting';
            void (async () => {
              await restoreSessionFromCloud(rec, true);
              if (!rec.manualDisconnect && !rec.yieldedToPeer) {
                scheduleAutoReconnect(rec, retryDelay);
              }
            })();
            return;
          }

          // Case 4: Unregistered session closed while waiting for QR / pairing code
          if (!hasValidRegisteredCreds(rec.sessionDir)) {
            cleanupSocket(rec);
            if (rec.reconnectAttempts < 2 && !activePairingDigits) {
              rec.reconnectAttempts += 1;
              scheduleAutoReconnect(rec, 1500);
            } else {
              wipeAuthFilesPreservingGroupBot(rec.sessionDir);
              rec.status = 'disconnected';
              rec.qrDataUrl = null;
              rec.pairingCode = null;
              rec.lastError = 'انتهت مهلة انتظار المسح — اضغط لتوليد رمز ربط جديد.';
            }
            return;
          }

          // Case 5: ANY transient network/server drop (405 / 408 / 428 / 500 / 503 / socket EOF)
          // NEVER wipe credentials! Reconnect indefinitely with smooth capped backoff.
          if (statusCode === 405) {
            cachedWaVersion = null;
          }
          rec.reconnectAttempts += 1;
          const backoffSchedule = [1500, 3000, 5000, 10_000, 15_000, 25_000, 30_000];
          const delayMs =
            backoffSchedule[Math.min(rec.reconnectAttempts - 1, backoffSchedule.length - 1)];
          cleanupSocket(rec);
          scheduleAutoReconnect(rec, delayMs);
        }
      });

      await waitForSessionState(
        rec,
        shouldWipeForFreshLink ? 22_000 : 8500,
        true,
        Boolean(activePairingDigits)
      );
      return formatStatus(rec);
    } catch (err) {
      rec.connectingLock = false;
      rec.connectingStartedAt = 0;
      const errText = err instanceof Error ? err.message : String(err);
      pushLifecycleEvent(rec, `runConnect catch gen=${myGen}: ${errText.slice(0, 120)}`);
      if (hasValidRegisteredCreds(rec.sessionDir) && !rec.manualDisconnect && !rec.yieldedToPeer) {
        scheduleAutoReconnect(rec, 5000);
        return formatStatus(rec);
      }
      rec.status = 'disconnected';
      rec.lastError =
        err instanceof Error
          ? `تعذر بدء اتصال واتساب بالخلفية: ${err.message}`
          : 'تعذر بدء اتصال واتساب بالخلفية.';
      return formatStatus(rec);
    } finally {
      if (rec.socketGen === myGen) {
        rec.connectingLock = false;
      }
    }
  };

  rec.inFlightStartedAt = Date.now();
  const promise = runConnect().finally(() => {
    if (rec.inFlightConnect === promise) {
      rec.inFlightConnect = null;
      rec.inFlightStartedAt = 0;
    }
  });
  rec.inFlightConnect = promise;
  return promise;
}

/**
 * Logs out and disconnects the user's background WhatsApp session cleanly (BOTH local and cloud).
 * ONLY ever invoked when the user explicitly unlocks and confirms manual disconnection.
 */
export async function disconnectBackgroundWhatsApp(
  uid: string,
  idToken?: string
): Promise<BackgroundWaStatusPayload> {
  const rec = getOrCreateSessionRecord(uid, idToken);
  rec.manualDisconnect = true;
  rec.yieldedToPeer = false;
  rec.yieldedAt = 0;
  rec.socketGen += 1;
  if (rec.sock) {
    try {
      await withTimeout(rec.sock.logout(), 4000, undefined);
    } catch {
      // ignore logout error if already closed
    }
  }
  cleanupSocket(rec);
  await withTimeout(rec.credsSaveQueue, 2500, undefined);
  wipeAuthFilesPreservingGroupBot(rec.sessionDir);
  await deleteSessionFromCloud(rec);
  rec.status = 'disconnected';
  rec.qrDataUrl = null;
  rec.pairingCode = null;
  rec.connectedPhone = null;
  rec.connectedName = null;
  rec.lastError = null;
  rec.connectingLock = false;
  rec.connectingStartedAt = 0;
  rec.inFlightConnect = null;
  rec.inFlightStartedAt = 0;
  rec.reconnectAttempts = 0;
  rec.consecutiveDeviceRemovedCount = 0;
  rec.phoneUnlinkedWarning = false;
  rec.cloudRestoreChecked = true;
  return formatStatus(rec);
}

async function ensureConnectedForSend(
  uid: string,
  rec: UserWaSession,
  idToken?: string
): Promise<boolean> {
  if (idToken) {
    rec.lastIdToken = idToken;
    rec.lastIdTokenAt = Date.now();
  }

  if (rec.status === 'connected' && rec.sock && isSocketHealthy(rec.sock)) {
    return true;
  }

  // If stuck connecting for >16s, immediately reset the hung socket before taking over
  if (
    !rec.manualDisconnect &&
    ((rec.inFlightConnect && rec.inFlightStartedAt > 0 && Date.now() - rec.inFlightStartedAt > 16_000) ||
      (rec.status === 'connecting' &&
        !rec.reconnectTimer &&
        rec.connectingStartedAt > 0 &&
        Date.now() - rec.connectingStartedAt > 16_000))
  ) {
    forceResetHungConnect(rec);
  }

  // If local disk has no saved credentials yet, pull from Firestore before taking over.
  if (!hasValidRegisteredCreds(rec.sessionDir) && !rec.manualDisconnect && rec.lastIdToken) {
    await restoreSessionFromCloud(rec, false);
  }
  rec.yieldedToPeer = false;

  if (rec.status === 'connecting' || rec.connectingLock || rec.reconnectTimer) {
    await waitForSessionState(rec, 15_000, false);
    if (rec.status === 'connected' && rec.sock && isSocketHealthy(rec.sock)) return true;
  }

  if (hasValidRegisteredCreds(rec.sessionDir) && !rec.manualDisconnect) {
    // Only force-reset if not actively mid-handshake from a fresh reconnect timer or <16s connect
    const activelyConnecting =
      Boolean(rec.reconnectTimer) ||
      (rec.connectingLock && rec.connectingStartedAt > 0 && Date.now() - rec.connectingStartedAt < 16_000);
    if ((rec.status !== 'connected' || !isSocketHealthy(rec.sock)) && !activelyConnecting) {
      forceResetHungConnect(rec);
    }
    await connectBackgroundWhatsApp(uid, {}, rec.lastIdToken || undefined);
    if (rec.status !== 'connected') {
      await waitForSessionState(rec, 15_000, false);
    }
    return rec.status === 'connected' && Boolean(rec.sock) && isSocketHealthy(rec.sock);
  }

  return false;
}

// Per-user serialized outbound queue so concurrent customer + System Group messages
// NEVER collide on the same Baileys socket or trigger overlapping reconnects.
const userOutboundQueues = new Map<string, Promise<unknown>>();
const OUTBOUND_SEND_GAP_MS = 350;

function enqueueUserOutboundSend<T>(uid: string, task: () => Promise<T>): Promise<T> {
  const prev = userOutboundQueues.get(uid) || Promise.resolve();
  const run = prev
    .catch(() => undefined)
    .then(async () => {
      const result = await task();
      await new Promise((resolve) => setTimeout(resolve, OUTBOUND_SEND_GAP_MS));
      return result;
    });
  userOutboundQueues.set(uid, run);
  void run.finally(() => {
    if (userOutboundQueues.get(uid) === run) {
      userOutboundQueues.delete(uid);
    }
  });
  return run;
}

export interface BackgroundAutoDedupeOptions {
  kind?: string;
  dateKey: string;
  recipientKey?: string;
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dailyAutoSendLocksByUid = new Map<string, Record<string, Record<string, string>>>();

function sanitizeLockKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._:@-]/g, '_')
    .slice(0, 120);
}

function resolveSafeDailyLockFilePath(sessionDir: string): string | null {
  try {
    const resolvedRoot = path.resolve(WA_SESSIONS_ROOT);
    const resolvedSession = path.resolve(sessionDir);
    if (!resolvedSession.startsWith(resolvedRoot + path.sep)) return null;
    const target = path.resolve(resolvedSession, 'daily-auto-locks.json');
    if (!target.startsWith(resolvedSession + path.sep)) return null;
    return target;
  } catch {
    return null;
  }
}

function pruneDailyAutoLockMap(raw: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  if (!raw || typeof raw !== 'object') return out;
  const dateKeys = Object.keys(raw as Record<string, unknown>)
    .filter((k) => DATE_KEY_RE.test(k))
    .sort()
    .slice(-7);
  for (const dk of dateKeys) {
    const bucket = (raw as Record<string, unknown>)[dk];
    if (!bucket || typeof bucket !== 'object') continue;
    const cleanBucket: Record<string, string> = {};
    for (const [k, v] of Object.entries(bucket as Record<string, unknown>)) {
      const ck = sanitizeLockKey(k);
      if (ck && typeof v === 'string' && v.trim()) {
        cleanBucket[ck] = v.trim().slice(0, 48);
      }
    }
    if (Object.keys(cleanBucket).length > 0) {
      out[dk] = cleanBucket;
    }
  }
  return out;
}

function loadUserDailyLocks(uid: string, sessionDir: string): Record<string, Record<string, string>> {
  const existing = dailyAutoSendLocksByUid.get(uid);
  if (existing) return existing;
  let loaded: Record<string, Record<string, string>> = {};
  const filePath = resolveSafeDailyLockFilePath(sessionDir);
  if (filePath && fs.existsSync(filePath)) {
    try {
      loaded = pruneDailyAutoLockMap(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    } catch {
      loaded = {};
    }
  }
  dailyAutoSendLocksByUid.set(uid, loaded);
  return loaded;
}

function persistUserDailyLocks(uid: string, sessionDir: string, map: Record<string, Record<string, string>>): void {
  const pruned = pruneDailyAutoLockMap(map);
  dailyAutoSendLocksByUid.set(uid, pruned);
  const filePath = resolveSafeDailyLockFilePath(sessionDir);
  if (!filePath) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(pruned), 'utf8');
  } catch {
    // non-fatal; in-memory lock remains active
  }
}

function tryAcquireDailyAutoLock(
  uid: string,
  sessionDir: string,
  dateKey: string,
  keys: string[]
): boolean {
  if (!DATE_KEY_RE.test(dateKey) || keys.length === 0) return true;
  const locks = loadUserDailyLocks(uid, sessionDir);
  const bucket = locks[dateKey] || {};
  for (const k of keys) {
    if (k && bucket[k]) {
      return false;
    }
  }
  const nextBucket = { ...bucket };
  const stamp = new Date().toISOString();
  for (const k of keys) {
    if (k) nextBucket[k] = stamp;
  }
  locks[dateKey] = nextBucket;
  persistUserDailyLocks(uid, sessionDir, locks);
  return true;
}

function releaseDailyAutoLock(
  uid: string,
  sessionDir: string,
  dateKey: string,
  keys: string[]
): void {
  if (!DATE_KEY_RE.test(dateKey) || keys.length === 0) return;
  const locks = loadUserDailyLocks(uid, sessionDir);
  const bucket = locks[dateKey];
  if (!bucket) return;
  let changed = false;
  for (const k of keys) {
    if (k && bucket[k]) {
      delete bucket[k];
      changed = true;
    }
  }
  if (changed) {
    if (Object.keys(bucket).length === 0) {
      delete locks[dateKey];
    }
    persistUserDailyLocks(uid, sessionDir, locks);
  }
}

/**
 * Sends a single real WhatsApp text message 100% in the background without opening WhatsApp.
 */
export async function sendBackgroundWhatsAppMessage(
  uid: string,
  rawPhone: string,
  rawMessage: string,
  idToken?: string,
  options?: { autoDedupe?: BackgroundAutoDedupeOptions }
): Promise<{ ok: boolean; phone: string; messageId?: string; alreadySentToday?: boolean; error?: string }> {
  return enqueueUserOutboundSend(uid, () =>
    sendBackgroundWhatsAppMessageInternal(uid, rawPhone, rawMessage, idToken, options)
  );
}

async function sendBackgroundWhatsAppMessageInternal(
  uid: string,
  rawPhone: string,
  rawMessage: string,
  idToken?: string,
  options?: { autoDedupe?: BackgroundAutoDedupeOptions }
): Promise<{ ok: boolean; phone: string; messageId?: string; alreadySentToday?: boolean; error?: string }> {
  const digits = sanitizeWhatsAppPhoneDigits(rawPhone);
  if (!isValidWhatsAppDigits(digits)) {
    return {
      ok: false,
      phone: rawPhone,
      error: 'رقم الهاتف غير صالح للإرسال عبر واتساب.',
    };
  }

  const text = String(rawMessage || '').trim();
  if (!text || text.length > 4000) {
    return {
      ok: false,
      phone: `+${digits}`,
      error: 'نص الرسالة فارغ أو يتجاوز الحد المسموح (4000 حرف).',
    };
  }

  const rec = getOrCreateSessionRecord(uid, idToken);

  const dedupeDateKey =
    options?.autoDedupe?.dateKey && DATE_KEY_RE.test(options.autoDedupe.dateKey)
      ? options.autoDedupe.dateKey
      : '';
  const dedupeKeys: string[] = [];
  if (dedupeDateKey) {
    dedupeKeys.push(sanitizeLockKey(`phone:${digits}`));
    if (options?.autoDedupe?.recipientKey) {
      const rk = sanitizeLockKey(`party:${options.autoDedupe.recipientKey}`);
      if (rk) dedupeKeys.push(rk);
    }
    if (!tryAcquireDailyAutoLock(uid, rec.sessionDir, dedupeDateKey, dedupeKeys)) {
      return {
        ok: false,
        phone: `+${digits}`,
        alreadySentToday: true,
        error: 'تم إرسال رسالة تذكير اليوم لهذا العميل مسبقاً (الحد: رسالة واحدة يومياً).',
      };
    }
  }

  const releaseIfNotDispatched = () => {
    if (dedupeDateKey) {
      releaseDailyAutoLock(uid, rec.sessionDir, dedupeDateKey, dedupeKeys);
    }
  };

  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    releaseIfNotDispatched();
    const hasSaved = hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked;
    return {
      ok: false,
      phone: `+${digits}`,
      error: hasSaved
        ? 'جارٍ استعادة اتصال واتساب الدائم تلقائياً — يرجى إعادة المحاولة خلال ثوانٍ.'
        : 'واتساب بالخلفية غير مرتبط حالياً — اربط رقمك مرة واحدة فقط لإرسال الرسائل تلقائياً بدون فتح التطبيق.',
    };
  }

  let messageAckReceived = false;
  let lastAttemptedJid = `${digits}@s.whatsapp.net`;
  const attemptSend = async (isRetry = false) => {
    if (!rec.sock || !isSocketHealthy(rec.sock)) {
      throw new Error('اتصال واتساب بالخلفية غير متاح.');
    }
    const targetJid = isRetry
      ? `${digits}@s.whatsapp.net`
      : await resolveWhatsAppTargetJid(rec.sock, digits, false);
    lastAttemptedJid = targetJid;
    const sent = await withTimeout(
      rec.sock.sendMessage(targetJid, { text }),
      25_000,
      undefined
    );
    if (!sent) {
      resolvedJidCache.delete(digits);
      throw new Error('انتهت مهلة الإرسال عبر واتساب — جارٍ إعادة المحاولة.');
    }
    messageAckReceived = true;
    rec.sentTotal += 1;
    scheduleCloudSessionSync(rec, 2500);
    return {
      ok: true as const,
      phone: `+${digits}`,
      messageId: sent?.key?.id || undefined,
    };
  };

  try {
    const firstTry = await attemptSend(false);
    return {
      ok: firstTry.ok,
      phone: firstTry.phone,
      messageId: firstTry.messageId,
    };
  } catch (err) {
    resolvedJidCache.delete(digits);
    const canRetryWithStandardJid =
      lastAttemptedJid !== `${digits}@s.whatsapp.net` &&
      Boolean(rec.sock) &&
      isSocketHealthy(rec.sock);
    if (
      !messageAckReceived &&
      (hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked) &&
      !rec.manualDisconnect
    ) {
      let reconnected = canRetryWithStandardJid;
      if (!canRetryWithStandardJid) {
        forceResetHungConnect(rec);
        reconnected = await ensureConnectedForSend(uid, rec, idToken);
      }
      if (reconnected) {
        try {
          const retryRes = await attemptSend(canRetryWithStandardJid);
          return {
            ok: retryRes.ok,
            phone: retryRes.phone,
            messageId: retryRes.messageId,
          };
        } catch (retryErr) {
          if (!messageAckReceived) releaseIfNotDispatched();
          const retryMsg =
            retryErr instanceof Error ? retryErr.message : 'فشل الإرسال عبر واتساب بالخلفية.';
          return { ok: false, phone: `+${digits}`, error: retryMsg };
        }
      }
    }
    if (!messageAckReceived) releaseIfNotDispatched();
    const msg = err instanceof Error ? err.message : 'فشل الإرسال عبر واتساب بالخلفية.';
    return {
      ok: false,
      phone: `+${digits}`,
      error: msg,
    };
  }
}

const MAX_PDF_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB

function sanitizePdfFileName(rawName: string): string {
  const base = String(rawName || 'AMH-Daily-Report.pdf')
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 110);
  if (!base) return 'AMH-Daily-Report.pdf';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

/**
 * Sends a real PDF document file (with optional Arabic summary caption) 100% silently in the background
 * via Baileys WhatsApp without opening WhatsApp.
 */
export async function sendBackgroundWhatsAppDocument(
  uid: string,
  rawPhone: string,
  pdfBuffer: Buffer,
  rawFileName: string,
  rawCaption = '',
  idToken?: string
): Promise<{ ok: boolean; phone: string; fileName: string; messageId?: string; error?: string }> {
  const digits = sanitizeWhatsAppPhoneDigits(rawPhone);
  const fileName = sanitizePdfFileName(rawFileName);
  if (!isValidWhatsAppDigits(digits)) {
    return {
      ok: false,
      phone: rawPhone,
      fileName,
      error: 'رقم الهاتف غير صالح للإرسال عبر واتساب.',
    };
  }

  if (
    !Buffer.isBuffer(pdfBuffer) ||
    pdfBuffer.length < 16 ||
    pdfBuffer.length > MAX_PDF_DOCUMENT_BYTES
  ) {
    return {
      ok: false,
      phone: `+${digits}`,
      fileName,
      error: 'ملف PDF غير صالح أو يتجاوز الحد المسموح (10 ميجابايت).',
    };
  }

  if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return {
      ok: false,
      phone: `+${digits}`,
      fileName,
      error: 'صيغة الملف المرفق ليست PDF صالحة.',
    };
  }

  const caption = String(rawCaption || '').trim().slice(0, 3500);
  const rec = getOrCreateSessionRecord(uid, idToken);
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    const hasSaved = hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked;
    return {
      ok: false,
      phone: `+${digits}`,
      fileName,
      error: hasSaved
        ? 'جارٍ استعادة اتصال واتساب الدائم تلقائياً — يرجى إعادة المحاولة خلال ثوانٍ.'
        : 'واتساب بالخلفية غير مرتبط حالياً — اربط رقمك مرة واحدة فقط لإرسال ملفات PDF تلقائياً بدون فتح التطبيق.',
    };
  }

  const attemptSendDoc = async () => {
    if (!rec.sock) throw new Error('اتصال واتساب بالخلفية غير متاح.');
    const targetJid = await resolveWhatsAppTargetJid(rec.sock, digits);

    const sent = await withTimeout(
      rec.sock.sendMessage(targetJid, {
        document: pdfBuffer,
        mimetype: 'application/pdf',
        fileName,
        ...(caption ? { caption } : {}),
      }),
      60_000,
      undefined
    );
    if (!sent) {
      throw new Error('انتهت مهلة إرسال ملف PDF عبر واتساب — جارٍ إعادة المحاولة.');
    }
    rec.sentTotal += 1;
    scheduleCloudSessionSync(rec, 2500);
    return {
      ok: true as const,
      phone: `+${digits}`,
      fileName,
      messageId: sent?.key?.id || undefined,
    };
  };

  try {
    return await attemptSendDoc();
  } catch (err) {
    resolvedJidCache.delete(digits);
    if ((hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked) && !rec.manualDisconnect) {
      forceResetHungConnect(rec);
      const reconnected = await ensureConnectedForSend(uid, rec, idToken);
      if (reconnected) {
        try {
          return await attemptSendDoc();
        } catch (retryErr) {
          const retryMsg =
            retryErr instanceof Error
              ? retryErr.message
              : 'فشل إرسال ملف PDF عبر واتساب بالخلفية.';
          return { ok: false, phone: `+${digits}`, fileName, error: retryMsg };
        }
      }
    }
    const msg = err instanceof Error ? err.message : 'فشل إرسال ملف PDF عبر واتساب بالخلفية.';
    return { ok: false, phone: `+${digits}`, fileName, error: msg };
  }
}

const MAX_WHATSAPP_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

function detectSafeImageMimeType(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Sends a full invoice/document image (PNG/JPEG/WebP) with optional full Arabic detailed text caption
 * 100% silently in the background via Baileys WhatsApp without opening WhatsApp.
 */
export async function sendBackgroundWhatsAppImage(
  uid: string,
  rawPhone: string,
  imageBuffer: Buffer,
  rawCaption = '',
  idToken?: string
): Promise<{ ok: boolean; phone: string; mimeType?: string; messageId?: string; error?: string }> {
  return enqueueUserOutboundSend(uid, () =>
    sendBackgroundWhatsAppImageInternal(uid, rawPhone, imageBuffer, rawCaption, idToken)
  );
}

async function sendBackgroundWhatsAppImageInternal(
  uid: string,
  rawPhone: string,
  imageBuffer: Buffer,
  rawCaption = '',
  idToken?: string
): Promise<{ ok: boolean; phone: string; mimeType?: string; messageId?: string; error?: string }> {
  const digits = sanitizeWhatsAppPhoneDigits(rawPhone);
  if (!isValidWhatsAppDigits(digits)) {
    return {
      ok: false,
      phone: rawPhone,
      error: 'رقم الهاتف غير صالح للإرسال عبر واتساب.',
    };
  }

  if (
    !Buffer.isBuffer(imageBuffer) ||
    imageBuffer.length < 16 ||
    imageBuffer.length > MAX_WHATSAPP_IMAGE_BYTES
  ) {
    return {
      ok: false,
      phone: `+${digits}`,
      error: 'الصورة غير صالحة أو يتجاوز حجمها الحد المسموح (8 ميجابايت).',
    };
  }

  const verifiedMime = detectSafeImageMimeType(imageBuffer);
  if (!verifiedMime) {
    return {
      ok: false,
      phone: `+${digits}`,
      error: 'صيغة الصورة غير مدعومة — يجب أن تكون PNG أو JPEG أو WebP صالحة.',
    };
  }

  const caption = String(rawCaption || '').trim().slice(0, 3500);
  const rec = getOrCreateSessionRecord(uid, idToken);
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    const hasSaved = hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked;
    return {
      ok: false,
      phone: `+${digits}`,
      error: hasSaved
        ? 'جارٍ استعادة اتصال واتساب الدائم تلقائياً — يرجى إعادة المحاولة خلال ثوانٍ.'
        : 'واتساب بالخلفية غير مرتبط حالياً — اربط رقمك مرة واحدة فقط لإرسال صور الفواتير تلقائياً بدون فتح التطبيق.',
    };
  }

  const attemptSendImage = async () => {
    if (!rec.sock) throw new Error('اتصال واتساب بالخلفية غير متاح.');
    const targetJid = await resolveWhatsAppTargetJid(rec.sock, digits);

    const sent = await withTimeout(
      rec.sock.sendMessage(targetJid, {
        image: imageBuffer,
        mimetype: verifiedMime,
        ...(caption ? { caption } : {}),
      }),
      60_000,
      undefined
    );
    if (!sent) {
      throw new Error('انتهت مهلة إرسال صورة الفاتورة عبر واتساب — جارٍ إعادة المحاولة.');
    }
    rec.sentTotal += 1;
    scheduleCloudSessionSync(rec, 2500);
    return {
      ok: true as const,
      phone: `+${digits}`,
      mimeType: verifiedMime,
      messageId: sent?.key?.id || undefined,
    };
  };

  try {
    return await attemptSendImage();
  } catch (err) {
    resolvedJidCache.delete(digits);
    if ((hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked) && !rec.manualDisconnect) {
      forceResetHungConnect(rec);
      const reconnected = await ensureConnectedForSend(uid, rec, idToken);
      if (reconnected) {
        try {
          return await attemptSendImage();
        } catch (retryErr) {
          const retryMsg =
            retryErr instanceof Error
              ? retryErr.message
              : 'فشل إرسال صورة الفاتورة عبر واتساب بالخلفية.';
          return { ok: false, phone: `+${digits}`, error: retryMsg };
        }
      }
    }
    const msg = err instanceof Error ? err.message : 'فشل إرسال صورة الفاتورة عبر واتساب بالخلفية.';
    return { ok: false, phone: `+${digits}`, error: msg };
  }
}

export interface BatchSendItemInput {
  id?: string;
  partyId?: string;
  name?: string;
  phone: string;
  message: string;
}

export interface BatchSendItemResult {
  id?: string;
  partyId?: string;
  name?: string;
  phone: string;
  ok: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Sends a batch of WhatsApp debt reminders 100% in the background with human-safe pacing
 * (2.5s–30s between messages) so the user never has to open WhatsApp.
 */
export async function sendBackgroundWhatsAppBatch(
  uid: string,
  items: BatchSendItemInput[],
  delaySec = 3,
  idToken?: string
): Promise<{
  ok: boolean;
  sentCount: number;
  failedCount: number;
  results: BatchSendItemResult[];
  error?: string;
}> {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      ok: false,
      sentCount: 0,
      failedCount: 0,
      results: [],
      error: 'لا يوجد مستلمون للإرسال.',
    };
  }

  const rec = getOrCreateSessionRecord(uid, idToken);
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready) {
    const hasSaved = hasValidRegisteredCreds(rec.sessionDir) || rec.cloudBacked;
    return {
      ok: false,
      sentCount: 0,
      failedCount: items.length,
      results: [],
      error: hasSaved
        ? 'جارٍ استعادة اتصال واتساب الدائم تلقائياً — يرجى إعادة المحاولة خلال ثوانٍ.'
        : 'واتساب بالخلفية غير مرتبط حالياً — اربط رقمك مرة واحدة فقط لإرسال الحملة بدون فتح واتساب.',
    };
  }

  const safeItems = items.slice(0, 100);
  const safeDelayMs = Math.max(
    2500,
    Math.min(30_000, Math.round((Number(delaySec) || 3) * 1000))
  );
  const results: BatchSendItemResult[] = [];
  let sentCount = 0;
  let failedCount = 0;

  for (let i = 0; i < safeItems.length; i++) {
    const item = safeItems[i];
    const r = await sendBackgroundWhatsAppMessage(uid, item.phone, item.message, idToken);
    results.push({
      id: item.id,
      partyId: item.partyId,
      name: item.name,
      phone: r.phone,
      ok: r.ok,
      messageId: r.messageId,
      error: r.error,
    });
    if (r.ok) sentCount += 1;
    else failedCount += 1;

    if (i < safeItems.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, safeDelayMs));
    }
  }

  return {
    ok: sentCount > 0,
    sentCount,
    failedCount,
    results,
  };
}

// ---------------------------------------------------------------------------
// Smart Accountant WhatsApp Group Auto-Bot & Proactive Advisor
// ---------------------------------------------------------------------------

export const DEFAULT_SMART_GROUP_INVITE_URL =
  'https://chat.whatsapp.com/FQcfoLD8eQvJntWWLzc5wf?s=cl&p=a&iam=2';

export type SmartGroupBotTriggerMode = 'wake_word' | 'keywords' | 'all';

export const DEFAULT_SMART_GROUP_WAKE_WORDS: string[] = [
  'يامحاسب',
  'يا محاسب',
  'المحاسب',
  '@محاسب',
  '@المحاسب',
];

export interface SmartGroupBotLogEntry {
  id: string;
  at: string;
  senderName: string;
  question: string;
  replyPreview: string;
  kind: 'reply' | 'briefing' | 'system';
}

export interface SmartGroupBotStatePayload {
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

export interface SmartGroupMessageContext {
  uid: string;
  groupJid: string;
  groupName: string;
  senderName: string;
  text: string;
  snapshot: Record<string, unknown> | null;
}

export type SmartGroupMessageHandler = (
  ctx: SmartGroupMessageContext
) => Promise<string | null>;

interface InternalGroupBotState {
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
  lastInboundAt: string | null;
  lastInboundPreview: string | null;
  liveSnapshot: Record<string, unknown> | null;
  logs: SmartGroupBotLogEntry[];
}

let registeredSmartGroupHandler: SmartGroupMessageHandler | null = null;
const groupBotStates = new Map<string, InternalGroupBotState>();
const sentBotMessageIds = new Set<string>();
const processedIncomingGroupMsgIds = new Set<string>();
const pdoRequestedMsgIds = new Set<string>();
const sentBotReplyFingerprints = new Map<string, number>();
const groupMetadataCache = new Map<string, { meta: GroupMetadata; fetchedAt: number }>();

const GROUP_META_TTL_MS = 5 * 60 * 1000;
const BOT_REPLY_FINGERPRINT_TTL_MS = 60_000;

function getGroupMetaCacheKey(uid: string, jid: string): string {
  return `${uid}::${String(jid || '').trim().toLowerCase()}`;
}

function setCachedGroupMeta(uid: string, jid: string, meta: GroupMetadata): void {
  const key = getGroupMetaCacheKey(uid, jid);
  groupMetadataCache.set(key, { meta, fetchedAt: Date.now() });
  if (groupMetadataCache.size > 200) {
    const first = groupMetadataCache.keys().next().value;
    if (first) groupMetadataCache.delete(first);
  }
}

function getCachedGroupMeta(uid: string, jid: string): GroupMetadata | undefined {
  const key = getGroupMetaCacheKey(uid, jid);
  const entry = groupMetadataCache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.fetchedAt > GROUP_META_TTL_MS) {
    groupMetadataCache.delete(key);
    return undefined;
  }
  return entry.meta;
}

function invalidateCachedGroupMeta(uid: string, jid: string): void {
  groupMetadataCache.delete(getGroupMetaCacheKey(uid, jid));
}

function makeBotReplyFingerprint(jid: string, text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 96);
  return `${jid.trim().toLowerCase()}::${clean}`;
}

function recordBotReplyFingerprint(jid: string, text: string): void {
  const now = Date.now();
  const fp = makeBotReplyFingerprint(jid, text);
  sentBotReplyFingerprints.set(fp, now + BOT_REPLY_FINGERPRINT_TTL_MS);
  if (sentBotReplyFingerprints.size > 400) {
    for (const [k, exp] of sentBotReplyFingerprints.entries()) {
      if (exp <= now) sentBotReplyFingerprints.delete(k);
    }
  }
}

function isRecentBotReplyEcho(jid: string, text: string): boolean {
  const now = Date.now();
  const fp = makeBotReplyFingerprint(jid, text);
  const exp = sentBotReplyFingerprints.get(fp);
  if (exp && exp > now) return true;
  if (exp) sentBotReplyFingerprints.delete(fp);
  return false;
}

function extractMessageTimestampSec(rawTs: unknown): number {
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) return Math.floor(rawTs);
  if (typeof rawTs === 'bigint') return Number(rawTs);
  if (typeof rawTs === 'string' && /^\d+$/.test(rawTs.trim())) return Number(rawTs.trim());
  if (typeof rawTs === 'object' && rawTs !== null) {
    const obj = rawTs as { toNumber?: () => number; low?: number };
    if (typeof obj.toNumber === 'function') {
      const n = obj.toNumber();
      if (Number.isFinite(n)) return Math.floor(n);
    }
    if (typeof obj.low === 'number' && Number.isFinite(obj.low)) {
      return Math.floor(obj.low);
    }
  }
  return 0;
}

function trackBoundedId(set: Set<string>, id: string | undefined | null) {
  if (!id) return;
  set.add(id);
  if (set.size > 600) {
    const first = set.values().next().value;
    if (first) set.delete(first);
  }
}

export function registerSmartGroupMessageHandler(handler: SmartGroupMessageHandler): void {
  registeredSmartGroupHandler = handler;
}

export function extractWhatsAppGroupInviteCode(rawUrlOrCode: string): string {
  const clean = String(rawUrlOrCode || '').trim();
  if (!clean) return '';
  const urlMatch = clean.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{15,32})/i);
  if (urlMatch?.[1]) return urlMatch[1];
  const bareMatch = clean.match(/^([A-Za-z0-9]{18,32})$/);
  return bareMatch?.[1] || '';
}

function getGroupBotDiskPath(uid: string): string {
  const sessionDir = getSafeUserSessionDir(uid);
  fs.mkdirSync(sessionDir, { recursive: true });
  return path.join(sessionDir, 'group-bot.json');
}

function getGroupBotSnapshotDiskPath(uid: string): string {
  const sessionDir = getSafeUserSessionDir(uid);
  fs.mkdirSync(sessionDir, { recursive: true });
  return path.join(sessionDir, 'group-bot-snapshot.json');
}

function sanitizeWakeWordsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_SMART_GROUP_WAKE_WORDS];
  const cleaned = raw
    .map((x) => (typeof x === 'string' ? x.trim().slice(0, 40) : ''))
    .filter((x) => x.length >= 2);
  if (cleaned.length === 0) return [...DEFAULT_SMART_GROUP_WAKE_WORDS];
  return Array.from(new Set(cleaned)).slice(0, 20);
}

function persistGroupBotState(uid: string, state: InternalGroupBotState, persistSnapshot = false): void {
  try {
    const filePath = getGroupBotDiskPath(uid);
    const serializable = {
      enabled: state.enabled,
      inviteUrl: state.inviteUrl,
      inviteCode: state.inviteCode,
      groupJid: state.groupJid,
      groupName: state.groupName,
      autoDailyBriefing: state.autoDailyBriefing,
      briefingTime: state.briefingTime,
      replyToAllMessages: state.triggerMode === 'all',
      triggerMode: state.triggerMode,
      wakeWords: sanitizeWakeWordsList(state.wakeWords),
      lastBriefingDate: state.lastBriefingDate,
      lastSnapshotAt: state.lastSnapshotAt,
      logs: state.logs.slice(0, 30),
    };
    fs.writeFileSync(filePath, JSON.stringify(serializable, null, 2), 'utf8');
    if (persistSnapshot && state.liveSnapshot) {
      fs.writeFileSync(
        getGroupBotSnapshotDiskPath(uid),
        JSON.stringify(state.liveSnapshot),
        'utf8'
      );
    }
  } catch {
    // ignore disk persistence error
  }
}

function getOrCreateGroupBotState(uid: string): InternalGroupBotState {
  const existing = groupBotStates.get(uid);
  if (existing) return existing;

  const fallback: InternalGroupBotState = {
    enabled: true,
    inviteUrl: DEFAULT_SMART_GROUP_INVITE_URL,
    inviteCode: extractWhatsAppGroupInviteCode(DEFAULT_SMART_GROUP_INVITE_URL),
    groupJid: '120363413979792664@g.us',
    groupName: 'مجموعة النظام',
    autoDailyBriefing: true,
    briefingTime: '09:30',
    replyToAllMessages: true,
    triggerMode: 'all',
    wakeWords: [...DEFAULT_SMART_GROUP_WAKE_WORDS],
    lastBriefingDate: '',
    lastSnapshotAt: null,
    lastInboundAt: null,
    lastInboundPreview: null,
    liveSnapshot: null,
    logs: [],
  };

  try {
    const filePath = getGroupBotDiskPath(uid);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<InternalGroupBotState>;
      if (parsed && typeof parsed === 'object') {
        const inviteUrl =
          typeof parsed.inviteUrl === 'string' && parsed.inviteUrl.trim()
            ? parsed.inviteUrl.trim()
            : DEFAULT_SMART_GROUP_INVITE_URL;
        fallback.enabled = parsed.enabled !== false;
        fallback.inviteUrl = inviteUrl;
        fallback.inviteCode =
          extractWhatsAppGroupInviteCode(inviteUrl) ||
          (typeof parsed.inviteCode === 'string' ? parsed.inviteCode : '');
        fallback.groupJid = typeof parsed.groupJid === 'string' ? parsed.groupJid : '';
        fallback.groupName = typeof parsed.groupName === 'string' ? parsed.groupName : '';
        if (!fallback.groupJid && fallback.inviteCode === 'FQcfoLD8eQvJntWWLzc5wf') {
          fallback.groupJid = '120363413979792664@g.us';
          if (!fallback.groupName) fallback.groupName = 'مجموعة النظام';
        }
        fallback.autoDailyBriefing = parsed.autoDailyBriefing !== false;
        fallback.briefingTime =
          typeof parsed.briefingTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.briefingTime)
            ? parsed.briefingTime
            : '09:30';
        const parsedMode = parsed.triggerMode;
        if (parsedMode === 'wake_word' || parsedMode === 'keywords' || parsedMode === 'all') {
          fallback.triggerMode = parsedMode;
        } else {
          // Preserve explicit replyToAllMessages=false as wake_word, otherwise default to all
          fallback.triggerMode = parsed.replyToAllMessages === false ? 'wake_word' : 'all';
        }
        fallback.replyToAllMessages = fallback.triggerMode === 'all';
        fallback.wakeWords = sanitizeWakeWordsList(parsed.wakeWords);
        fallback.lastBriefingDate =
          typeof parsed.lastBriefingDate === 'string' ? parsed.lastBriefingDate : '';
        fallback.lastSnapshotAt =
          typeof parsed.lastSnapshotAt === 'string' ? parsed.lastSnapshotAt : null;
        fallback.logs = Array.isArray(parsed.logs) ? parsed.logs.slice(0, 30) : [];
      }
    }
    const snapPath = getGroupBotSnapshotDiskPath(uid);
    if (fs.existsSync(snapPath)) {
      const rawSnap = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as Record<string, unknown>;
      if (rawSnap && typeof rawSnap === 'object') {
        fallback.liveSnapshot = rawSnap;
      }
    }
  } catch {
    // use defaults
  }

  groupBotStates.set(uid, fallback);
  return fallback;
}

function formatGroupBotPayload(uid: string): SmartGroupBotStatePayload {
  const st = getOrCreateGroupBotState(uid);
  const rec = userSessions.get(uid);
  const statusSnapshot = rec ? formatStatus(rec) : null;
  const connected = Boolean(statusSnapshot?.connected);
  return {
    enabled: st.enabled,
    inviteUrl: st.inviteUrl,
    inviteCode: st.inviteCode,
    groupJid: st.groupJid,
    groupName: st.groupName,
    autoDailyBriefing: st.autoDailyBriefing,
    briefingTime: st.briefingTime,
    replyToAllMessages: st.triggerMode === 'all',
    triggerMode: st.triggerMode,
    wakeWords: st.wakeWords,
    lastBriefingDate: st.lastBriefingDate,
    lastSnapshotAt: st.lastSnapshotAt,
    connected,
    standby: Boolean(statusSnapshot?.standby),
    peerConflictCount: rec?.peerConflictCount || 0,
    lastInboundAt: st.lastInboundAt,
    lastInboundPreview: st.lastInboundPreview,
    logs: st.logs.slice(0, 20),
  };
}

function appendGroupBotLog(
  uid: string,
  entry: Omit<SmartGroupBotLogEntry, 'id' | 'at'>
): void {
  const st = getOrCreateGroupBotState(uid);
  st.logs = [
    {
      id: `gb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }),
      ...entry,
    },
    ...st.logs,
  ].slice(0, 30);
  persistGroupBotState(uid, st);
}

async function resolveOrJoinGroupByInvite(
  sock: WASocket,
  inviteCode: string,
  existingJid?: string
): Promise<{ groupJid: string; groupName: string } | null> {
  let groupJid = existingJid && existingJid.endsWith('@g.us') ? existingJid : '';
  let groupName = '';

  if (inviteCode) {
    try {
      const info = await withTimeout(sock.groupGetInviteInfo(inviteCode), 9000, null);
      if (info && typeof info.id === 'string') {
        groupJid = info.id.endsWith('@g.us') ? info.id : `${info.id}@g.us`;
        if (typeof info.subject === 'string' && info.subject.trim()) {
          groupName = info.subject.trim();
        }
      }
    } catch {
      // fallback below
    }

    try {
      const accepted = await withTimeout(sock.groupAcceptInvite(inviteCode), 9000, null);
      if (typeof accepted === 'string' && accepted.trim()) {
        groupJid = accepted.endsWith('@g.us') ? accepted : `${accepted}@g.us`;
      }
    } catch {
      // Commonly throws 409 "already a participant" — completely fine!
    }
  }

  if (groupJid && !groupName) {
    try {
      const meta = await withTimeout(sock.groupMetadata(groupJid), 7000, null);
      if (meta?.subject) {
        groupName = meta.subject;
      }
    } catch {
      // ignore metadata lookup failure
    }
  }

  if (!groupJid) {
    try {
      const allGroups = await withTimeout(sock.groupFetchAllParticipating(), 10_000, null);
      if (allGroups && typeof allGroups === 'object') {
        const list = Object.values(allGroups);
        if (existingJid) {
          const found = list.find((g) => g.id === existingJid);
          if (found) {
            groupJid = found.id;
            groupName = found.subject || groupName;
          }
        }
        // Fallback: match participating group whose invite code matches inviteCode
        if (!groupJid && inviteCode) {
          for (const g of list.slice(0, 20)) {
            try {
              const code = await withTimeout(sock.groupInviteCode(g.id), 3500, null);
              if (code && code === inviteCode) {
                groupJid = g.id;
                groupName = g.subject || groupName;
                break;
              }
            } catch {
              // ignore non-admin groups where invite code cannot be fetched
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (!groupJid) return null;
  return {
    groupJid,
    groupName: groupName || 'مجموعة المحاسب الذكي',
  };
}

async function ensureSmartGroupLinkedIfConfigured(uid: string, sock: WASocket): Promise<void> {
  const st = getOrCreateGroupBotState(uid);
  if (!st.enabled) return;
  if (!st.groupJid && st.inviteCode) {
    const resolved = await resolveOrJoinGroupByInvite(sock, st.inviteCode, st.groupJid);
    if (resolved) {
      st.groupJid = resolved.groupJid;
      st.groupName = resolved.groupName;
      persistGroupBotState(uid, st);
    }
  }
  // Pre-warm group metadata cache, participant sessions, and own primary device (:0) session
  // so Baileys v7 resolves participant LIDs, SKDM & PDO immediately
  if (st.groupJid) {
    try {
      const meta = await withTimeout(sock.groupMetadata(st.groupJid), 8000, null);
      if (meta) {
        setCachedGroupMeta(uid, st.groupJid, meta);
        if (meta.subject && !st.groupName) {
          st.groupName = meta.subject;
          persistGroupBotState(uid, st);
        }
      }
      const myPnUser = (sock.user?.id || '').split(':')[0]?.split('@')[0] || '';
      const myLidUser =
        ((sock.user as { lid?: string } | undefined)?.lid || '').split(':')[0]?.split('@')[0] || '';
      const participantTargets = Array.isArray(meta?.participants)
        ? meta.participants
            .map((p) => String(p?.id || '').trim())
            .filter((j) => Boolean(j) && !j.includes(':'))
            .slice(0, 25)
        : [];
      const ownTargets = [
        myPnUser ? `${myPnUser}:0@s.whatsapp.net` : '',
        myLidUser ? `${myLidUser}:0@lid` : '',
        ...participantTargets,
      ].filter(Boolean);
      const assertFn = (
        sock as unknown as { assertSessions?: (jids: string[], force?: boolean) => Promise<boolean> }
      ).assertSessions;
      if (ownTargets.length > 0 && typeof assertFn === 'function') {
        await withTimeout(assertFn(Array.from(new Set(ownTargets)), false), 6000, false);
      }
    } catch {
      // non-fatal warmup error
    }
  }
}

export function unwrapWAMessageContent(raw: unknown, depth = 0): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || depth > 7) return null;
  const m = raw as Record<string, unknown>;
  const wrappers = [
    'deviceSentMessage',
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
    'associatedChildMessage',
    'botInvokeMessage',
    'groupStatusMentionMessage',
  ];
  for (const key of wrappers) {
    const wrapped = m[key] as { message?: unknown } | undefined;
    if (wrapped && typeof wrapped === 'object' && wrapped.message) {
      const inner = unwrapWAMessageContent(wrapped.message, depth + 1);
      if (inner) return inner;
    }
  }
  const protoEdited = (m.protocolMessage as { editedMessage?: unknown } | undefined)?.editedMessage;
  if (protoEdited) {
    const inner = unwrapWAMessageContent(protoEdited, depth + 1);
    if (inner) return inner;
  }
  return m;
}

function resolveIncomingGroupJid(msg: WAMessage): string {
  const keyJid = String(msg.key?.remoteJid || '').trim();
  if (keyJid.endsWith('@g.us')) return keyJid;
  const keyAlt = String((msg.key as { remoteJidAlt?: string } | undefined)?.remoteJidAlt || '').trim();
  if (keyAlt.endsWith('@g.us')) return keyAlt;
  const rawMsg = msg.message as { deviceSentMessage?: { destinationJid?: string } } | undefined;
  const destJid = String(rawMsg?.deviceSentMessage?.destinationJid || '').trim();
  if (destJid.endsWith('@g.us')) return destJid;
  return keyJid || keyAlt;
}

export function extractIncomingTextFromWAMessage(msg: WAMessage): string {
  const m = unwrapWAMessageContent(msg.message);
  if (!m) return '';
  if (typeof m.conversation === 'string' && m.conversation.trim()) {
    return m.conversation.trim();
  }
  const ext = m.extendedTextMessage as { text?: string } | undefined;
  if (typeof ext?.text === 'string' && ext.text.trim()) {
    return ext.text.trim();
  }
  const img = m.imageMessage as { caption?: string } | undefined;
  if (typeof img?.caption === 'string' && img.caption.trim()) {
    return img.caption.trim();
  }
  const vid = m.videoMessage as { caption?: string } | undefined;
  if (typeof vid?.caption === 'string' && vid.caption.trim()) {
    return vid.caption.trim();
  }
  const doc = m.documentMessage as { caption?: string } | undefined;
  if (typeof doc?.caption === 'string' && doc.caption.trim()) {
    return doc.caption.trim();
  }
  const btn = m.buttonsResponseMessage as { selectedDisplayText?: string } | undefined;
  if (typeof btn?.selectedDisplayText === 'string' && btn.selectedDisplayText.trim()) {
    return btn.selectedDisplayText.trim();
  }
  const tplBtn = m.templateButtonReplyMessage as { selectedDisplayText?: string } | undefined;
  if (typeof tplBtn?.selectedDisplayText === 'string' && tplBtn.selectedDisplayText.trim()) {
    return tplBtn.selectedDisplayText.trim();
  }
  const listResp = m.listResponseMessage as { title?: string } | undefined;
  if (typeof listResp?.title === 'string' && listResp.title.trim()) {
    return listResp.title.trim();
  }
  return '';
}

function isBotFormattedOutput(text: string): boolean {
  const clean = text.trim();
  return (
    clean.startsWith('🤖') ||
    clean.startsWith('📊 *التقرير الذكي') ||
    clean.startsWith('*المحاسب الذكي') ||
    clean.includes('*المحاسب الذكي*') ||
    clean.includes('*المحاسب الذكي —') ||
    clean.includes('المحاسب الذكي — AMH') ||
    clean.includes('تم ربط المحاسب الذكي بالمجموعة')
  );
}

function isMessageQuotingBot(msg: WAMessage): boolean {
  const m = unwrapWAMessageContent(msg.message);
  if (!m) return false;
  const contextHolder =
    (m.extendedTextMessage as { contextInfo?: Record<string, unknown> } | undefined)?.contextInfo ||
    (m.imageMessage as { contextInfo?: Record<string, unknown> } | undefined)?.contextInfo ||
    (m.videoMessage as { contextInfo?: Record<string, unknown> } | undefined)?.contextInfo ||
    (m.documentMessage as { contextInfo?: Record<string, unknown> } | undefined)?.contextInfo;
  if (!contextHolder) return false;
  const stanzaId = typeof contextHolder.stanzaId === 'string' ? contextHolder.stanzaId : '';
  if (stanzaId && sentBotMessageIds.has(stanzaId)) return true;
  const quoted = contextHolder.quotedMessage as Record<string, unknown> | undefined;
  if (quoted) {
    const qText =
      (typeof quoted.conversation === 'string' ? quoted.conversation : '') ||
      (typeof (quoted.extendedTextMessage as { text?: string } | undefined)?.text === 'string'
        ? (quoted.extendedTextMessage as { text?: string }).text!
        : '');
    if (qText && isBotFormattedOutput(qText)) return true;
  }
  return false;
}

function normalizeWakeComparison(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchAndStripWakeWords(
  rawText: string,
  wakeWords: string[]
): { matched: boolean; matchedWord?: string; strippedText: string } {
  const clean = String(rawText || '').trim();
  const candidates = new Set<string>(sanitizeWakeWordsList(wakeWords));
  // Expand "يامحاسب" <-> "يا محاسب" <-> "ي محاسب" seamlessly
  for (const w of Array.from(candidates)) {
    const normW = normalizeWakeComparison(w);
    if (normW.startsWith('يا') && !normW.startsWith('يا ') && normW.length > 3) {
      candidates.add(`يا ${normW.slice(2)}`);
      candidates.add(`ي ${normW.slice(2)}`);
    } else if (normW.startsWith('يا ') && normW.length > 4) {
      candidates.add(`يا${normW.slice(3)}`);
      candidates.add(`ي ${normW.slice(3)}`);
    }
  }

  // Build normalized candidate list sorted longest-first
  const normCandidates = Array.from(candidates)
    .map((w) => ({ raw: w, norm: normalizeWakeComparison(w) }))
    .filter((x) => x.norm.length >= 2)
    .sort((a, b) => b.norm.length - a.norm.length);

  // Build flexible Arabic pattern for a normalized wake word so diacritics/Alef/Ya forms match inside original string
  const toFlexArabicRegex = (normWord: string): RegExp => {
    const mapped = Array.from(normWord)
      .map((ch) => {
        if (ch === 'ا') return '[أإآٱا][\\u064B-\\u065F\\u0670\\u0640]*';
        if (ch === 'ه') return '[ةه][\\u064B-\\u065F\\u0670\\u0640]*';
        if (ch === 'ي') return '[يى][\\u064B-\\u065F\\u0670\\u0640]*';
        if (ch === ' ') return '\\s*';
        return `${escapeRegexLiteral(ch)}[\\u064B-\\u065F\\u0670\\u0640]*`;
      })
      .join('');
    return new RegExp(`(?:^|[\\s،,:؛!؟\\-()])(${mapped})(?=$|[\\s،,:؛!؟\\-()])`, 'iu');
  };

  for (const cand of normCandidates) {
    const rx = toFlexArabicRegex(cand.norm);
    const m = clean.match(rx);
    if (m && m[1]) {
      const stripped = clean
        .replace(rx, ' ')
        .replace(/^[\s،,:؛\-]+/, '')
        .replace(/[\s،,:؛\-]+$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        matched: true,
        matchedWord: cand.raw,
        strippedText: stripped,
      };
    }
  }

  return { matched: false, strippedText: clean };
}

export function buildWakeWordQuickHelpReply(
  companyName: string,
  wakeWords: string[]
): string {
  const primaryWake = wakeWords[0] || 'يامحاسب';
  return [
    `🤖 *أهلاً بك! المحاسب الذكي جاهز لخدمتك* (${companyName})`,
    `نادِني بكلمة *${primaryWake}* متبوعةً بسؤالك وسأرد عليك فوراً بالبيانات الحية:`,
    '',
    `• *${primaryWake} كم السيولة والصناديق؟*`,
    `• *${primaryWake} كم باقي عند [اسم العميل]؟*`,
    `• *${primaryWake} كم سعر شراء [اسم الصنف]؟*`,
    `• *${primaryWake} من يجب تحصيله اليوم؟*`,
    `• *${primaryWake} النواقص والراكد وفواتير الآجل*`,
    '',
    `💡 يمكنك أيضاً *الرد (اقتباس)* مباشرة على أي رسالة سابقة مني لاستكمال الحوار بدون تكرار كلمة النداء.`,
  ].join('\n');
}

export function evaluateGroupBotInvocation(
  text: string,
  options: {
    triggerMode?: SmartGroupBotTriggerMode;
    replyToAllMessages?: boolean;
    wakeWords?: string[];
    isReplyToBot?: boolean;
  }
): {
  shouldReply: boolean;
  isWakeOnly: boolean;
  cleanedQuestion: string;
  matchedBy: 'wake_word' | 'reply_to_bot' | 'keyword' | 'all' | 'none';
} {
  const clean = String(text || '').trim();
  if (clean.length < 1 || isBotFormattedOutput(clean)) {
    return { shouldReply: false, isWakeOnly: false, cleanedQuestion: clean, matchedBy: 'none' };
  }

  const wakeWords = sanitizeWakeWordsList(options.wakeWords);
  const wakeRes = matchAndStripWakeWords(clean, wakeWords);
  const mode: SmartGroupBotTriggerMode =
    options.triggerMode || (options.replyToAllMessages === false ? 'wake_word' : 'all');

  if (wakeRes.matched) {
    return {
      shouldReply: true,
      isWakeOnly: wakeRes.strippedText.length < 2,
      cleanedQuestion: wakeRes.strippedText,
      matchedBy: 'wake_word',
    };
  }

  if (options.isReplyToBot) {
    return {
      shouldReply: true,
      isWakeOnly: false,
      cleanedQuestion: clean,
      matchedBy: 'reply_to_bot',
    };
  }

  if (mode === 'all') {
    return {
      shouldReply: true,
      isWakeOnly: false,
      cleanedQuestion: clean,
      matchedBy: 'all',
    };
  }

  if (mode === 'keywords') {
    const hasAccountingKeyword =
      /محاسب|تقرير|تحصيل|ديون|دين|متأخر|متاخر|راكد|نفاذ|ناقص|نواقص|فواتير|آجل|اجل|رصيد|صندوق|سيولة|سيوله|مبيعات|أرباح|ارباح|توصيات|باقي|سعر|شراء|تكلفة|تكلفه|حساب|؟|\?/.test(
        clean
      );
    return {
      shouldReply: hasAccountingKeyword,
      isWakeOnly: false,
      cleanedQuestion: clean,
      matchedBy: hasAccountingKeyword ? 'keyword' : 'none',
    };
  }

  return { shouldReply: false, isWakeOnly: false, cleanedQuestion: clean, matchedBy: 'none' };
}

export function shouldTriggerGroupBotReply(
  text: string,
  replyToAllMessages: boolean,
  triggerMode?: SmartGroupBotTriggerMode,
  wakeWords?: string[]
): boolean {
  return evaluateGroupBotInvocation(text, {
    triggerMode,
    replyToAllMessages,
    wakeWords,
  }).shouldReply;
}

async function handleIncomingSmartGroupMessage(
  rec: UserWaSession,
  sock: WASocket,
  myGen: number,
  incomingMsg: WAMessage
): Promise<void> {
  if (rec.socketGen !== myGen || rec.sock !== sock) return;
  const remoteJid = resolveIncomingGroupJid(incomingMsg);
  if (!remoteJid.endsWith('@g.us')) return;

  const msgId = incomingMsg.key?.id || '';
  if (msgId && (sentBotMessageIds.has(msgId) || processedIncomingGroupMsgIds.has(msgId))) {
    return;
  }

  const st = getOrCreateGroupBotState(rec.uid);
  if (!st.enabled) {
    pushLifecycleEvent(rec, `groupSkip bot-disabled jid=${remoteJid}`);
    return;
  }

  if (!st.groupJid && st.inviteCode) {
    await ensureSmartGroupLinkedIfConfigured(rec.uid, sock);
  }

  let normalizedTarget = String(st.groupJid || '').trim().toLowerCase();
  const normalizedIncoming = remoteJid.trim().toLowerCase();

  // If the incoming group JID differs from the stored groupJid (e.g. multiple groups with the same name
  // "مجموعة النظام" or groupJid not yet resolved), check the incoming group's subject and auto-bind if it matches!
  if (!normalizedTarget || normalizedTarget !== normalizedIncoming) {
    try {
      let meta = getCachedGroupMeta(rec.uid, remoteJid);
      if (!meta) {
        const fetched = await withTimeout(sock.groupMetadata(remoteJid), 5000, null);
        if (fetched) {
          meta = fetched;
          setCachedGroupMeta(rec.uid, remoteJid, fetched);
        }
      }
      const incomingSubject = String(meta?.subject || '').trim();
      const targetSubject = String(st.groupName || '').trim();
      if (
        !normalizedTarget ||
        (incomingSubject && targetSubject && incomingSubject === targetSubject)
      ) {
        st.groupJid = remoteJid;
        if (incomingSubject) st.groupName = incomingSubject;
        persistGroupBotState(rec.uid, st);
        normalizedTarget = normalizedIncoming;
      }
    } catch {
      // ignore metadata lookup error
    }
  }

  if (!normalizedTarget || normalizedTarget !== normalizedIncoming) {
    pushLifecycleEvent(
      rec,
      `groupSkip other-group in=${normalizedIncoming.slice(0, 22)} target=${normalizedTarget.slice(0, 22)}`
    );
    return;
  }

  const text = extractIncomingTextFromWAMessage(incomingMsg);
  if (!text) {
    const stubType = incomingMsg.messageStubType;
    const msgKeys = incomingMsg.message ? Object.keys(incomingMsg.message).join(',') : 'none';
    pushGroupDebugEvent(
      rec,
      `groupNoText msgId=${msgId} fromMe=${Boolean(incomingMsg.key?.fromMe)} stub=${stubType ?? 'none'} keys=${msgKeys}`
    );
    // Immediately (0ms) fire PDO PLACEHOLDER_MESSAGE_RESEND to primary phone (:0), PLUS schedule
    // a 2.2s On-Demand History Catchup if cleartext still hasn't arrived!
    const isCiphertextStub = !incomingMsg.message || Number(stubType) === 2;
    if (
      isCiphertextStub &&
      incomingMsg.key?.id &&
      incomingMsg.key?.remoteJid &&
      !pdoRequestedMsgIds.has(incomingMsg.key.id)
    ) {
      const pendingMsgId = incomingMsg.key.id;
      trackBoundedId(pdoRequestedMsgIds, pendingMsgId);
      const sockWithPdo = sock as unknown as {
        sendPeerDataOperationMessage?: (pdo: {
          placeholderMessageResendRequest: Array<{
            messageKey: {
              remoteJid: string;
              fromMe: boolean;
              id: string;
              participant?: string;
            };
          }>;
          peerDataOperationRequestType: number;
        }) => Promise<unknown>;
        requestPlaceholderResend?: (key: WAMessage['key'], msgData?: unknown) => Promise<unknown>;
        fetchMessageHistory?: (
          count: number,
          oldestMsgKey: WAMessage['key'],
          oldestMsgTimestampMs: number
        ) => Promise<unknown>;
      };
      const rawParticipant = String(
        incomingMsg.key.participant ||
          (incomingMsg.key as { participantAlt?: string }).participantAlt ||
          ''
      ).trim();
      const normalizedParticipant = rawParticipant
        ? rawParticipant.replace(/:\d+@/, '@')
        : undefined;
      const cleanPdoKey = {
        remoteJid: String(incomingMsg.key.remoteJid || remoteJid),
        fromMe: Boolean(incomingMsg.key.fromMe),
        id: pendingMsgId,
        ...(normalizedParticipant ? { participant: normalizedParticipant } : {}),
      };
      // 1. Instant 0ms PDO direct dispatch (bypasses Baileys' 5s delay!)
      if (typeof sockWithPdo.sendPeerDataOperationMessage === 'function') {
        void sockWithPdo
          .sendPeerDataOperationMessage({
            placeholderMessageResendRequest: [{ messageKey: cleanPdoKey }],
            peerDataOperationRequestType: 4,
          })
          .then(() => {
            pushGroupDebugEvent(rec, `pdoInstantSent msgId=${pendingMsgId.slice(0, 12)}`);
          })
          .catch(() => {});
      }
      // 2. Baileys metadata-preserving PDO fallback
      if (typeof sockWithPdo.requestPlaceholderResend === 'function') {
        void sockWithPdo
          .requestPlaceholderResend(cleanPdoKey, {
            key: incomingMsg.key,
            messageTimestamp: incomingMsg.messageTimestamp,
            pushName: incomingMsg.pushName,
            participant: incomingMsg.participant,
          })
          .catch(() => {});
      }
      // 3. 2.2s On-Demand History Catchup if PDO hasn't resolved yet
      const msgSec = extractMessageTimestampSec(incomingMsg.messageTimestamp);
      const anchorTsMs = (msgSec > 0 ? msgSec + 15 : Math.floor(Date.now() / 1000) + 15) * 1000;
      setTimeout(() => {
        if (rec.socketGen !== myGen || rec.sock !== sock || rec.status !== 'connected') return;
        if (processedIncomingGroupMsgIds.has(pendingMsgId)) return;
        if (typeof sockWithPdo.fetchMessageHistory === 'function') {
          void sockWithPdo
            .fetchMessageHistory(8, cleanPdoKey, anchorTsMs)
            .then(() => {
              pushGroupDebugEvent(rec, `historyCatchupSent msgId=${pendingMsgId.slice(0, 12)}`);
            })
            .catch(() => {});
        }
      }, 2200);
    }
    return;
  }

  st.lastInboundAt = new Date().toISOString();
  st.lastInboundPreview = text.slice(0, 80);

  if (isRecentBotReplyEcho(remoteJid, text)) {
    pushGroupDebugEvent(rec, `groupSkip echo msgId=${msgId}`);
    return;
  }

  const isReplyToBot = isMessageQuotingBot(incomingMsg);
  const invocation = evaluateGroupBotInvocation(text, {
    triggerMode: st.triggerMode,
    replyToAllMessages: st.replyToAllMessages,
    wakeWords: st.wakeWords,
    isReplyToBot,
  });

  if (!invocation.shouldReply) {
    pushGroupDebugEvent(
      rec,
      `groupIgnored mode=${st.triggerMode} text="${text.slice(0, 32)}"`
    );
    return;
  }

  trackBoundedId(processedIncomingGroupMsgIds, msgId);
  pushGroupDebugEvent(
    rec,
    `groupTrigger via=${invocation.matchedBy} fromMe=${Boolean(incomingMsg.key?.fromMe)} q="${text.slice(0, 40)}"`
  );

  // Send read/delivery receipt & composing indicator so the user sees immediate responsiveness
  if (incomingMsg.key) {
    void sock.readMessages([incomingMsg.key]).catch(() => {});
  }
  void sock.sendPresenceUpdate('composing', st.groupJid).catch(() => {});

  // Ensure liveSnapshot is loaded from disk if memory was empty after restart
  if (!st.liveSnapshot) {
    try {
      const snapPath = getGroupBotSnapshotDiskPath(rec.uid);
      if (fs.existsSync(snapPath)) {
        const rawSnap = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as Record<string, unknown>;
        if (rawSnap && typeof rawSnap === 'object') {
          st.liveSnapshot = rawSnap;
        }
      }
    } catch {
      // ignore
    }
  }

  const senderName =
    (typeof incomingMsg.pushName === 'string' && incomingMsg.pushName.trim()) ||
    (incomingMsg.key?.fromMe ? 'الإدارة' : 'عضو المجموعة');
  const companyName = String(st.liveSnapshot?.companyName || 'AMH للمحاسبة');

  let replyText: string | null = null;
  if (invocation.isWakeOnly) {
    replyText = buildWakeWordQuickHelpReply(companyName, st.wakeWords);
  } else {
    if (!registeredSmartGroupHandler) {
      void sock.sendPresenceUpdate('paused', st.groupJid).catch(() => {});
      return;
    }
    replyText = await registeredSmartGroupHandler({
      uid: rec.uid,
      groupJid: st.groupJid,
      groupName: st.groupName || 'مجموعة المحاسب الذكي',
      senderName,
      text: invocation.cleanedQuestion,
      snapshot: st.liveSnapshot,
    });
  }

  void sock.sendPresenceUpdate('paused', st.groupJid).catch(() => {});
  if (!replyText || !replyText.trim()) return;
  if (rec.socketGen !== myGen || rec.sock !== sock) return;

  const cleanReply = replyText.trim().slice(0, 3950);
  // Record fingerprint BEFORE sending so an immediate linked-device echo can never trigger a reply loop
  recordBotReplyFingerprint(st.groupJid, cleanReply);

  let sent: WAMessage | undefined;
  try {
    sent = await withTimeout(
      sock.sendMessage(st.groupJid, { text: cleanReply }, { quoted: incomingMsg }),
      8500,
      undefined
    );
    if (!sent) {
      sent = await sock.sendMessage(st.groupJid, { text: cleanReply });
    }
  } catch (quoteErr) {
    // Retry immediately without quoted context so group replies arrive cleanly
    console.warn(
      '[AMH WA GroupBot] Quoted send failed, retrying direct group send:',
      quoteErr instanceof Error ? quoteErr.message : String(quoteErr)
    );
    sent = await sock.sendMessage(st.groupJid, { text: cleanReply });
  }

  rememberRawMessage(sent);
  trackBoundedId(sentBotMessageIds, sent?.key?.id);
  rec.sentTotal += 1;
  scheduleCloudSessionSync(rec, 2500);
  pushGroupDebugEvent(
    rec,
    `groupReplied via=${invocation.matchedBy} sentId=${sent?.key?.id || ''}`
  );

  appendGroupBotLog(rec.uid, {
    senderName,
    question: text.slice(0, 140),
    replyPreview: cleanReply.replace(/\s+/g, ' ').slice(0, 180),
    kind: 'reply',
  });
}

export function isOwnSelfChatMessage(sock: WASocket, msg: WAMessage): boolean {
  if (!msg?.key?.fromMe) return false;
  const rJid = String(msg.key?.remoteJid || '').trim();
  if (!rJid || rJid.endsWith('@g.us') || rJid === 'status@broadcast') return false;
  const rAlt = String((msg.key as { remoteJidAlt?: string } | undefined)?.remoteJidAlt || '').trim();
  const mePnUser = (sock.user?.id || '').split(':')[0]?.split('@')[0] || '';
  const meLidUser =
    ((sock.user as { lid?: string } | undefined)?.lid || '').split(':')[0]?.split('@')[0] || '';
  const rUser = rJid.split(':')[0]?.split('@')[0] || '';
  const rAltUser = rAlt.split(':')[0]?.split('@')[0] || '';
  return Boolean(
    (mePnUser && (rUser === mePnUser || rAltUser === mePnUser)) ||
      (meLidUser && (rUser === meLidUser || rAltUser === meLidUser))
  );
}

async function handleIncomingSelfChatCommand(
  rec: UserWaSession,
  sock: WASocket,
  myGen: number,
  incomingMsg: WAMessage
): Promise<void> {
  if (rec.socketGen !== myGen || rec.sock !== sock) return;
  const remoteJid = String(incomingMsg.key?.remoteJid || '').trim();
  if (!remoteJid) return;
  const msgId = incomingMsg.key?.id || '';
  if (msgId && (sentBotMessageIds.has(msgId) || processedIncomingGroupMsgIds.has(msgId))) {
    return;
  }

  const st = getOrCreateGroupBotState(rec.uid);
  if (!st.enabled) return;

  const text = extractIncomingTextFromWAMessage(incomingMsg);
  if (!text || isBotFormattedOutput(text) || isRecentBotReplyEcho(remoteJid, text)) return;

  // Strict wake-word guard in self-chat ("مراسلة نفسك"): ONLY answer messages explicitly calling the accountant
  const wakeRes = matchAndStripWakeWords(text, st.wakeWords);
  if (!wakeRes.matched) return;

  trackBoundedId(processedIncomingGroupMsgIds, msgId);
  st.lastInboundAt = new Date().toISOString();
  st.lastInboundPreview = `[خاص] ${text.slice(0, 72)}`;

  if (!st.liveSnapshot) {
    try {
      const snapPath = getGroupBotSnapshotDiskPath(rec.uid);
      if (fs.existsSync(snapPath)) {
        const rawSnap = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as Record<string, unknown>;
        if (rawSnap && typeof rawSnap === 'object') st.liveSnapshot = rawSnap;
      }
    } catch {
      // ignore
    }
  }

  const companyName = String(st.liveSnapshot?.companyName || 'AMH للمحاسبة');
  let replyText: string | null = null;
  if (wakeRes.strippedText.length < 2) {
    replyText = buildWakeWordQuickHelpReply(companyName, st.wakeWords);
  } else if (registeredSmartGroupHandler) {
    replyText = await registeredSmartGroupHandler({
      uid: rec.uid,
      groupJid: remoteJid,
      groupName: 'المحادثة المباشرة',
      senderName: 'الإدارة (مراسلة نفسك)',
      text: wakeRes.strippedText,
      snapshot: st.liveSnapshot,
    });
  }

  if (!replyText || !replyText.trim() || rec.socketGen !== myGen || rec.sock !== sock) return;
  const cleanReply = replyText.trim().slice(0, 3950);
  recordBotReplyFingerprint(remoteJid, cleanReply);

  let sent: WAMessage | undefined;
  try {
    sent = await sock.sendMessage(remoteJid, { text: cleanReply }, { quoted: incomingMsg });
  } catch {
    sent = await sock.sendMessage(remoteJid, { text: cleanReply });
  }
  rememberRawMessage(sent);
  trackBoundedId(sentBotMessageIds, sent?.key?.id);
  rec.sentTotal += 1;
  pushGroupDebugEvent(rec, `selfChatReplied sentId=${sent?.key?.id || ''}`);
  appendGroupBotLog(rec.uid, {
    senderName: 'مراسلة نفسك',
    question: text.slice(0, 140),
    replyPreview: cleanReply.replace(/\s+/g, ' ').slice(0, 180),
    kind: 'reply',
  });
}

export function getSmartGroupBotStatus(uid: string, idToken?: string): SmartGroupBotStatePayload {
  ensureSessionWatchdog();
  const st = getOrCreateGroupBotState(uid);
  const rec = getOrCreateSessionRecord(uid, idToken);
  if (idToken) {
    rec.lastClientActivityAt = Date.now();
  }
  const reclaimCooldownMs = Math.min(180_000, 25_000 * Math.max(1, rec.peerConflictCount));
  if (
    st.enabled &&
    idToken &&
    !rec.manualDisconnect &&
    (!rec.sock || rec.status !== 'connected' || !isSocketHealthy(rec.sock)) &&
    !rec.connectingLock &&
    !rec.inFlightConnect &&
    !rec.reconnectTimer &&
    (!rec.yieldedToPeer || (rec.yieldedAt > 0 && Date.now() - rec.yieldedAt > reclaimCooldownMs)) &&
    (hasValidRegisteredCreds(rec.sessionDir) || Boolean(rec.lastIdToken))
  ) {
    rec.yieldedToPeer = false;
    rec.yieldedAt = 0;
    void connectBackgroundWhatsApp(uid, {}, idToken || rec.lastIdToken || undefined).catch(() => {});
  }
  return formatGroupBotPayload(uid);
}

export async function linkSmartGroupBot(
  uid: string,
  input: {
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
  },
  idToken?: string
): Promise<{ ok: boolean; status: SmartGroupBotStatePayload; error?: string }> {
  const st = getOrCreateGroupBotState(uid);

  if (typeof input.inviteUrl === 'string' && input.inviteUrl.trim()) {
    const nextUrl = input.inviteUrl.trim();
    const nextCode = extractWhatsAppGroupInviteCode(nextUrl);
    if (!nextCode && !(typeof input.groupJid === 'string' && input.groupJid.endsWith('@g.us'))) {
      return {
        ok: false,
        status: formatGroupBotPayload(uid),
        error: 'رابط مجموعة واتساب غير صالح — يرجى لصق رابط دعوة المجموعة الكامل (chat.whatsapp.com/...).',
      };
    }
    if (nextCode && nextCode !== st.inviteCode && !input.groupJid) {
      st.groupJid = '';
      st.groupName = '';
    }
    st.inviteUrl = nextUrl;
    if (nextCode) st.inviteCode = nextCode;
  }

  if (typeof input.groupJid === 'string' && input.groupJid.endsWith('@g.us')) {
    st.groupJid = input.groupJid.trim();
    if (typeof input.groupName === 'string' && input.groupName.trim()) {
      st.groupName = input.groupName.trim();
    }
  }

  if (typeof input.enabled === 'boolean') st.enabled = input.enabled;
  if (typeof input.autoDailyBriefing === 'boolean') st.autoDailyBriefing = input.autoDailyBriefing;
  if (
    input.triggerMode === 'wake_word' ||
    input.triggerMode === 'keywords' ||
    input.triggerMode === 'all'
  ) {
    st.triggerMode = input.triggerMode;
    st.replyToAllMessages = input.triggerMode === 'all';
  } else if (typeof input.replyToAllMessages === 'boolean') {
    st.replyToAllMessages = input.replyToAllMessages;
    st.triggerMode = input.replyToAllMessages ? 'all' : 'wake_word';
  }
  if (Array.isArray(input.wakeWords)) {
    st.wakeWords = sanitizeWakeWordsList(input.wakeWords);
  }
  if (typeof input.briefingTime === 'string' && /^\d{2}:\d{2}$/.test(input.briefingTime)) {
    st.briefingTime = input.briefingTime;
  }

  persistGroupBotState(uid, st);

  const rec = getOrCreateSessionRecord(uid, idToken);
  if (idToken) {
    rec.lastClientActivityAt = Date.now();
  }
  if (input.reclaimSession) {
    rec.yieldedToPeer = false;
    rec.yieldedAt = 0;
    rec.peerConflictCount = 0;
    if (!rec.sock || !isSocketHealthy(rec.sock)) {
      forceResetHungConnect(rec);
    }
  }
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    return {
      ok: false,
      status: formatGroupBotPayload(uid),
      error:
        'واتساب بالخلفية غير متصل حالياً — اربط رقمك في الإعدادات أولاً ثم اضغط ربط المجموعة.',
    };
  }

  let resolved: { groupJid: string; groupName: string } | null = null;
  if (typeof input.groupJid === 'string' && input.groupJid.endsWith('@g.us')) {
    let resolvedName = input.groupName?.trim() || st.groupName;
    if (!resolvedName) {
      try {
        const meta = await withTimeout(rec.sock.groupMetadata(input.groupJid), 7000, null);
        if (meta?.subject) resolvedName = meta.subject;
      } catch {
        // ignore
      }
    }
    resolved = {
      groupJid: input.groupJid.trim(),
      groupName: resolvedName || 'مجموعة المحاسب الذكي',
    };
  } else {
    resolved = await resolveOrJoinGroupByInvite(rec.sock, st.inviteCode, st.groupJid);
  }

  if (!resolved) {
    return {
      ok: false,
      status: formatGroupBotPayload(uid),
      error:
        'تعذر الوصول للمجموعة من هذا الرابط — تأكد أن رابط الدعوة ما زال فعالاً أو اختر المجموعة مباشرة من قائمة مجموعاتك أدناه.',
    };
  }

  st.groupJid = resolved.groupJid;
  st.groupName = resolved.groupName;
  persistGroupBotState(uid, st);

  // Immediately reset stale outbound sender-key-memory for this group AND hydrate participant + :0 sessions
  try {
    await (
      rec.sock.authState?.keys as SignalKeyStore | undefined
    )?.set?.({ 'sender-key-memory': { [st.groupJid]: null } });
  } catch {
    // non-fatal
  }
  await ensureSmartGroupLinkedIfConfigured(uid, rec.sock);

  if (input.sendWelcomeToGroup) {
    const companyName = String(st.liveSnapshot?.companyName || 'AMH للمحاسبة');
    const primaryWake = st.wakeWords[0] || 'يامحاسب';
    const welcomeText = [
      `🤖 *تم ربط المحاسب الذكي بالمجموعة بنجاح* (${companyName})`,
      `يمكن لأي عضو استدعائي في أي وقت بكتابة *${primaryWake}* ثم السؤال، مثل:`,
      `• *${primaryWake} كم السيولة والصناديق؟*`,
      `• *${primaryWake} كم باقي عند [اسم العميل]؟*`,
      `• *${primaryWake} كم سعر شراء [اسم الصنف]؟*`,
      `• *${primaryWake} من يجب تحصيله اليوم؟*`,
    ].join('\n');
    try {
      await sendSmartGroupMessage(uid, welcomeText, 'system', idToken);
    } catch {
      // ignore welcome send error
    }
  }

  appendGroupBotLog(uid, {
    senderName: 'النظام',
    question: `ربط المجموعة (${resolved.groupName})`,
    replyPreview: `تم ربط المحاسب الذكي بالمجموعة بنجاح (نداء التفعيل: ${st.wakeWords[0] || 'يامحاسب'}).`,
    kind: 'system',
  });

  return {
    ok: true,
    status: formatGroupBotPayload(uid),
  };
}

export async function listParticipatingWhatsAppGroups(
  uid: string,
  idToken?: string
): Promise<{
  ok: boolean;
  groups: Array<{ jid: string; name: string; participantsCount: number }>;
  error?: string;
}> {
  const rec = getOrCreateSessionRecord(uid, idToken);
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    return {
      ok: false,
      groups: [],
      error: 'واتساب بالخلفية غير متصل حالياً — اربط رقمك أولاً لعرض المجموعات.',
    };
  }
  try {
    const allGroups = await withTimeout(rec.sock.groupFetchAllParticipating(), 12_000, null);
    if (!allGroups || typeof allGroups !== 'object') {
      return { ok: true, groups: [] };
    }
    const groups = Object.values(allGroups)
      .filter((g) => g && typeof g.id === 'string' && g.id.endsWith('@g.us'))
      .map((g) => ({
        jid: g.id,
        name: g.subject || g.id,
        participantsCount: Array.isArray(g.participants) ? g.participants.length : 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return { ok: true, groups };
  } catch (err) {
    return {
      ok: false,
      groups: [],
      error: err instanceof Error ? err.message : 'تعذر جلب قائمة المجموعات.',
    };
  }
}

export async function testSmartGroupBotReply(
  uid: string,
  question: string,
  overrideSnapshot?: Record<string, unknown> | null,
  options?: { sendToGroup?: boolean; idToken?: string }
): Promise<{
  ok: boolean;
  reply: string;
  sentToGroup?: boolean;
  status?: SmartGroupBotStatePayload;
  error?: string;
}> {
  const cleanQ = String(question || '').trim();
  if (!cleanQ) {
    return { ok: false, reply: '', error: 'اكتب سؤالاً لتجربة رد المحاسب الذكي.' };
  }
  if (!registeredSmartGroupHandler) {
    return { ok: false, reply: '', error: 'معالج المحاسب الذكي غير مهيأ على الخادم.' };
  }
  const st = getOrCreateGroupBotState(uid);
  if (overrideSnapshot && typeof overrideSnapshot === 'object') {
    st.liveSnapshot = overrideSnapshot;
    st.lastSnapshotAt = new Date().toISOString();
    persistGroupBotState(uid, st, true);
  }
  const wakeRes = matchAndStripWakeWords(cleanQ, st.wakeWords);
  const companyName = String(st.liveSnapshot?.companyName || 'AMH للمحاسبة');
  const reply =
    wakeRes.matched && wakeRes.strippedText.length < 2
      ? buildWakeWordQuickHelpReply(companyName, st.wakeWords)
      : await registeredSmartGroupHandler({
          uid,
          groupJid: st.groupJid || 'test@g.us',
          groupName: st.groupName || 'مجموعة المحاسب الذكي',
          senderName: 'تجربة الإدارة',
          text: wakeRes.matched ? wakeRes.strippedText : cleanQ,
          snapshot: st.liveSnapshot,
        });
  const finalReply =
    reply ||
    'تم استلام السؤال لكن المحاسب الذكي لم يُرجع رداً (تأكد من تفعيل الردود ومزامنة البيانات).';

  let sentToGroup = false;
  if (options?.sendToGroup && reply) {
    const sendRes = await sendSmartGroupMessage(uid, finalReply, 'system', options.idToken);
    sentToGroup = sendRes.ok;
  } else {
    appendGroupBotLog(uid, {
      senderName: 'تجربة الإدارة',
      question: cleanQ.slice(0, 140),
      replyPreview: finalReply.replace(/\s+/g, ' ').slice(0, 180),
      kind: 'reply',
    });
  }

  return {
    ok: true,
    reply: finalReply,
    sentToGroup,
    status: formatGroupBotPayload(uid),
  };
}

export async function syncSmartGroupBotSnapshot(
  uid: string,
  snapshot: Record<string, unknown>,
  config?: Partial<{
    enabled: boolean;
    inviteUrl: string;
    autoDailyBriefing: boolean;
    briefingTime: string;
    replyToAllMessages: boolean;
    triggerMode: SmartGroupBotTriggerMode;
    wakeWords: string[];
    lastBriefingDate: string;
  }>,
  idToken?: string
): Promise<SmartGroupBotStatePayload> {
  ensureSessionWatchdog();
  const st = getOrCreateGroupBotState(uid);
  const incomingEmpty = isSnapshotEmpty(snapshot);
  let hasNonEmptyExisting = Boolean(st.liveSnapshot && !isSnapshotEmpty(st.liveSnapshot));
  if (!hasNonEmptyExisting) {
    try {
      const snapPath = getGroupBotSnapshotDiskPath(uid);
      if (fs.existsSync(snapPath)) {
        const diskSnap = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as Record<string, unknown>;
        if (!isSnapshotEmpty(diskSnap)) {
          st.liveSnapshot = diskSnap;
          hasNonEmptyExisting = true;
        }
      }
    } catch {
      // ignore disk check error
    }
  }
  const shouldWriteSnapshot = !incomingEmpty || !hasNonEmptyExisting;
  if (shouldWriteSnapshot) {
    st.liveSnapshot = snapshot;
    st.lastSnapshotAt = new Date().toISOString();
  }

  if (config) {
    if (typeof config.enabled === 'boolean') st.enabled = config.enabled;
    if (typeof config.autoDailyBriefing === 'boolean') {
      st.autoDailyBriefing = config.autoDailyBriefing;
    }
    if (
      config.triggerMode === 'wake_word' ||
      config.triggerMode === 'keywords' ||
      config.triggerMode === 'all'
    ) {
      st.triggerMode = config.triggerMode;
      st.replyToAllMessages = config.triggerMode === 'all';
    } else if (typeof config.replyToAllMessages === 'boolean') {
      st.replyToAllMessages = config.replyToAllMessages;
      if (config.replyToAllMessages) st.triggerMode = 'all';
    }
    if (Array.isArray(config.wakeWords)) {
      st.wakeWords = sanitizeWakeWordsList(config.wakeWords);
    }
    if (typeof config.briefingTime === 'string' && /^\d{2}:\d{2}$/.test(config.briefingTime)) {
      st.briefingTime = config.briefingTime;
    }
    if (typeof config.lastBriefingDate === 'string') {
      st.lastBriefingDate = config.lastBriefingDate;
    }
    if (typeof config.inviteUrl === 'string' && config.inviteUrl.trim()) {
      const code = extractWhatsAppGroupInviteCode(config.inviteUrl.trim());
      if (code) {
        if (code !== st.inviteCode) {
          st.groupJid = code === 'FQcfoLD8eQvJntWWLzc5wf' ? '120363413979792664@g.us' : '';
          st.groupName = code === 'FQcfoLD8eQvJntWWLzc5wf' ? 'مجموعة النظام' : '';
        }
        st.inviteUrl = config.inviteUrl.trim();
        st.inviteCode = code;
      }
    }
  }

  persistGroupBotState(uid, st, shouldWriteSnapshot);

  const rec = getOrCreateSessionRecord(uid, idToken);
  rec.lastClientActivityAt = Date.now();
  const reclaimCooldownMs = Math.min(180_000, 25_000 * Math.max(1, rec.peerConflictCount));
  if (st.enabled) {
    if (rec.status === 'connected' && rec.sock && isSocketHealthy(rec.sock)) {
      if (!st.groupJid || !getCachedGroupMeta(uid, st.groupJid)) {
        void ensureSmartGroupLinkedIfConfigured(uid, rec.sock).catch(() => {});
      }
    } else if (
      !rec.manualDisconnect &&
      !rec.connectingLock &&
      !rec.inFlightConnect &&
      !rec.reconnectTimer &&
      (!rec.yieldedToPeer || (rec.yieldedAt > 0 && Date.now() - rec.yieldedAt > reclaimCooldownMs)) &&
      (hasValidRegisteredCreds(rec.sessionDir) || Boolean(rec.lastIdToken))
    ) {
      // Automatically wake/reclaim the live socket on this active server so Group Bot never misses a message!
      rec.yieldedToPeer = false;
      rec.yieldedAt = 0;
      void ensureConnectedForSend(uid, rec, idToken)
        .then((ok) => {
          if (ok && rec.sock) {
            void ensureSmartGroupLinkedIfConfigured(uid, rec.sock).catch(() => {});
          }
        })
        .catch(() => {});
    }
  }

  return formatGroupBotPayload(uid);
}

export async function sendSmartGroupMessage(
  uid: string,
  rawText: string,
  kind: 'briefing' | 'system' = 'briefing',
  idToken?: string
): Promise<{
  ok: boolean;
  groupJid?: string;
  groupName?: string;
  messageId?: string;
  error?: string;
}> {
  return enqueueUserOutboundSend(uid, () =>
    sendSmartGroupMessageInternal(uid, rawText, kind, idToken)
  );
}

async function sendSmartGroupMessageInternal(
  uid: string,
  rawText: string,
  kind: 'briefing' | 'system' = 'briefing',
  idToken?: string
): Promise<{
  ok: boolean;
  groupJid?: string;
  groupName?: string;
  messageId?: string;
  error?: string;
}> {
  const text = String(rawText || '').trim().slice(0, 3950);
  if (!text) {
    return { ok: false, error: 'نص الرسالة فارغ.' };
  }

  const st = getOrCreateGroupBotState(uid);
  const rec = getOrCreateSessionRecord(uid, idToken);
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    return {
      ok: false,
      error: 'واتساب بالخلفية غير متصل حالياً — يرجى ربط رقمك أولاً.',
    };
  }

  if (!st.groupJid && st.inviteCode) {
    const resolved = await resolveOrJoinGroupByInvite(rec.sock, st.inviteCode, st.groupJid);
    if (resolved) {
      st.groupJid = resolved.groupJid;
      st.groupName = resolved.groupName;
      persistGroupBotState(uid, st);
    }
  }

  if (!st.groupJid) {
    return {
      ok: false,
      error: 'لم يتم ربط مجموعة واتساب بعد — اضغط على «ربط وتفعيل المجموعة الآن».',
    };
  }

  try {
    recordBotReplyFingerprint(st.groupJid, text);
    const sent = await rec.sock.sendMessage(st.groupJid, { text });
    rememberRawMessage(sent);
    trackBoundedId(sentBotMessageIds, sent?.key?.id);
    rec.sentTotal += 1;
    scheduleCloudSessionSync(rec, 2500);
    if (kind === 'briefing') {
      st.lastBriefingDate = new Date().toISOString().slice(0, 10);
      persistGroupBotState(uid, st);
    }
    appendGroupBotLog(uid, {
      senderName: kind === 'briefing' ? 'التقرير التلقائي' : 'المحاسب الذكي',
      question: kind === 'briefing' ? 'إرسال التقرير والتوصيات الذكية للمجموعة' : 'رسالة للمجموعة',
      replyPreview: text.replace(/\s+/g, ' ').slice(0, 180),
      kind,
    });
    return {
      ok: true,
      groupJid: st.groupJid,
      groupName: st.groupName,
      messageId: sent?.key?.id || undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر إرسال الرسالة إلى مجموعة واتساب.',
    };
  }
}

function sanitizeBackupDocFileName(raw: string, fallbackExt = '.json'): string {
  const base = String(raw || '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 110);
  if (!base) return `AMH-Backup-${new Date().toISOString().slice(0, 10)}${fallbackExt}`;
  return base;
}

export async function sendBackgroundWhatsAppGroupDocument(
  uid: string,
  params: {
    groupJid?: string;
    documentBuffer: Buffer;
    fileName: string;
    mimeType?: string;
    caption?: string;
  },
  idToken?: string
): Promise<{
  ok: boolean;
  groupJid?: string;
  groupName?: string;
  fileName: string;
  messageId?: string;
  error?: string;
}> {
  const mimeType =
    params.mimeType === 'application/pdf'
      ? 'application/pdf'
      : 'application/json';
  const fileName = sanitizeBackupDocFileName(
    params.fileName,
    mimeType === 'application/pdf' ? '.pdf' : '.amh-backup.json'
  );
  const buf = params.documentBuffer;

  if (!Buffer.isBuffer(buf) || buf.length < 16 || buf.length > MAX_PDF_DOCUMENT_BYTES) {
    return {
      ok: false,
      fileName,
      error: 'حجم ملف النسخة الاحتياطية غير صالح أو يتجاوز 10 ميجابايت.',
    };
  }

  if (mimeType === 'application/json') {
    const rawStr = buf.toString('utf8').trim();
    if (!rawStr.startsWith('{') && !rawStr.startsWith('[')) {
      return {
        ok: false,
        fileName,
        error: 'محتوى ملف النسخة الاحتياطية ليس JSON صالحاً.',
      };
    }
    try {
      JSON.parse(rawStr);
    } catch {
      return {
        ok: false,
        fileName,
        error: 'تعذر التحقق من سلامة بنية ملف النسخة الاحتياطية JSON.',
      };
    }
  } else if (mimeType === 'application/pdf') {
    if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return {
        ok: false,
        fileName,
        error: 'صيغة الملف المرفق ليست PDF صالحة.',
      };
    }
  }

  const st = getOrCreateGroupBotState(uid);
  const rec = getOrCreateSessionRecord(uid, idToken);
  const ready = await ensureConnectedForSend(uid, rec, idToken);
  if (!ready || !rec.sock) {
    return {
      ok: false,
      fileName,
      error: 'واتساب بالخلفية غير متصل حالياً — يرجى ربط رقمك أولاً.',
    };
  }

  let targetGroupJid = String(params.groupJid || st.groupJid || '').trim();
  if (!targetGroupJid && st.inviteCode) {
    const resolved = await resolveOrJoinGroupByInvite(rec.sock, st.inviteCode, st.groupJid);
    if (resolved) {
      st.groupJid = resolved.groupJid;
      st.groupName = resolved.groupName;
      persistGroupBotState(uid, st);
      targetGroupJid = resolved.groupJid;
    }
  }

  if (!targetGroupJid || !targetGroupJid.endsWith('@g.us')) {
    return {
      ok: false,
      fileName,
      error: 'لم يتم ربط مجموعة واتساب بعد — يرجى ربط مجموعة المحاسب الذكي من إعدادات واتساب أولاً.',
    };
  }

  const caption = String(params.caption || '').trim().slice(0, 3500);
  try {
    if (caption) {
      recordBotReplyFingerprint(targetGroupJid, caption);
    }
    const sent = await rec.sock.sendMessage(targetGroupJid, {
      document: buf,
      mimetype: mimeType,
      fileName,
      ...(caption ? { caption } : {}),
    });
    rememberRawMessage(sent);
    trackBoundedId(sentBotMessageIds, sent?.key?.id);
    rec.sentTotal += 1;
    scheduleCloudSessionSync(rec, 2500);
    appendGroupBotLog(uid, {
      senderName: 'النسخ الاحتياطي التلقائي',
      question: `إرسال ملف النسخة الاحتياطية (${fileName}) إلى المجموعة`,
      replyPreview: (caption || fileName).replace(/\s+/g, ' ').slice(0, 180),
      kind: 'system',
    });
    return {
      ok: true,
      groupJid: targetGroupJid,
      groupName: st.groupName,
      fileName,
      messageId: sent?.key?.id || undefined,
    };
  } catch (err) {
    return {
      ok: false,
      fileName,
      error:
        err instanceof Error
          ? err.message
          : 'تعذر إرسال ملف النسخة الاحتياطية إلى مجموعة واتساب.',
    };
  }
}

