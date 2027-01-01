import type {
  Account,
  AuditLogEntry,
  CurrencyCode,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  Party,
  Product,
  Quotation,
  RepairCard,
  ShiftCloseRecord,
  TrashItem,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import { DEFAULT_SETTINGS, getDefaultRatesForBase, isLegacyBankAccountName } from '../types/amh';
import { extractTimestampMs } from './docSorting';
import { STANDARD_CHART_ACCOUNTS } from './standardAccounts';

export type EmbeddedCollectionName =
  | 'accounts'
  | 'parties'
  | 'products'
  | 'imeis'
  | 'invoices'
  | 'repairs'
  | 'installments'
  | 'vouchers'
  | 'auditLogs'
  | 'shiftCloses'
  | 'quotations'
  | 'trashItems'
  | 'settings';

export interface PendingSyncEntry {
  path: string;
  type: 'upsert' | 'delete';
  updatedAtMs: number;
}

export interface DeletedTombstoneEntry {
  col: EmbeddedCollectionName;
  id: string;
  deletedAtMs: number;
}

export interface EmbeddedDbSnapshot {
  version: number;
  updatedAt: number;
  collections: Record<EmbeddedCollectionName, Record<string, Record<string, unknown>>>;
  deltaSyncWatermarks?: Record<string, Record<string, number>>;
  pendingSyncQueue?: Record<string, Record<string, PendingSyncEntry>>;
  deletedTombstones?: Record<string, Record<string, DeletedTombstoneEntry>>;
}

export interface EmbeddedBatchOp {
  type: 'set' | 'update' | 'delete';
  path: string;
  data?: Record<string, unknown>;
  merge?: boolean;
}

const IDB_NAME = 'amh_embedded_desktop_db_v1';
const IDB_VERSION = 2;
const IDB_STORE = 'state';
const IDB_INDEX_STORE = 'indexedRecords';
const IDB_KEY = 'primary_snapshot';

const ALL_COLLECTIONS: EmbeddedCollectionName[] = [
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
  'settings',
];

const TOMBSTONE_TRACKED_COLS = new Set<EmbeddedCollectionName>([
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

function createEmptySnapshot(): EmbeddedDbSnapshot {
  const collections = {} as Record<EmbeddedCollectionName, Record<string, Record<string, unknown>>>;
  for (const col of ALL_COLLECTIONS) {
    collections[col] = {};
  }
  return {
    version: 2,
    updatedAt: 0,
    collections,
    deltaSyncWatermarks: {},
    pendingSyncQueue: {},
    deletedTombstones: {},
  };
}

let memoryDb: EmbeddedDbSnapshot = createEmptySnapshot();
let hydrated = false;
let hydratePromise: Promise<EmbeddedDbSnapshot> | null = null;
let diskSaveTimer: number | null = null;
let idbSaveTimer: number | null = null;
let notifyFrameId: number | null = null;
let cachedIdbHandle: IDBDatabase | null = null;
let activeLocalModeUid: string | null = null;

// Single-flight coalesced IDB write queue so rapid saves never queue duplicate full-DB serializations
let idbWriteInFlight: Promise<void> | null = null;
let idbWriteQueued = false;
let lastDiskSavedUpdatedAt = 0;
let lastIdbSavedUpdatedAt = 0;

// Monotonic per-collection version counters so React only re-sorts & re-renders collections that actually changed
const collectionVersions: Record<EmbeddedCollectionName, number> = {
  accounts: 1,
  parties: 1,
  products: 1,
  imeis: 1,
  invoices: 1,
  repairs: 1,
  installments: 1,
  vouchers: 1,
  auditLogs: 1,
  shiftCloses: 1,
  quotations: 1,
  trashItems: 1,
  settings: 1,
};

function bumpCollectionVersion(col: EmbeddedCollectionName): void {
  collectionVersions[col] += 1;
}

function bumpAllCollectionVersions(): void {
  for (const col of ALL_COLLECTIONS) {
    collectionVersions[col] += 1;
  }
}

// Per-(uid, collection) read cache keyed by monotonic collectionVersions[col]
// Eliminates redundant O(N) deep cloning/normalization/sorting on repeated reads when data didn't change
const workspaceReadCache = new Map<
  string,
  Partial<Record<EmbeddedCollectionName, { version: number; value: unknown }>>
>();

export function getEmbeddedCollectionVersions(): Record<EmbeddedCollectionName, number> {
  return { ...collectionVersions };
}

type DbListener = () => void;
const listeners = new Set<DbListener>();

export function setEmbeddedLocalModeUid(uid: string | null): void {
  activeLocalModeUid = uid;
}

export function getEmbeddedLocalModeUid(): string | null {
  return activeLocalModeUid;
}

export function isEmbeddedLocalModeActive(): boolean {
  return Boolean(activeLocalModeUid);
}

function isRunningOnLocalDesktopServer(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  const port = window.location.port || '';
  return (host === 'localhost' || host === '127.0.0.1') && port === '45731';
}

function flushListeners(): void {
  if (notifyFrameId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(notifyFrameId);
  }
  notifyFrameId = null;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber error
    }
  });
}

let notifyBatchDepth = 0;
let notifyPendingAfterBatch = false;

export function beginEmbeddedDbBatch(): void {
  notifyBatchDepth += 1;
}

export function endEmbeddedDbBatch(immediate = false): void {
  if (notifyBatchDepth > 0) {
    notifyBatchDepth -= 1;
  }
  if (notifyBatchDepth === 0 && notifyPendingAfterBatch) {
    notifyPendingAfterBatch = false;
    notifyListeners(immediate);
  }
}

function notifyListeners(immediate = false): void {
  if (notifyBatchDepth > 0) {
    notifyPendingAfterBatch = true;
    return;
  }
  if (typeof window === 'undefined' || immediate) {
    flushListeners();
    return;
  }
  if (notifyFrameId !== null) return;
  notifyFrameId = window.requestAnimationFrame(flushListeners);
}

export function subscribeEmbeddedDb(listener: DbListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function openIdb(): Promise<IDBDatabase | null> {
  if (cachedIdbHandle) return Promise.resolve(cachedIdbHandle);
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        // NEVER wipe or alter the existing primary snapshot store (`state`)
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        // Secondary read-acceleration index store for 50,000+ record scalability
        if (!db.objectStoreNames.contains(IDB_INDEX_STORE)) {
          const idxStore = db.createObjectStore(IDB_INDEX_STORE, { keyPath: ['col', 'id'] });
          idxStore.createIndex('col', 'col', { unique: false });
          idxStore.createIndex('date', 'date', { unique: false });
          idxStore.createIndex('accountCode', 'accountCode', { unique: false });
          idxStore.createIndex('partyId', 'partyId', { unique: false });
          idxStore.createIndex('isDeleted', 'isDeleted', { unique: false });
          idxStore.createIndex('updatedAtMs', 'updatedAtMs', { unique: false });
          idxStore.createIndex('rev', 'rev', { unique: false });
        }
      };
      req.onsuccess = () => {
        cachedIdbHandle = req.result;
        cachedIdbHandle.onclose = () => {
          cachedIdbHandle = null;
        };
        resolve(cachedIdbHandle);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let indexSyncTimer: number | null = null;
let lastIndexedUpdatedAt = 0;

function extractIndexEntry(
  col: EmbeddedCollectionName,
  id: string,
  doc: Record<string, unknown>,
  rev: number
): Record<string, unknown> {
  const updatedAtMs = Math.max(
    extractTimestampMs(doc.updatedAt),
    extractTimestampMs(doc.createdAt),
    0
  );
  const firstLineAccount =
    col === 'vouchers' && Array.isArray(doc.lines) && doc.lines[0] && typeof doc.lines[0] === 'object'
      ? String((doc.lines[0] as Record<string, unknown>).accountCode || '')
      : '';
  return {
    col,
    id,
    date: String(doc.date || doc.deletedAt || ''),
    accountCode: String(doc.accountCode || doc.code || firstLineAccount || ''),
    partyId: String(doc.partyId || doc.customerId || ''),
    isDeleted: doc.isDeleted === true || doc.deleted === true ? 1 : 0,
    updatedAtMs,
    rev,
  };
}

function scheduleIndexedRecordsSync(snapshot: EmbeddedDbSnapshot): void {
  if (typeof window === 'undefined') return;
  if (snapshot.updatedAt > 0 && snapshot.updatedAt === lastIndexedUpdatedAt) return;
  if (indexSyncTimer !== null) {
    window.clearTimeout(indexSyncTimer);
  }
  indexSyncTimer = window.setTimeout(() => {
    indexSyncTimer = null;
    const run = () => {
      void syncIndexedRecordsStore(snapshot);
    };
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(run, { timeout: 3000 });
    } else {
      run();
    }
  }, 1200);
}

/**
 * Lazily mirrors lightweight index metadata for all collections into the secondary
 * `indexedRecords` store without ever touching the primary `state` snapshot.
 */
export async function syncIndexedRecordsStore(snapshot: EmbeddedDbSnapshot): Promise<void> {
  const db = await openIdb();
  if (!db || !db.objectStoreNames.contains(IDB_INDEX_STORE)) return;
  if (snapshot.updatedAt > 0 && snapshot.updatedAt === lastIndexedUpdatedAt) return;
  lastIndexedUpdatedAt = snapshot.updatedAt;
  const rev = snapshot.updatedAt || Date.now();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_INDEX_STORE, 'readwrite');
      const store = tx.objectStore(IDB_INDEX_STORE);
      for (const col of ALL_COLLECTIONS) {
        if (col === 'settings') continue;
        const bucket = snapshot.collections[col];
        if (!bucket) continue;
        for (const [id, doc] of Object.entries(bucket)) {
          if (!doc || typeof doc !== 'object') continue;
          store.put(extractIndexEntry(col, id, doc, rev));
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface IndexedRecordFilter {
  dateFrom?: string;
  dateTo?: string;
  accountCode?: string;
  partyId?: string;
  includeDeleted?: boolean;
  minUpdatedAtMs?: number;
}

/**
 * Queries the secondary IndexedDB `indexedRecords` store using native indexes,
 * returning matching hydrated documents from memoryDb. Falls back cleanly to
 * scanning the in-memory bucket if IndexedDB indexes are unavailable.
 */
export async function queryIndexedRecords<T = Record<string, unknown>>(
  col: EmbeddedCollectionName,
  filter: IndexedRecordFilter = {}
): Promise<T[]> {
  const bucket = memoryDb.collections[col] || {};
  const matchesFilter = (doc: Record<string, unknown>): boolean => {
    if (!filter.includeDeleted && (doc.isDeleted === true || doc.deleted === true)) {
      return false;
    }
    if (filter.partyId) {
      const pId = String(doc.partyId || doc.customerId || '');
      if (pId !== filter.partyId) return false;
    }
    if (filter.accountCode) {
      const directCode = String(doc.accountCode || doc.code || '');
      const hasLineCode =
        col === 'vouchers' &&
        Array.isArray(doc.lines) &&
        doc.lines.some((l) => String((l as Record<string, unknown>)?.accountCode || '') === filter.accountCode);
      if (directCode !== filter.accountCode && !hasLineCode) return false;
    }
    if (filter.dateFrom || filter.dateTo) {
      const d = String(doc.date || '');
      if (filter.dateFrom && d < filter.dateFrom) return false;
      if (filter.dateTo && d > filter.dateTo) return false;
    }
    if (typeof filter.minUpdatedAtMs === 'number' && filter.minUpdatedAtMs > 0) {
      const ms = Math.max(extractTimestampMs(doc.updatedAt), extractTimestampMs(doc.createdAt), 0);
      if (ms < filter.minUpdatedAtMs) return false;
    }
    return true;
  };

  try {
    const db = await openIdb();
    if (!db || !db.objectStoreNames.contains(IDB_INDEX_STORE)) {
      return Object.entries(bucket)
        .filter(([, doc]) => doc && matchesFilter(doc))
        .map(([id, doc]) => ({ ...doc, id } as unknown as T));
    }
    const indexKey: 'partyId' | 'accountCode' | 'col' = filter.partyId
      ? 'partyId'
      : filter.accountCode
      ? 'accountCode'
      : 'col';
    const lookupVal = filter.partyId || filter.accountCode || col;

    const ids = await new Promise<string[]>((resolve) => {
      try {
        const tx = db.transaction(IDB_INDEX_STORE, 'readonly');
        const idx = tx.objectStore(IDB_INDEX_STORE).index(indexKey);
        const req = idx.getAll(IDBKeyRange.only(lookupVal));
        req.onsuccess = () => {
          const rows = (req.result || []) as Array<Record<string, unknown>>;
          const matchedIds: string[] = [];
          for (const row of rows) {
            if (row.col !== col) continue;
            if (!filter.includeDeleted && Number(row.isDeleted) === 1) continue;
            if (filter.dateFrom && String(row.date || '') < filter.dateFrom) continue;
            if (filter.dateTo && String(row.date || '') > filter.dateTo) continue;
            if (
              typeof filter.minUpdatedAtMs === 'number' &&
              Number(row.updatedAtMs || 0) < filter.minUpdatedAtMs
            ) {
              continue;
            }
            matchedIds.push(String(row.id));
          }
          resolve(matchedIds);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    if (ids.length === 0) {
      // Fallback to in-memory check in case secondary index store is still warming up
      return Object.entries(bucket)
        .filter(([, doc]) => doc && matchesFilter(doc))
        .map(([id, doc]) => ({ ...doc, id } as unknown as T));
    }

    const out: T[] = [];
    for (const id of ids) {
      const doc = bucket[id];
      if (doc) out.push({ ...doc, id } as unknown as T);
    }
    return out;
  } catch {
    return Object.entries(bucket)
      .filter(([, doc]) => doc && matchesFilter(doc))
      .map(([id, doc]) => ({ ...doc, id } as unknown as T));
  }
}

async function readFromIdb(): Promise<EmbeddedDbSnapshot | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        const val = req.result as EmbeddedDbSnapshot | undefined;
        resolve(val && val.collections ? val : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIdb(snapshot: EmbeddedDbSnapshot): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(snapshot, IDB_KEY);
      tx.oncomplete = () => {
        scheduleIndexedRecordsSync(snapshot);
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function readFromDesktopDisk(): Promise<EmbeddedDbSnapshot | null> {
  if (!isRunningOnLocalDesktopServer()) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('/__amh_db/load', {
      method: 'GET',
      mode: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<EmbeddedDbSnapshot>;
    if (data && data.collections && typeof data.collections === 'object') {
      const normalized = createEmptySnapshot();
      normalized.updatedAt = typeof data.updatedAt === 'number' ? data.updatedAt : Date.now();
      for (const col of ALL_COLLECTIONS) {
        const bucket = (data.collections as Record<string, unknown>)[col];
        if (bucket && typeof bucket === 'object') {
          normalized.collections[col] = bucket as Record<string, Record<string, unknown>>;
        }
      }
      if (data.deltaSyncWatermarks && typeof data.deltaSyncWatermarks === 'object') {
        normalized.deltaSyncWatermarks = data.deltaSyncWatermarks;
      }
      if (data.pendingSyncQueue && typeof data.pendingSyncQueue === 'object') {
        normalized.pendingSyncQueue = data.pendingSyncQueue;
      }
      if (data.deletedTombstones && typeof data.deletedTombstones === 'object') {
        normalized.deletedTombstones = data.deletedTombstones;
      }
      return normalized;
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function flushDesktopDiskForUnload(snapshot: EmbeddedDbSnapshot): void {
  if (!isRunningOnLocalDesktopServer()) return;
  try {
    const json = JSON.stringify(snapshot);
    const byteLen =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(json).byteLength
        : json.length;
    if (byteLen <= 55_000) {
      void fetch('/__amh_db/save', {
        method: 'POST',
        mode: 'same-origin',
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: json,
        keepalive: true,
      }).catch(() => {});
      return;
    }
    if (typeof XMLHttpRequest !== 'undefined') {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/__amh_db/save', false);
        xhr.setRequestHeader('Content-Type', 'application/json;charset=UTF-8');
        xhr.send(json);
        if (xhr.status >= 200 && xhr.status < 300) {
          return;
        }
      } catch {
        // Fall through to sendBeacon / fetch
      }
    }
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([json], { type: 'application/json;charset=UTF-8' });
      if (navigator.sendBeacon('/__amh_db/save', blob)) {
        return;
      }
    }
    void fetch('/__amh_db/save', {
      method: 'POST',
      mode: 'same-origin',
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
      body: json,
    }).catch(() => {});
  } catch {
    // IndexedDB already holds the durable copy
  }
}

async function writeToDesktopDisk(snapshot: EmbeddedDbSnapshot): Promise<void> {
  if (!isRunningOnLocalDesktopServer()) return;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const json = JSON.stringify(snapshot);
    const canKeepAlive = json.length <= 55_000;
    await fetch('/__amh_db/save', {
      method: 'POST',
      mode: 'same-origin',
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
      body: json,
      ...(canKeepAlive ? { keepalive: true } : {}),
      signal: controller.signal,
    });
  } catch {
    // IndexedDB already holds the durable copy
  } finally {
    window.clearTimeout(timer);
  }
}

async function writeToDesktopDiskIfChanged(snapshot: EmbeddedDbSnapshot): Promise<void> {
  if (!isRunningOnLocalDesktopServer()) return;
  if (snapshot.updatedAt > 0 && snapshot.updatedAt === lastDiskSavedUpdatedAt) return;
  lastDiskSavedUpdatedAt = snapshot.updatedAt;
  await writeToDesktopDisk(snapshot);
}

async function writeToIdbIfChanged(snapshot: EmbeddedDbSnapshot): Promise<void> {
  if (snapshot.updatedAt > 0 && snapshot.updatedAt === lastIdbSavedUpdatedAt) return;
  lastIdbSavedUpdatedAt = snapshot.updatedAt;
  await writeToIdb(snapshot);
}

function runCoalescedIdbWrite(): Promise<void> {
  if (idbWriteInFlight) {
    idbWriteQueued = true;
    return idbWriteInFlight;
  }
  const runNext = (): Promise<void> =>
    writeToIdbIfChanged(memoryDb).finally(() => {
      if (idbWriteQueued) {
        idbWriteQueued = false;
        idbWriteInFlight = runNext();
        return idbWriteInFlight;
      }
      idbWriteInFlight = null;
      return Promise.resolve();
    });
  idbWriteInFlight = runNext();
  return idbWriteInFlight;
}

export async function flushEmbeddedDbPersist(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (idbSaveTimer !== null) {
    window.clearTimeout(idbSaveTimer);
    idbSaveTimer = null;
  }
  if (diskSaveTimer !== null) {
    window.clearTimeout(diskSaveTimer);
    diskSaveTimer = null;
  }
  const tasks: Promise<void>[] = [
    Promise.race([
      runCoalescedIdbWrite(),
      new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
    ]),
  ];
  if (isRunningOnLocalDesktopServer()) {
    tasks.push(writeToDesktopDiskIfChanged(memoryDb));
  }
  await Promise.all(tasks);
}

function schedulePersist(immediate = false): void {
  memoryDb.updatedAt = Date.now();
  if (typeof window === 'undefined') return;

  if (immediate) {
    if (idbSaveTimer !== null) {
      window.clearTimeout(idbSaveTimer);
      idbSaveTimer = null;
    }
    if (diskSaveTimer !== null) {
      window.clearTimeout(diskSaveTimer);
      diskSaveTimer = null;
    }
    void runCoalescedIdbWrite();
    if (isRunningOnLocalDesktopServer()) {
      void writeToDesktopDiskIfChanged(memoryDb);
    }
    return;
  }

  if (idbSaveTimer !== null) {
    window.clearTimeout(idbSaveTimer);
  }
  idbSaveTimer = window.setTimeout(() => {
    idbSaveTimer = null;
    void runCoalescedIdbWrite();
  }, 320);

  if (isRunningOnLocalDesktopServer()) {
    if (diskSaveTimer !== null) {
      window.clearTimeout(diskSaveTimer);
    }
    diskSaveTimer = window.setTimeout(() => {
      diskSaveTimer = null;
      const runDiskWrite = () => {
        void writeToDesktopDiskIfChanged(memoryDb);
      };
      const ric = (window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }).requestIdleCallback;
      if (typeof ric === 'function') {
        ric(runDiskWrite, { timeout: 2000 });
      } else {
        runDiskWrite();
      }
    }, 3800);
  }
}

if (typeof window !== 'undefined') {
  const flushOnUnload = () => {
    if (idbSaveTimer !== null || diskSaveTimer !== null || idbWriteInFlight !== null || lastDiskSavedUpdatedAt !== memoryDb.updatedAt) {
      if (idbSaveTimer !== null) {
        window.clearTimeout(idbSaveTimer);
        idbSaveTimer = null;
      }
      if (diskSaveTimer !== null) {
        window.clearTimeout(diskSaveTimer);
        diskSaveTimer = null;
      }
      void runCoalescedIdbWrite();
      flushDesktopDiskForUnload(memoryDb);
      lastDiskSavedUpdatedAt = memoryDb.updatedAt;
    }
  };
  (window as unknown as { __amhFlushDbForClose?: () => void }).__amhFlushDbForClose = () => {
    flushOnUnload();
  };
  window.addEventListener('pagehide', flushOnUnload);
  window.addEventListener('beforeunload', flushOnUnload);
}

export async function hydrateEmbeddedDesktopDb(): Promise<EmbeddedDbSnapshot> {
  if (hydrated) return memoryDb;
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    const [diskSnap, idbSnap] = await Promise.all([readFromDesktopDisk(), readFromIdb()]);
    let chosen: EmbeddedDbSnapshot | null = null;
    if (diskSnap && idbSnap) {
      chosen = (diskSnap.updatedAt || 0) >= (idbSnap.updatedAt || 0) ? diskSnap : idbSnap;
    } else {
      chosen = diskSnap || idbSnap;
    }

    if (chosen) {
      const merged = createEmptySnapshot();
      merged.updatedAt = chosen.updatedAt || Date.now();
      for (const col of ALL_COLLECTIONS) {
        merged.collections[col] = {
          ...(chosen.collections[col] || {}),
          ...(memoryDb.collections[col] || {}),
        };
      }
      merged.deltaSyncWatermarks = {
        ...(chosen.deltaSyncWatermarks || {}),
        ...(memoryDb.deltaSyncWatermarks || {}),
      };
      merged.pendingSyncQueue = {
        ...(chosen.pendingSyncQueue || {}),
        ...(memoryDb.pendingSyncQueue || {}),
      };
      memoryDb = merged;
      // Sync back if one store was ahead of the other
      if (diskSnap && (!idbSnap || (diskSnap.updatedAt || 0) > (idbSnap.updatedAt || 0))) {
        void writeToIdb(memoryDb);
      } else if (idbSnap && (!diskSnap || (idbSnap.updatedAt || 0) > (diskSnap.updatedAt || 0))) {
        void writeToDesktopDisk(memoryDb);
      }
    }

    hydrated = true;
    hydratePromise = null;
    bumpAllCollectionVersions();
    notifyListeners();
    return memoryDb;
  })();

  return hydratePromise;
}

export async function reloadEmbeddedDesktopDbFromDisk(): Promise<boolean> {
  if (!hydrated) {
    await hydrateEmbeddedDesktopDb();
    return true;
  }
  try {
    const [diskSnap, idbSnap] = await Promise.all([readFromDesktopDisk(), readFromIdb()]);
    let chosen: EmbeddedDbSnapshot | null = null;
    if (diskSnap && idbSnap) {
      chosen = (diskSnap.updatedAt || 0) >= (idbSnap.updatedAt || 0) ? diskSnap : idbSnap;
    } else {
      chosen = diskSnap || idbSnap;
    }
    if (!chosen || (chosen.updatedAt || 0) <= (memoryDb.updatedAt || 0)) {
      return false;
    }
    memoryDb = {
      ...chosen,
      pendingSyncQueue: {
        ...(chosen.pendingSyncQueue || {}),
        ...(memoryDb.pendingSyncQueue || {}),
      },
    };
    bumpAllCollectionVersions();
    notifyListeners(true);
    return true;
  } catch {
    return false;
  }
}

function extractIncrementOperand(val: unknown): number | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const obj = val as Record<string, unknown>;
  if (obj._methodName === 'increment') {
    if (typeof obj._operand === 'number' && Number.isFinite(obj._operand)) {
      return obj._operand;
    }
    // In production/minified Firebase builds, _operand is mangled to a short property (e.g. Vi, Va, etc.)
    for (const [k, v] of Object.entries(obj)) {
      if (k !== '_methodName' && typeof v === 'number' && Number.isFinite(v)) {
        return v;
      }
    }
    return 0;
  }
  return null;
}

/**
 * Recursively converts Firestore FieldValue sentinels (such as `serverTimestamp()` / `increment()`)
 * and undefined values into clean JSON-serializable plain objects.
 */
function sanitizeValue(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val !== 'object') return val;
  if (val instanceof Date) {
    return { seconds: Math.floor(val.getTime() / 1000), nanoseconds: 0 };
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeValue(item));
  }
  const incOperand = extractIncrementOperand(val);
  if (incOperand !== null) {
    return Number(incOperand.toFixed(2));
  }
  const obj = val as Record<string, unknown>;
  // Detect Firestore FieldValue sentinel (serverTimestamp / deleteField / any other _methodName)
  const methodName =
    typeof obj._methodName === 'string'
      ? obj._methodName
      : typeof obj.type === 'string' && Object.keys(obj).length <= 2
      ? obj.type
      : '';
  if (/serverTimestamp/i.test(methodName)) {
    return { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 };
  }
  if (/deleteField/i.test(methodName)) {
    return undefined;
  }
  if (methodName) {
    // Fallback for any unknown Firestore FieldValue sentinel so it never leaks as a raw object into React children
    for (const [k, v] of Object.entries(obj)) {
      if (k !== '_methodName' && (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')) {
        return v;
      }
    }
    return 0;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const clean = sanitizeValue(v);
    if (clean !== undefined) {
      out[k] = clean;
    }
  }
  return out;
}

function parseDocPath(path: string): { collection: EmbeddedCollectionName; id: string } | null {
  const cleaned = path.replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/');
  if (parts.length < 2) return null;
  const col = parts[0] as EmbeddedCollectionName;
  if (!ALL_COLLECTIONS.includes(col)) return null;
  const id = parts.slice(1).join('/');
  return { collection: col, id };
}

function applyDotPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...target };
  for (const [key, rawVal] of Object.entries(patch)) {
    const incOperand = extractIncrementOperand(rawVal);
    if (key.includes('.')) {
      const segments = key.split('.');
      let cursor: Record<string, unknown> = next;
      for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i];
        const cur = cursor[seg];
        cursor[seg] = cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...(cur as Record<string, unknown>) } : {};
        cursor = cursor[seg] as Record<string, unknown>;
      }
      const leaf = segments[segments.length - 1];
      if (incOperand !== null) {
        const prevNum = Number(cursor[leaf]);
        cursor[leaf] = Number(((Number.isFinite(prevNum) ? prevNum : 0) + incOperand).toFixed(2));
      } else {
        const cleanVal = sanitizeValue(rawVal);
        if (cleanVal === undefined) {
          delete cursor[leaf];
        } else {
          cursor[leaf] = cleanVal;
        }
      }
    } else if (incOperand !== null) {
      const prevNum = Number(next[key]);
      next[key] = Number(((Number.isFinite(prevNum) ? prevNum : 0) + incOperand).toFixed(2));
    } else {
      const cleanVal = sanitizeValue(rawVal);
      if (cleanVal === undefined) {
        delete next[key];
      } else {
        next[key] = cleanVal;
      }
    }
  }
  return next;
}

function recordTombstoneInternal(
  uid: string,
  col: EmbeddedCollectionName,
  id: string,
  deletedAtMs = Date.now()
): void {
  if (!uid || !id || !TOMBSTONE_TRACKED_COLS.has(col)) return;
  if (!memoryDb.deletedTombstones) memoryDb.deletedTombstones = {};
  if (!memoryDb.deletedTombstones[uid]) memoryDb.deletedTombstones[uid] = {};
  const key = `${col}/${id}`;
  memoryDb.deletedTombstones[uid][key] = { col, id, deletedAtMs };
  const entries = Object.entries(memoryDb.deletedTombstones[uid]);
  if (entries.length > 1500) {
    const cutoffMs = Date.now() - 45 * 86400 * 1000;
    const pruned = entries
      .filter(([, v]) => (v.deletedAtMs || 0) >= cutoffMs)
      .sort((a, b) => (b[1].deletedAtMs || 0) - (a[1].deletedAtMs || 0))
      .slice(0, 1200);
    memoryDb.deletedTombstones[uid] = Object.fromEntries(pruned);
  }
}

function clearTombstoneInternal(uid: string, col: EmbeddedCollectionName, id: string): void {
  if (!uid || !id || !memoryDb.deletedTombstones?.[uid]) return;
  delete memoryDb.deletedTombstones[uid][`${col}/${id}`];
}

export function clearDeletedTombstone(uid: string, col: EmbeddedCollectionName, id: string): void {
  clearTombstoneInternal(uid, col, id);
  schedulePersist();
}

export function getDeletedTombstonesList(uid: string): DeletedTombstoneEntry[] {
  if (!uid || !memoryDb.deletedTombstones?.[uid]) return [];
  const cutoffMs = Date.now() - 45 * 86400 * 1000;
  return Object.values(memoryDb.deletedTombstones[uid]).filter(
    (entry) => entry && entry.col && entry.id && (entry.deletedAtMs || 0) >= cutoffMs
  );
}

const TRASH_ENTITY_TO_COL: Record<string, EmbeddedCollectionName> = {
  invoice: 'invoices',
  voucher: 'vouchers',
  party: 'parties',
  product: 'products',
  repair: 'repairs',
  installment: 'installments',
  account: 'accounts',
  quotation: 'quotations',
};

/**
 * Returns true if the given document currently exists inside the user's Trash Bin (`trashItems`).
 * Any trashed record MUST NEVER reappear in active lists, statements, or sync merges until
 * the user explicitly clicks Restore (`restoreTrashItem`).
 */
export function isDocInTrashBin(
  uid: string,
  col: EmbeddedCollectionName,
  id: string
): boolean {
  if (!uid || !id || col === 'trashItems' || !TOMBSTONE_TRACKED_COLS.has(col)) return false;
  const trashBucket = memoryDb.collections.trashItems;
  if (!trashBucket) return false;
  for (const t of Object.values(trashBucket)) {
    if (!t) continue;
    const tOwner = String(t.ownerId || '').trim();
    if (tOwner && tOwner !== uid) continue;
    const mappedCol = TRASH_ENTITY_TO_COL[String(t.entityType || '')];
    if (mappedCol === col && String(t.originalId || '').trim() === id) {
      return true;
    }
  }
  return false;
}

export function isDocLocallyDeleted(
  uid: string,
  col: EmbeddedCollectionName,
  id: string,
  incomingUpdatedAtMs = 0
): boolean {
  if (!uid || !id || !TOMBSTONE_TRACKED_COLS.has(col)) return false;
  // Absolute Trash Bin lock: trashed records can NEVER be resurrected by clock skew or remote snapshots
  if (isDocInTrashBin(uid, col, id)) return true;
  const bucket = memoryDb.collections[col];
  if (bucket && bucket[id]) return false;
  const entry = memoryDb.deletedTombstones?.[uid]?.[`${col}/${id}`];
  if (!entry) return false;
  // Tolerate up to 2 minutes of PC/phone clock skew or Firestore serverTimestamp lag
  if (incomingUpdatedAtMs > 0 && incomingUpdatedAtMs > entry.deletedAtMs + 120_000) {
    return false;
  }
  return true;
}

function mutateSingleOp(op: EmbeddedBatchOp): void {
  const parsed = parseDocPath(op.path);
  if (!parsed) return;
  const bucket = memoryDb.collections[parsed.collection];
  if (op.type === 'delete') {
    const prevDoc = bucket[parsed.id];
    const resolvedUid = String(
      prevDoc?.ownerId || activeLocalModeUid || Object.keys(memoryDb.deletedTombstones || {})[0] || ''
    ).trim();
    if (resolvedUid && TOMBSTONE_TRACKED_COLS.has(parsed.collection)) {
      recordTombstoneInternal(resolvedUid, parsed.collection, parsed.id, Date.now());
    }
    delete bucket[parsed.id];
    bumpCollectionVersion(parsed.collection);
    if (parsed.collection === 'trashItems' && prevDoc) {
      const targetCol = TRASH_ENTITY_TO_COL[String(prevDoc.entityType || '')];
      if (targetCol) bumpCollectionVersion(targetCol);
    }
    return;
  }
  if (op.type === 'set') {
    const sanitized = (sanitizeValue(op.data || {}) || {}) as Record<string, unknown>;
    const resolvedUid = String(sanitized.ownerId || activeLocalModeUid || '').trim();
    if (resolvedUid && TOMBSTONE_TRACKED_COLS.has(parsed.collection)) {
      clearTombstoneInternal(resolvedUid, parsed.collection, parsed.id);
    }
    if (op.merge && bucket[parsed.id]) {
      bucket[parsed.id] = { ...bucket[parsed.id], ...sanitized, id: parsed.id };
    } else {
      bucket[parsed.id] = { ...sanitized, id: parsed.id };
    }
    bumpCollectionVersion(parsed.collection);
    if (parsed.collection === 'trashItems') {
      const targetCol = TRASH_ENTITY_TO_COL[String(sanitized.entityType || '')];
      const origId = String(sanitized.originalId || '').trim();
      if (targetCol) {
        bumpCollectionVersion(targetCol);
        if (resolvedUid && origId) {
          recordTombstoneInternal(resolvedUid, targetCol, origId, Date.now());
        }
      }
    }
    return;
  }
  if (op.type === 'update') {
    const existing = bucket[parsed.id] || { id: parsed.id };
    bucket[parsed.id] = {
      ...applyDotPatch(existing, op.data || {}),
      id: parsed.id,
    };
    bumpCollectionVersion(parsed.collection);
  }
}

export async function localSetDoc(
  path: string,
  data: Record<string, unknown>,
  merge = false
): Promise<void> {
  if (!hydrated) await hydrateEmbeddedDesktopDb();
  mutateSingleOp({ type: 'set', path, data, merge });
  schedulePersist(false);
  notifyListeners(true);
  queueMicrotask(() => {
    void runCoalescedIdbWrite();
  });
}

export async function localUpdateDoc(
  path: string,
  patch: Record<string, unknown>
): Promise<void> {
  if (!hydrated) await hydrateEmbeddedDesktopDb();
  mutateSingleOp({ type: 'update', path, data: patch });
  schedulePersist(false);
  notifyListeners(true);
  queueMicrotask(() => {
    void runCoalescedIdbWrite();
  });
}

export async function localDeleteDoc(path: string): Promise<void> {
  if (!hydrated) await hydrateEmbeddedDesktopDb();
  mutateSingleOp({ type: 'delete', path });
  schedulePersist(false);
  notifyListeners(true);
  queueMicrotask(() => {
    void runCoalescedIdbWrite();
  });
}

export async function localCommitBatch(ops: EmbeddedBatchOp[]): Promise<void> {
  if (!hydrated) await hydrateEmbeddedDesktopDb();
  for (const op of ops) {
    mutateSingleOp(op);
  }
  schedulePersist(false);
  notifyListeners(true);
  queueMicrotask(() => {
    void runCoalescedIdbWrite();
  });
}

export function getPrimaryDoc(path: string): Record<string, unknown> | null {
  const parsed = parseDocPath(path);
  if (!parsed) return null;
  const existing = memoryDb.collections[parsed.collection]?.[parsed.id];
  return existing ? { ...existing } : null;
}

export function getDeltaWatermark(uid: string, col: string): number {
  if (!uid) return 0;
  return Number(memoryDb.deltaSyncWatermarks?.[uid]?.[col] || 0);
}

export function getMaxDeltaWatermark(uid: string): number {
  if (!uid) return 0;
  const map = memoryDb.deltaSyncWatermarks?.[uid];
  if (!map) return 0;
  return Object.values(map).reduce((max, v) => Math.max(max, Number(v) || 0), 0);
}

export function setDeltaWatermark(uid: string, col: string, ms: number): void {
  if (!uid) return;
  if (!memoryDb.deltaSyncWatermarks) memoryDb.deltaSyncWatermarks = {};
  if (!memoryDb.deltaSyncWatermarks[uid]) memoryDb.deltaSyncWatermarks[uid] = {};
  memoryDb.deltaSyncWatermarks[uid][col] = ms;
  schedulePersist();
}

export function resetDeltaWatermarks(uid: string): void {
  if (!uid || !memoryDb.deltaSyncWatermarks) return;
  delete memoryDb.deltaSyncWatermarks[uid];
  schedulePersist();
}

export function enqueuePendingCloudOps(
  uid: string,
  entries: Array<{ path: string; type: 'upsert' | 'delete' }>,
  options?: { silent?: boolean }
): number {
  if (!uid || entries.length === 0) return 0;
  if (!memoryDb.pendingSyncQueue) memoryDb.pendingSyncQueue = {};
  if (!memoryDb.pendingSyncQueue[uid]) memoryDb.pendingSyncQueue[uid] = {};
  const now = Date.now();
  let hasDelete = false;
  for (const entry of entries) {
    const cleaned = entry.path.replace(/^\/+|\/+$/g, '');
    if (!cleaned) continue;
    if (entry.type === 'delete') hasDelete = true;
    memoryDb.pendingSyncQueue[uid][cleaned] = {
      path: cleaned,
      type: entry.type,
      updatedAtMs: now,
    };
  }
  schedulePersist(hasDelete);
  if (!options?.silent) notifyListeners();
  return now;
}

export function clearPendingCloudOps(
  uid: string,
  paths: string[],
  onlyIfNotNewerThanMs?: number
): void {
  if (!uid || paths.length === 0 || !memoryDb.pendingSyncQueue?.[uid]) return;
  let changed = false;
  for (const p of paths) {
    const cleaned = p.replace(/^\/+|\/+$/g, '');
    const existing = memoryDb.pendingSyncQueue[uid][cleaned];
    if (existing) {
      if (
        typeof onlyIfNotNewerThanMs === 'number' &&
        (existing.updatedAtMs || 0) > onlyIfNotNewerThanMs
      ) {
        continue;
      }
      delete memoryDb.pendingSyncQueue[uid][cleaned];
      changed = true;
    }
  }
  if (changed) {
    schedulePersist();
    notifyListeners();
  }
}

export function getPendingCloudOps(uid: string): PendingSyncEntry[] {
  if (!uid || !memoryDb.pendingSyncQueue?.[uid]) return [];
  return Object.values(memoryDb.pendingSyncQueue[uid]).sort(
    (a, b) => (a.updatedAtMs || 0) - (b.updatedAtMs || 0)
  );
}

export function getPendingCloudOpsCount(uid: string): number {
  if (!uid || !memoryDb.pendingSyncQueue?.[uid]) return 0;
  return Object.keys(memoryDb.pendingSyncQueue[uid]).length;
}

const ANTI_WIPE_PROTECTED_COLS = new Set<EmbeddedCollectionName>([
  'accounts',
  'parties',
  'products',
  'invoices',
  'vouchers',
  'repairs',
  'installments',
]);

export interface MergeRemoteCollectionOptions {
  antiWipeGuard?: boolean;
  timestampConflictGuard?: boolean;
  allowIntentionalDelete?: boolean;
  deviceRole?: 'pc_primary' | 'mobile_secondary';
  pcPrimaryAuthority?: boolean;
  /** When true (e.g. Relay real-time pushes), do NOT advance the Firestore delta watermark. */
  skipWatermarkUpdate?: boolean;
  /** When true (explicit manual/full Firestore reconcile after local queue flush), accept Firestore docs cleanly instead of silencing them behind the 45s pcPrimaryAuthority tie window. */
  forceCloudAuthoritative?: boolean;
  /** When true (e.g. Relay delivers phone/web records to pc_primary), enqueue newly merged docs into pendingSyncQueue so Firestore stays 100% unified with PC/Web. */
  enqueueMergedForCloud?: boolean;
  /** When true, skip re-inserting docs that were explicitly deleted locally unless incoming timestamp is strictly newer (+5s). */
  ignoreLocallyDeleted?: boolean;
}

export interface MergeRemoteCollectionResult {
  upserted: number;
  removed: number;
  removedPaths: string[];
  ignoredDeletedPaths: string[];
  preservedNewerLocal: number;
  antiWipeTriggered: boolean;
  rescuedPaths: string[];
  conflictNotices?: string[];
}

const PC_AUTHORITATIVE_LEDGER_COLS = new Set<EmbeddedCollectionName>([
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

/**
 * Merges delta-synced remote Firestore docs (only changed since lastSync) into IndexedDB
 * without clobbering any local pending mutation awaiting upload, while enforcing:
 * 1) PC-Primary Authority: Desktop/PC holds authoritative priority on settings, balances, and
 *    conflict ties, while Mobile pushes new field transactions (vouchers, invoices, repairs,
 *    debt collections) and pulls authoritative ledger state from PC/Cloud.
 * 2) Anti-Wipe Shrink Shield: refuses sudden empty or >=40% mass deletions on core financial collections
 *    unless explicitly triggered by a verified remote delete stamp.
 * 3) Timestamp Conflict Guard: preserves freshly-edited local records against older in-flight
 *    remote pulls and queues them safely for cloud upload.
 */
export async function mergeRemoteCollectionIntoPrimaryDb(
  uid: string,
  col: EmbeddedCollectionName,
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  nextWatermarkMs: number,
  replaceAllForOwner = false,
  options?: MergeRemoteCollectionOptions
): Promise<MergeRemoteCollectionResult> {
  await hydrateEmbeddedDesktopDb();
  const bucket = memoryDb.collections[col];
  const pendingMap = memoryDb.pendingSyncQueue?.[uid] || {};
  const antiWipeGuard = options?.antiWipeGuard !== false;
  const timestampConflictGuard = options?.timestampConflictGuard !== false;
  const allowIntentionalDelete = Boolean(options?.allowIntentionalDelete);
  const deviceRole = options?.deviceRole ?? 'pc_primary';
  const pcPrimaryAuthority = options?.pcPrimaryAuthority !== false;
  const forceCloudAuthoritative = Boolean(options?.forceCloudAuthoritative);
  const ignoreLocallyDeleted = Boolean(options?.ignoreLocallyDeleted);

  let upserted = 0;
  let removed = 0;
  let preservedNewerLocal = 0;
  let antiWipeTriggered = false;
  const rescuedPaths: string[] = [];
  const removedPaths: string[] = [];
  const ignoredDeletedPaths: string[] = [];
  const conflictNotices: string[] = [];

  if (replaceAllForOwner) {
    const incomingIds = new Set(docs.map((d) => d.id));
    const existingOwnerIds: string[] = [];
    const wouldRemoveIds: string[] = [];

    for (const [docId, existingDoc] of Object.entries(bucket)) {
      const docOwner = String(existingDoc.ownerId || '');
      if (docOwner && docOwner !== uid) continue;
      if (col === 'settings' && docId !== uid) continue;
      existingOwnerIds.push(docId);
      const docPath = `${col}/${docId}`;
      if (!incomingIds.has(docId) && !(docPath in pendingMap)) {
        wouldRemoveIds.push(docId);
      }
    }

    const isCoreFinancialCol = ANTI_WIPE_PROTECTED_COLS.has(col);
    const suddenEmptyWipe =
      antiWipeGuard && isCoreFinancialCol && existingOwnerIds.length >= 3 && docs.length === 0;
    const suddenMassiveDrop =
      antiWipeGuard &&
      isCoreFinancialCol &&
      !allowIntentionalDelete &&
      existingOwnerIds.length >= 6 &&
      wouldRemoveIds.length >= 5 &&
      wouldRemoveIds.length / existingOwnerIds.length >= 0.4;

    if (suddenEmptyWipe || suddenMassiveDrop) {
      antiWipeTriggered = true;
      // Preserve local records instead of wiping them; do NOT delete anything locally
      for (const docId of wouldRemoveIds) {
        rescuedPaths.push(`${col}/${docId}`);
      }
    } else {
      const nowMs = Date.now();
      for (const docId of wouldRemoveIds) {
        const existingDoc = bucket[docId];
        // When PC is Primary and no explicit delete stamp triggered the reconcile,
        // preserve local/Relay-received non-tombstoned docs and queue them up to Firestore instead of wiping them.
        if (
          !allowIntentionalDelete &&
          pcPrimaryAuthority &&
          deviceRole === 'pc_primary' &&
          existingDoc &&
          existingDoc.deleted !== true &&
          existingDoc.isDeleted !== true &&
          !isDocInTrashBin(uid, col, docId) &&
          !isDocLocallyDeleted(uid, col, docId)
        ) {
          preservedNewerLocal += 1;
          const docPath = `${col}/${docId}`;
          rescuedPaths.push(docPath);
          if (!memoryDb.pendingSyncQueue) memoryDb.pendingSyncQueue = {};
          if (!memoryDb.pendingSyncQueue[uid]) memoryDb.pendingSyncQueue[uid] = {};
          memoryDb.pendingSyncQueue[uid][docPath] = {
            path: docPath,
            type: 'upsert',
            updatedAtMs: nowMs,
          };
          continue;
        }
        // Also protect brand-new local financial records created within the last 90 seconds
        // whose cloud write might still be in flight from another tab or slow cellular link
        if (
          timestampConflictGuard &&
          isCoreFinancialCol &&
          !allowIntentionalDelete &&
          existingDoc &&
          !isDocInTrashBin(uid, col, docId) &&
          !isDocLocallyDeleted(uid, col, docId)
        ) {
          const localTs = Math.max(
            extractTimestampMs(existingDoc.updatedAt),
            extractTimestampMs(existingDoc.createdAt)
          );
          if (localTs > 0 && nowMs - localTs < 90_000) {
            preservedNewerLocal += 1;
            const docPath = `${col}/${docId}`;
            rescuedPaths.push(docPath);
            if (!memoryDb.pendingSyncQueue) memoryDb.pendingSyncQueue = {};
            if (!memoryDb.pendingSyncQueue[uid]) memoryDb.pendingSyncQueue[uid] = {};
            memoryDb.pendingSyncQueue[uid][docPath] = {
              path: docPath,
              type: 'upsert',
              updatedAtMs: nowMs,
            };
            continue;
          }
        }
        recordTombstoneInternal(uid, col, docId, Date.now());
        delete bucket[docId];
        removed += 1;
        removedPaths.push(`${col}/${docId}`);
      }
    }
  }

  const nowMs = Date.now();
  const STALE_PENDING_TTL_MS = 15 * 60_000;
  for (const item of docs) {
    const docPath = `${col}/${item.id}`;
    const sanitized = (sanitizeValue(item.data) || {}) as Record<string, unknown>;

    // Soft-delete / tombstone support: if a remote doc explicitly marks itself deleted, remove locally
    if (sanitized.deleted === true || sanitized.isDeleted === true) {
      const pendingEntry = pendingMap[docPath];
      const existingDoc = bucket[item.id];
      const incomingMs = Math.max(
        extractTimestampMs(sanitized.deletedAt),
        extractTimestampMs(sanitized.updatedAt)
      );
      const localTs = existingDoc
        ? Math.max(extractTimestampMs(existingDoc.updatedAt), extractTimestampMs(existingDoc.createdAt))
        : 0;
      const localIsNewerPending =
        pendingEntry &&
        (pendingEntry.updatedAtMs || 0) > incomingMs + 2000 &&
        (ANTI_WIPE_PROTECTED_COLS.has(col) ||
          nowMs - (pendingEntry.updatedAtMs || 0) < STALE_PENDING_TTL_MS);
      if (!localIsNewerPending && (!existingDoc || incomingMs >= localTs - 2000)) {
        recordTombstoneInternal(uid, col, item.id, incomingMs || nowMs);
        if (existingDoc) {
          delete bucket[item.id];
          removed += 1;
          removedPaths.push(docPath);
        }
        if (pendingEntry && memoryDb.pendingSyncQueue?.[uid]) {
          delete memoryDb.pendingSyncQueue[uid][docPath];
        }
      }
      continue;
    }

    // UNCONDITIONAL Trash Bin lock: never resurrect any record currently in trashItems
    if (isDocInTrashBin(uid, col, item.id)) {
      if (bucket[item.id]) {
        delete bucket[item.id];
        removed += 1;
        removedPaths.push(docPath);
      }
      ignoredDeletedPaths.push(docPath);
      continue;
    }

    if (ignoreLocallyDeleted) {
      const incomingItemMs = Math.max(
        extractTimestampMs(sanitized.updatedAt),
        extractTimestampMs(sanitized.createdAt)
      );
      if (isDocLocallyDeleted(uid, col, item.id, incomingItemMs)) {
        ignoredDeletedPaths.push(docPath);
        continue;
      }
    }

    const extractAutoMs = (docObj: Record<string, unknown> | undefined): number => {
      if (!docObj || typeof docObj !== 'object') return 0;
      const auto = docObj.autoSchedule;
      if (auto && typeof auto === 'object') {
        const ms = Number((auto as Record<string, unknown>).updatedAtMs);
        if (Number.isFinite(ms) && ms > 0) return ms;
      }
      return 0;
    };

    // On Mobile (secondary), authoritative PC/Cloud settings ALWAYS take precedence over
    // any stale local settings entry so Mobile never overwrites PC balances/settings,
    // while still preserving a genuinely newer local autoSchedule until it finishes uploading.
    if (
      pcPrimaryAuthority &&
      deviceRole === 'mobile_secondary' &&
      col === 'settings'
    ) {
      const existingDoc = bucket[item.id];
      const existingAutoMs = extractAutoMs(existingDoc);
      const incomingAutoMs = extractAutoMs(sanitized);
      if (docPath in pendingMap && memoryDb.pendingSyncQueue?.[uid]) {
        const existingMs = extractTimestampMs(existingDoc?.updatedAt);
        const incomingMs = extractTimestampMs(sanitized.updatedAt);
        if (incomingMs >= existingMs && incomingAutoMs >= existingAutoMs) {
          delete memoryDb.pendingSyncQueue[uid][docPath];
        } else {
          continue;
        }
      }
      const nextSettings: Record<string, unknown> = { ...sanitized, id: item.id };
      if (existingAutoMs > incomingAutoMs && existingDoc?.autoSchedule) {
        nextSettings.autoSchedule = existingDoc.autoSchedule;
      }
      bucket[item.id] = nextSettings;
      upserted += 1;
      continue;
    }

    // Preserve unsynced local mutations awaiting upload — EXCEPT if the pending entry is stale (>15 min)
    // and Firestore has a strictly newer document, so a single stuck upload can never freeze a record forever.
    if (docPath in pendingMap) {
      const pendingEntry = pendingMap[docPath];
      const existingDoc = bucket[item.id];
      const existingMs = extractTimestampMs(existingDoc?.updatedAt);
      const incomingMs = extractTimestampMs(sanitized.updatedAt);
      const pendingAgeMs = nowMs - (pendingEntry?.updatedAtMs || 0);
      const isCoreFinancialCol = ANTI_WIPE_PROTECTED_COLS.has(col);
      const isStalePendingWithNewerRemote =
        !isCoreFinancialCol &&
        pendingEntry?.type !== 'delete' &&
        pendingAgeMs > STALE_PENDING_TTL_MS &&
        incomingMs > existingMs + 5_000;
      if (isStalePendingWithNewerRemote) {
        if (memoryDb.pendingSyncQueue?.[uid]) {
          delete memoryDb.pendingSyncQueue[uid][docPath];
        }
        // Fall through to merge newer authoritative cloud record
      } else if (
        col === 'parties' &&
        pendingEntry?.type !== 'delete' &&
        existingDoc &&
        incomingMs > existingMs + 5_000
      ) {
        // On parties, keep any newer local contact/reminder edits while updating cloud ledger balance
        bucket[item.id] = {
          ...existingDoc,
          id: item.id,
          ...(sanitized.balance !== undefined ? { balance: sanitized.balance } : {}),
          ...(sanitized.openingBalances !== undefined
            ? { openingBalances: sanitized.openingBalances }
            : {}),
        };
        upserted += 1;
        continue;
      } else {
        continue;
      }
    }

    if (timestampConflictGuard && bucket[item.id]) {
      const existingDoc = bucket[item.id];
      const existingMs = extractTimestampMs(existingDoc.updatedAt);
      const incomingMs = extractTimestampMs(sanitized.updatedAt);

      if (col === 'settings') {
        const existingAutoMs = extractAutoMs(existingDoc);
        const incomingAutoMs = extractAutoMs(sanitized);
        if (pcPrimaryAuthority && deviceRole === 'pc_primary' && !forceCloudAuthoritative) {
          const pcWinsTie =
            existingMs > 0 &&
            incomingMs > 0 &&
            existingMs >= incomingMs - 2000 &&
            (nowMs - existingMs < 45_000 || existingMs > incomingMs + 2000);
          if (pcWinsTie) {
            if (incomingAutoMs > existingAutoMs && sanitized.autoSchedule) {
              bucket[item.id] = {
                ...existingDoc,
                id: item.id,
                autoSchedule: sanitized.autoSchedule,
              };
              upserted += 1;
            }
            continue;
          }
        }
        const mergedSettings: Record<string, unknown> = { ...sanitized, id: item.id };
        if (existingAutoMs > incomingAutoMs && existingDoc.autoSchedule) {
          mergedSettings.autoSchedule = existingDoc.autoSchedule;
        }
        bucket[item.id] = mergedSettings;
        upserted += 1;
        continue;
      }

      if (pcPrimaryAuthority && deviceRole === 'pc_primary' && !forceCloudAuthoritative) {
        // PC (Primary) Authority: protect simultaneous edits within a tight 45-second window
        // while always accepting genuinely newer Mobile field transactions cleanly.
        const isPcAuthoritativeCol = PC_AUTHORITATIVE_LEDGER_COLS.has(col);
        const pcWinsTie =
          isPcAuthoritativeCol &&
          existingMs > 0 &&
          incomingMs > 0 &&
          existingMs >= incomingMs - 2000 &&
          nowMs - existingMs < 45_000;
        const pcIsStrictlyNewer =
          existingMs > 0 &&
          incomingMs > 0 &&
          existingMs > incomingMs + 1500 &&
          nowMs - existingMs < 45_000;

        if (pcWinsTie || pcIsStrictlyNewer) {
          // On parties, merge Debt Collections fields (phone, name, notes, category, schedules, last-sent timestamps)
          // when incoming doc is within tight tie/clock-skew window instead of overwriting mobile edits with stale PC data.
          if (col === 'parties' && incomingMs > 0 && existingMs > 0 && incomingMs >= existingMs - 5_000) {
            const debtCollectionPartyKeys = [
              'phone',
              'name',
              'notes',
              'category',
              'debtReminderEnabled',
              'debtReminderFrequency',
              'debtReminderChannel',
              'debtNotifyStaff',
              'nextReminderDate',
              'debtReminderNote',
              'lastReminderSentAt',
              'smsReminderEnabled',
              'smsReminderFrequency',
              'smsReminderSimSlot',
              'nextSmsReminderDate',
              'lastSmsSentAt',
            ] as const;
            const mergedFields: Record<string, unknown> = {};
            let hasDebtDiff = false;
            for (const key of debtCollectionPartyKeys) {
              const incVal = sanitized[key];
              const extVal = existingDoc[key];
              if (incVal === undefined || incVal === extVal) continue;
              const isPrimitiveBoth =
                (typeof incVal !== 'object' || incVal === null) &&
                (typeof extVal !== 'object' || extVal === null);
              if (isPrimitiveBoth || JSON.stringify(incVal) !== JSON.stringify(extVal)) {
                mergedFields[key] = incVal;
                hasDebtDiff = true;
              }
            }
            if (hasDebtDiff) {
              bucket[item.id] = {
                ...existingDoc,
                ...mergedFields,
                id: item.id,
              };
              upserted += 1;
              continue;
            }
          }
          // Fast shallow compare before falling back to JSON.stringify
          const nextCandidate: Record<string, unknown> = { ...sanitized, id: item.id };
          const existingKeys = Object.keys(existingDoc);
          const candidateKeys = Object.keys(nextCandidate);
          let docsDiffer = existingKeys.length !== candidateKeys.length;
          if (!docsDiffer) {
            for (const k of candidateKeys) {
              const a = existingDoc[k];
              const b = nextCandidate[k];
              if (a === b) continue;
              if (
                (typeof a !== 'object' || a === null) &&
                (typeof b !== 'object' || b === null)
              ) {
                docsDiffer = true;
                break;
              }
              if (JSON.stringify(a) !== JSON.stringify(b)) {
                docsDiffer = true;
                break;
              }
            }
          }
          // If incoming doc is actually identical to existing, no rescue needed
          if (docsDiffer) {
            preservedNewerLocal += 1;
            rescuedPaths.push(docPath);
            if (!memoryDb.pendingSyncQueue) memoryDb.pendingSyncQueue = {};
            if (!memoryDb.pendingSyncQueue[uid]) memoryDb.pendingSyncQueue[uid] = {};
            memoryDb.pendingSyncQueue[uid][docPath] = {
              path: docPath,
              type: 'upsert',
              updatedAtMs: nowMs,
            };
          }
          continue;
        }
      } else {
        // Mobile (Secondary): accept authoritative PC/Cloud balances & records cleanly,
        // only preserving genuinely newer in-flight local field transactions (<90s)
        const isFieldTxCol =
          col === 'vouchers' ||
          col === 'invoices' ||
          col === 'repairs' ||
          col === 'installments';
        if (
          isFieldTxCol &&
          existingMs > 0 &&
          incomingMs > 0 &&
          existingMs > incomingMs + 2500 &&
          nowMs - existingMs < 90_000
        ) {
          preservedNewerLocal += 1;
          rescuedPaths.push(docPath);
          if (!memoryDb.pendingSyncQueue) memoryDb.pendingSyncQueue = {};
          if (!memoryDb.pendingSyncQueue[uid]) memoryDb.pendingSyncQueue[uid] = {};
          memoryDb.pendingSyncQueue[uid][docPath] = {
            path: docPath,
            type: 'upsert',
            updatedAtMs: nowMs,
          };
          continue;
        }
      }
    }

    if (
      bucket[item.id] &&
      (col === 'vouchers' || col === 'invoices') &&
      conflictNotices.length < 5
    ) {
      const prevDoc = bucket[item.id];
      const prevCurr = String(prevDoc.currency || '');
      const nextCurr = String(sanitized.currency || '');
      const prevAmt = Number(col === 'vouchers' ? prevDoc.totalAmount : prevDoc.total);
      const nextAmt = Number(col === 'vouchers' ? sanitized.totalAmount : sanitized.total);
      const docNo = String(
        (col === 'vouchers' ? sanitized.voucherNo || prevDoc.voucherNo : sanitized.invoiceNo || prevDoc.invoiceNo) ||
          item.id
      );
      if (prevCurr && nextCurr && prevCurr !== nextCurr) {
        conflictNotices.push(
          `تعارض عملة تم تحديثه من السحابة (${docNo}): ${prevCurr} ← ${nextCurr}`
        );
      } else if (
        Number.isFinite(prevAmt) &&
        Number.isFinite(nextAmt) &&
        Math.abs(prevAmt - nextAmt) > 0.01 &&
        forceCloudAuthoritative
      ) {
        conflictNotices.push(
          `فرق مبلغ تم توحيده من السحابة (${docNo}): ${prevAmt.toFixed(2)} ← ${nextAmt.toFixed(2)}`
        );
      }
    }

    clearTombstoneInternal(uid, col, item.id);
    const prevBeforeUpsert = bucket[item.id];
    const nextDocObj: Record<string, unknown> = { ...sanitized, id: item.id };
    bucket[item.id] = nextDocObj;
    upserted += 1;

    if (options?.enqueueMergedForCloud) {
      const prevUpdatedMs = extractTimestampMs(prevBeforeUpsert?.updatedAt);
      const nextUpdatedMs = extractTimestampMs(nextDocObj.updatedAt);
      const shouldQueueUpload =
        !prevBeforeUpsert || nextUpdatedMs > prevUpdatedMs;
      if (shouldQueueUpload) {
        if (!memoryDb.pendingSyncQueue) memoryDb.pendingSyncQueue = {};
        if (!memoryDb.pendingSyncQueue[uid]) memoryDb.pendingSyncQueue[uid] = {};
        if (!(docPath in memoryDb.pendingSyncQueue[uid])) {
          memoryDb.pendingSyncQueue[uid][docPath] = {
            path: docPath,
            type: 'upsert',
            updatedAtMs: nowMs,
          };
        }
      }
    }
  }

  let watermarkChanged = false;
  if (!options?.skipWatermarkUpdate && nextWatermarkMs > 0) {
    if (!memoryDb.deltaSyncWatermarks) memoryDb.deltaSyncWatermarks = {};
    if (!memoryDb.deltaSyncWatermarks[uid]) memoryDb.deltaSyncWatermarks[uid] = {};
    if (memoryDb.deltaSyncWatermarks[uid][col] !== nextWatermarkMs) {
      memoryDb.deltaSyncWatermarks[uid][col] = nextWatermarkMs;
      watermarkChanged = true;
    }
  }

  const dataMutated = upserted > 0 || removed > 0;
  if (dataMutated) {
    bumpCollectionVersion(col);
    schedulePersist();
    notifyListeners();
  } else if (preservedNewerLocal > 0 || watermarkChanged || removedPaths.length > 0) {
    // Persist queue/watermark quietly without triggering full React UI re-renders
    schedulePersist();
  }

  return {
    upserted,
    removed,
    removedPaths,
    ignoredDeletedPaths,
    preservedNewerLocal,
    antiWipeTriggered,
    rescuedPaths,
    conflictNotices,
  };
}

/**
 * One-time seamless import from legacy AMH_Local_UI_Mirror_v1 so users keep 100%
 * of previously cached offline data immediately on upgrade.
 */
export async function migrateLegacyMirrorIntoPrimaryDb(
  uid: string,
  mirror: {
    accounts?: Account[];
    parties?: Party[];
    products?: Product[];
    imeis?: ImeiRecord[];
    invoices?: Invoice[];
    repairs?: RepairCard[];
    installments?: InstallmentContract[];
    vouchers?: Voucher[];
    settings?: Partial<WorkspaceSettings> | null;
  }
): Promise<boolean> {
  await hydrateEmbeddedDesktopDb();
  const existing = readEmbeddedWorkspaceData(uid);
  const ops: EmbeddedBatchOp[] = [];

  const pushListIfEmpty = (
    col: EmbeddedCollectionName,
    currentCount: number,
    list?: Array<{ id: string }>
  ) => {
    if (currentCount > 0 || !list || list.length === 0) return;
    for (const rec of list) {
      if (!rec?.id) continue;
      ops.push({
        type: 'set',
        path: `${col}/${rec.id}`,
        data: { ...(rec as unknown as Record<string, unknown>), ownerId: uid },
      });
    }
  };

  const existingAccountsAllZero =
    existing.accounts.length === 0 ||
    existing.accounts.every((a) => Math.abs(Number(a.balance) || 0) < 0.001);
  const mirrorAccountsHaveBalance = (mirror.accounts || []).some(
    (a) => Math.abs(Number(a.balance) || 0) >= 0.001
  );

  if (
    (existing.accounts.length === 0 || (existingAccountsAllZero && mirrorAccountsHaveBalance)) &&
    mirror.accounts &&
    mirror.accounts.length > 0
  ) {
    // Remove zero-balance default accounts that share a code with incoming mirror accounts
    const incomingCodes = new Set(mirror.accounts.map((a) => a.code));
    for (const oldAcc of existing.accounts) {
      if (incomingCodes.has(oldAcc.code) && Math.abs(Number(oldAcc.balance) || 0) < 0.001) {
        ops.push({
          type: 'delete',
          path: `accounts/${oldAcc.id}`,
        });
      }
    }
    for (const rec of mirror.accounts) {
      if (!rec?.id) continue;
      ops.push({
        type: 'set',
        path: `accounts/${rec.id}`,
        data: { ...(rec as unknown as Record<string, unknown>), ownerId: uid },
      });
    }
  }

  pushListIfEmpty('parties', existing.parties.length, mirror.parties);
  pushListIfEmpty('products', existing.products.length, mirror.products);
  pushListIfEmpty('imeis', existing.imeis.length, mirror.imeis);
  pushListIfEmpty('invoices', existing.invoices.length, mirror.invoices);
  pushListIfEmpty('repairs', existing.repairs.length, mirror.repairs);
  pushListIfEmpty('installments', existing.installments.length, mirror.installments);
  pushListIfEmpty('vouchers', existing.vouchers.length, mirror.vouchers);

  if (!existing.settings && mirror.settings) {
    ops.push({
      type: 'set',
      path: `settings/${uid}`,
      data: { ...(mirror.settings as unknown as Record<string, unknown>), ownerId: uid },
    });
  }
  if (ops.length === 0) return false;
  await localCommitBatch(ops);
  return true;
}

/**
 * Applies a restored backup directly to IndexedDB primary storage immediately
 * (supporting both 'merge' and 'replace' modes) and queues pending cloud sync ops.
 */
export async function applyBackupSnapshotToPrimaryDb(params: {
  uid: string;
  mode: 'merge' | 'replace';
  collections: Partial<Record<EmbeddedCollectionName, Array<{ id: string; data: Record<string, unknown> }>>>;
  settings?: Record<string, unknown> | null;
}): Promise<{ deletedPaths: string[]; upsertedPaths: string[] }> {
  await hydrateEmbeddedDesktopDb();
  const { uid, mode, collections, settings } = params;
  const deletedPaths: string[] = [];
  const upsertedPaths: string[] = [];

  const targetCols: EmbeddedCollectionName[] = [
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
  ];

  for (const col of targetCols) {
    const incomingList = collections[col];
    if (!incomingList) continue;
    const bucket = memoryDb.collections[col];

    if (mode === 'replace') {
      const incomingIds = new Set(incomingList.map((d) => d.id));
      for (const [docId, existingDoc] of Object.entries(bucket)) {
        const docOwner = String(existingDoc.ownerId || '');
        if (docOwner && docOwner !== uid) continue;
        if (!incomingIds.has(docId)) {
          recordTombstoneInternal(uid, col, docId, Date.now());
          delete bucket[docId];
          deletedPaths.push(`${col}/${docId}`);
        }
      }
    }

    for (const item of incomingList) {
      clearTombstoneInternal(uid, col, item.id);
      const sanitized = (sanitizeValue(item.data) || {}) as Record<string, unknown>;
      bucket[item.id] = { ...sanitized, id: item.id, ownerId: uid };
      upsertedPaths.push(`${col}/${item.id}`);
    }
  }

  if (settings) {
    const sanitizedSettings = (sanitizeValue(settings) || {}) as Record<string, unknown>;
    if (mode === 'merge' && memoryDb.collections.settings[uid]) {
      memoryDb.collections.settings[uid] = {
        ...memoryDb.collections.settings[uid],
        ...sanitizedSettings,
        id: uid,
        ownerId: uid,
      };
    } else {
      memoryDb.collections.settings[uid] = {
        ...sanitizedSettings,
        id: uid,
        ownerId: uid,
      };
    }
    upsertedPaths.push(`settings/${uid}`);
  }

  enqueuePendingCloudOps(uid, [
    ...deletedPaths.map((path) => ({ path, type: 'delete' as const })),
    ...upsertedPaths.map((path) => ({ path, type: 'upsert' as const })),
  ]);

  bumpAllCollectionVersions();
  schedulePersist();
  notifyListeners();
  return { deletedPaths, upsertedPaths };
}

/**
 * Strictly wipes ALL local cached collections, tombstones, watermarks, and pending queues for `uid`
 * and replaces them verbatim with the Computer's authoritative snapshot from Relay.
 * Does NOT enqueue any cloud/Relay push ops (used by the strictly read-only Phone app).
 */
export async function replaceAllCollectionsFromComputerSnapshot(params: {
  uid: string;
  collections: Partial<
    Record<EmbeddedCollectionName, Array<{ id: string; data: Record<string, unknown> }>>
  >;
  settings?: Record<string, unknown> | null;
}): Promise<{ counts: Record<string, number> }> {
  await hydrateEmbeddedDesktopDb();
  const { uid, collections, settings } = params;
  const counts: Record<string, number> = {};

  const targetCols: EmbeddedCollectionName[] = [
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
  ];

  for (const col of targetCols) {
    const bucket = memoryDb.collections[col];
    for (const [docId, existingDoc] of Object.entries(bucket)) {
      const docOwner = String(existingDoc.ownerId || '');
      if (!docOwner || docOwner === uid) {
        delete bucket[docId];
      }
    }
    const incomingList = collections[col] || [];
    const byId = new Map<string, Record<string, unknown>>();
    const accountsByCode = new Map<string, { id: string; rec: Record<string, unknown> }>();

    for (const item of incomingList) {
      if (!item?.id || !item.data) continue;
      if (item.data.isDeleted === true) continue;
      const sanitized = (sanitizeValue(item.data) || {}) as Record<string, unknown>;
      const record: Record<string, unknown> = {
        ...sanitized,
        id: item.id,
        ownerId: uid,
        isDeleted: false,
      };
      // Mirror PC readEmbeddedWorkspaceData: ONLY `accounts` deduplicates by code
      // (preferring non-zero balance over 0-balance seeded placeholders).
      // All other collections (invoices, vouchers, repairs, imeis, quotations, installments,
      // parties, etc.) MUST be preserved verbatim by unique doc `id` so Phone matches PC 1:1
      // with zero silently dropped records and zero balance checksum drift.
      if (col === 'accounts' && record.code) {
        const codeKey = String(record.code).trim();
        const prev = accountsByCode.get(codeKey);
        if (!prev) {
          accountsByCode.set(codeKey, { id: item.id, rec: record });
          byId.set(item.id, record);
        } else {
          const prevBal = Math.abs(Number(prev.rec.balance) || 0);
          const curBal = Math.abs(Number(record.balance) || 0);
          if (curBal > prevBal) {
            byId.delete(prev.id);
            byId.set(item.id, record);
            accountsByCode.set(codeKey, { id: item.id, rec: record });
          }
        }
        continue;
      }
      byId.set(item.id, record);
    }

    for (const [docId, rec] of byId.entries()) {
      bucket[docId] = rec;
    }
    counts[col] = byId.size;
  }

  // Clear local settings belonging to uid and apply PC settings verbatim if supplied
  delete memoryDb.collections.settings[uid];
  if (settings && typeof settings === 'object') {
    const sanitizedSettings = (sanitizeValue(settings) || {}) as Record<string, unknown>;
    memoryDb.collections.settings[uid] = { ...sanitizedSettings, id: uid, ownerId: uid };
    counts.settings = 1;
  } else {
    counts.settings = 0;
  }

  // Clear all local sync metadata for uid so no stale tombstones/queues can contaminate future pulls
  if (memoryDb.deletedTombstones) delete memoryDb.deletedTombstones[uid];
  if (memoryDb.pendingSyncQueue) delete memoryDb.pendingSyncQueue[uid];
  if (memoryDb.deltaSyncWatermarks) delete memoryDb.deltaSyncWatermarks[uid];

  workspaceReadCache.delete(uid);
  memoryDb.updatedAt = Date.now();
  bumpAllCollectionVersions();
  schedulePersist();
  notifyListeners(true);
  await runCoalescedIdbWrite();
  return { counts };
}

function extractRecordUpdatedMs(rec?: Record<string, unknown> | null): number {
  if (!rec) return 0;
  const raw = rec.updatedAt;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') {
      try {
        return Number(obj.toMillis()) || 0;
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return obj.seconds * 1000;
    }
  }
  return 0;
}

/**
 * Non-Destructive Smart Merge Sync (PC -> Mobile):
 * - Preserves ALL existing local Mobile records (never wipes any collection bucket).
 * - Adds new records from PC by unique `id`.
 * - Updates existing records when the incoming PC version is newer (or equal `updatedAt`/`rev`).
 * - Preserves Mobile-local `customReminders` & `debtReminderIncludeAmount` if local party is newer.
 * - Preserves Mobile-created vouchers (`sourceDevice === 'mobile'`) if local edit is newer.
 * - Applies explicit `isDeleted: true` tombstones (`deletedIds`) ONLY for those specific IDs.
 * - Deduplicates `accounts` by code (preferring non-zero balance over 0-balance placeholders).
 */
export async function mergeAllCollectionsFromComputerSnapshot(params: {
  uid: string;
  collections: Partial<
    Record<EmbeddedCollectionName, Array<{ id: string; data: Record<string, unknown> }>>
  >;
  deletedIds?: Partial<Record<EmbeddedCollectionName, string[]>>;
  settings?: Record<string, unknown> | null;
}): Promise<{ counts: Record<string, number>; added: number; updated: number; deleted: number }> {
  await hydrateEmbeddedDesktopDb();
  const { uid, collections, deletedIds, settings } = params;
  const counts: Record<string, number> = {};
  let added = 0;
  let updated = 0;
  let deleted = 0;

  const targetCols: EmbeddedCollectionName[] = [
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
  ];

  for (const col of targetCols) {
    const bucket = memoryDb.collections[col];
    const colDeletes = deletedIds?.[col];
    if (Array.isArray(colDeletes) && colDeletes.length > 0) {
      for (const delId of colDeletes) {
        if (delId && bucket[delId]) {
          delete bucket[delId];
          deleted += 1;
        }
      }
    }

    const incomingList = collections[col] || [];
    for (const item of incomingList) {
      if (!item?.id || !item.data) continue;
      if (item.data.isDeleted === true) {
        if (bucket[item.id]) {
          delete bucket[item.id];
          deleted += 1;
        }
        continue;
      }

      const sanitized = (sanitizeValue(item.data) || {}) as Record<string, unknown>;
      const existing = bucket[item.id];
      const incomingRecord: Record<string, unknown> = {
        ...sanitized,
        id: item.id,
        ownerId: uid,
        isDeleted: false,
      };

      if (!existing) {
        // Keep `accounts` deduplicated by code
        if (col === 'accounts' && incomingRecord.code) {
          const codeKey = String(incomingRecord.code).trim();
          const existingSameCode = Object.entries(bucket).find(
            ([, doc]) => String(doc.ownerId || uid) === uid && String(doc.code || '').trim() === codeKey
          );
          if (existingSameCode) {
            const [prevId, prevDoc] = existingSameCode;
            const prevBal = Math.abs(Number(prevDoc.balance) || 0);
            const curBal = Math.abs(Number(incomingRecord.balance) || 0);
            if (curBal >= prevBal) {
              if (prevId !== item.id) delete bucket[prevId];
              bucket[item.id] = incomingRecord;
              updated += 1;
            }
            continue;
          }
        }
        bucket[item.id] = incomingRecord;
        added += 1;
        continue;
      }

      const existingMs = extractRecordUpdatedMs(existing);
      const incomingMs = extractRecordUpdatedMs(incomingRecord);
      const existingRev = Number(existing.rev) || 0;
      const incomingRev = Number(incomingRecord.rev) || 0;

      // Never overwrite a newer Mobile-created/edited voucher with an older PC copy
      if (
        col === 'vouchers' &&
        existing.sourceDevice === 'mobile' &&
        existingMs > 0 &&
        incomingMs > 0 &&
        existingMs > incomingMs
      ) {
        continue;
      }

      const shouldApplyIncoming =
        incomingMs >= existingMs ||
        (incomingMs === 0 && existingMs === 0) ||
        incomingRev > existingRev;

      if (shouldApplyIncoming) {
        if (col === 'parties') {
          const localHasCustomReminders =
            Array.isArray(existing.customReminders) && existing.customReminders.length > 0;
          const incomingHasCustomReminders = Array.isArray(incomingRecord.customReminders);
          const mergedParty: Record<string, unknown> = { ...incomingRecord };
          if (localHasCustomReminders && (!incomingHasCustomReminders || existingMs > incomingMs)) {
            mergedParty.customReminders = existing.customReminders;
          }
          if (
            typeof existing.debtReminderIncludeAmount === 'boolean' &&
            (typeof incomingRecord.debtReminderIncludeAmount !== 'boolean' || existingMs > incomingMs)
          ) {
            mergedParty.debtReminderIncludeAmount = existing.debtReminderIncludeAmount;
          }
          if (existingMs > incomingMs) {
            if (typeof existing.debtReminderEnabled === 'boolean') {
              mergedParty.debtReminderEnabled = existing.debtReminderEnabled;
            }
            if (typeof existing.debtReminderFrequency === 'string') {
              mergedParty.debtReminderFrequency = existing.debtReminderFrequency;
            }
            if (typeof existing.nextReminderDate === 'string') {
              mergedParty.nextReminderDate = existing.nextReminderDate;
            }
            if (typeof existing.debtReminderNote === 'string') {
              mergedParty.debtReminderNote = existing.debtReminderNote;
            }
          }
          bucket[item.id] = mergedParty;
        } else {
          bucket[item.id] = incomingRecord;
        }
        updated += 1;
      } else if (col === 'parties') {
        // Incoming is older overall, but keep phone's fields untouched
        continue;
      }
    }

    counts[col] = Object.values(bucket).filter((doc) => {
      const docOwner = String(doc.ownerId || '');
      return (!docOwner || docOwner === uid) && doc.isDeleted !== true;
    }).length;
  }

  // Merge settings safely — preserve fresher autoSchedule by updatedAtMs
  if (settings && typeof settings === 'object') {
    const existingSettings = memoryDb.collections.settings[uid] || {};
    const sanitizedSettings = (sanitizeValue(settings) || {}) as Record<string, unknown>;
    const existingAuto =
      existingSettings.autoSchedule && typeof existingSettings.autoSchedule === 'object'
        ? (existingSettings.autoSchedule as Record<string, unknown>)
        : null;
    const incomingAuto =
      sanitizedSettings.autoSchedule && typeof sanitizedSettings.autoSchedule === 'object'
        ? (sanitizedSettings.autoSchedule as Record<string, unknown>)
        : null;
    let mergedAuto = incomingAuto || existingAuto;
    if (existingAuto && incomingAuto) {
      const existingAutoMs = Number(existingAuto.updatedAtMs) || 0;
      const incomingAutoMs = Number(incomingAuto.updatedAtMs) || 0;
      mergedAuto = existingAutoMs > incomingAutoMs ? existingAuto : incomingAuto;
    }
    memoryDb.collections.settings[uid] = {
      ...existingSettings,
      ...sanitizedSettings,
      ...(mergedAuto ? { autoSchedule: mergedAuto } : {}),
      id: uid,
      ownerId: uid,
    };
    counts.settings = 1;
  } else {
    counts.settings = memoryDb.collections.settings[uid] ? 1 : 0;
  }

  workspaceReadCache.delete(uid);
  memoryDb.updatedAt = Date.now();
  bumpAllCollectionVersions();
  schedulePersist();
  notifyListeners(true);
  await runCoalescedIdbWrite();
  return { counts, added, updated, deleted };
}

const safeStr = (val: unknown, fallback = ''): string => {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return fallback;
};

export function normalizeAccountRecord(acc: Account): Account {
  return {
    ...acc,
    code: safeStr(acc?.code, safeStr(acc?.id)),
    name: safeStr(acc?.name, safeStr(acc?.code, 'حساب')),
    parentCode: safeStr(acc?.parentCode),
    balance: Number(acc?.balance) || 0,
  };
}

export function normalizePartyRecord(party: Party): Party {
  return {
    ...party,
    name: safeStr(party?.name, 'عميل بدون اسم'),
    phone: safeStr(party?.phone),
    accountCode: safeStr(party?.accountCode),
    category: safeStr(party?.category),
    balance: Number(party?.balance) || 0,
  };
}

export function normalizeProductRecord(product: Product): Product {
  return {
    ...product,
    name: safeStr(product?.name, 'صنف'),
    sku: safeStr(product?.sku),
    barcode: safeStr(product?.barcode),
    brand: safeStr(product?.brand),
    unit: safeStr(product?.unit, 'قطعة') || 'قطعة',
    category: (
      product?.category === 'smartphone' ||
      product?.category === 'electronics' ||
      product?.category === 'spare_part' ||
      product?.category === 'accessory'
        ? product.category
        : 'accessory'
    ),
  };
}

export function normalizeImeiRecord(rec: ImeiRecord): ImeiRecord {
  return {
    ...rec,
    imei: safeStr(rec?.imei),
    imei2: rec?.imei2 != null ? safeStr(rec.imei2) : undefined,
    productName: safeStr(rec?.productName),
  };
}

export function normalizeInvoiceRecord(inv: Invoice): Invoice {
  return {
    ...inv,
    invoiceNo: safeStr(inv?.invoiceNo),
    partyName: safeStr(inv?.partyName, 'عميل نقدي'),
    partyPhone: inv?.partyPhone != null ? safeStr(inv.partyPhone) : undefined,
    date: safeStr(inv?.date),
    notes: inv?.notes != null ? safeStr(inv.notes) : undefined,
    items: Array.isArray(inv?.items)
      ? inv.items.map((it) => ({
          ...it,
          name: safeStr(it?.name),
          sku: safeStr(it?.sku),
          imei: it?.imei != null ? safeStr(it.imei) : undefined,
        }))
      : [],
  };
}

export function normalizeVoucherRecord(v: Voucher): Voucher {
  return {
    ...v,
    voucherNo: safeStr(v?.voucherNo),
    partyName: v?.partyName != null ? safeStr(v.partyName) : undefined,
    description: safeStr(v?.description),
    date: safeStr(v?.date),
    sourceRef: v?.sourceRef != null ? safeStr(v.sourceRef) : undefined,
    lines: Array.isArray(v?.lines)
      ? v.lines.map((l) => ({
          ...l,
          accountCode: safeStr(l?.accountCode),
          accountName: safeStr(l?.accountName),
          partyName: l?.partyName != null ? safeStr(l.partyName) : undefined,
          memo: l?.memo != null ? safeStr(l.memo) : undefined,
        }))
      : [],
  };
}

export function normalizeRepairRecord(r: RepairCard): RepairCard {
  return {
    ...r,
    ticketNo: safeStr(r?.ticketNo),
    customerName: safeStr(r?.customerName),
    customerPhone: safeStr(r?.customerPhone),
    deviceBrand: safeStr(r?.deviceBrand),
    deviceModel: safeStr(r?.deviceModel),
    reportedFault: safeStr(r?.reportedFault),
    technicalDiagnosis: safeStr(r?.technicalDiagnosis),
    imei: safeStr(r?.imei),
    technicianName: safeStr(r?.technicianName),
    notes: safeStr(r?.notes),
  };
}

export function normalizeInstallmentRecord(c: InstallmentContract): InstallmentContract {
  return {
    ...c,
    contractNo: safeStr(c?.contractNo),
    customerName: safeStr(c?.customerName),
    customerPhone: safeStr(c?.customerPhone),
    deviceName: safeStr(c?.deviceName),
    imei: safeStr(c?.imei),
  };
}

export function normalizeQuotationRecord(q: Quotation): Quotation {
  return {
    ...q,
    quotationNo: safeStr(q?.quotationNo),
    partyName: safeStr(q?.partyName),
    date: safeStr(q?.date),
  };
}

export function normalizeTrashItemRecord(t: TrashItem): TrashItem {
  return {
    ...t,
    originalId: safeStr(t?.originalId),
    title: safeStr(t?.title, 'سجل محذوف'),
    subtitle: t?.subtitle != null ? safeStr(t.subtitle) : undefined,
    amountSummary: t?.amountSummary != null ? safeStr(t.amountSummary) : undefined,
    deletedBy: safeStr(t?.deletedBy, 'المستخدم'),
    deletedAt: safeStr(t?.deletedAt),
    expiresAtMs: Number(t?.expiresAtMs) || Date.now() + 30 * 86400 * 1000,
    payload: t?.payload && typeof t.payload === 'object' ? t.payload : {},
  };
}

export const LEGACY_LOCAL_WORKSPACE_UIDS = new Set<string>([
  'amh_desktop_owner_workspace',
  'amh_mobile_owner_workspace',
  'default',
]);

export function readEmbeddedWorkspaceData(
  uid: string,
  onlyCollections?: Set<EmbeddedCollectionName>
): {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  auditLogs: AuditLogEntry[];
  shiftCloses: ShiftCloseRecord[];
  quotations: Quotation[];
  trashItems: TrashItem[];
  settings: WorkspaceSettings | null;
} {
  const shouldRead = (col: EmbeddedCollectionName) => !onlyCollections || onlyCollections.has(col);
  let uidCache = workspaceReadCache.get(uid);
  if (!uidCache) {
    uidCache = {};
    workspaceReadCache.set(uid, uidCache);
  }

  const getCachedOrBuild = <R>(col: EmbeddedCollectionName, builder: () => R): R => {
    const ver = collectionVersions[col];
    const hit = uidCache![col];
    if (hit && hit.version === ver) {
      return hit.value as R;
    }
    const built = builder();
    uidCache![col] = { version: ver, value: built };
    return built;
  };

  // Writes and hydration already store plain sanitized objects in memoryDb, so filterByOwner uses
  // lightweight shallow spreads instead of recursive deep-cloning every document on every read.
  const filterByOwner = <T extends { ownerId?: string }>(col: EmbeddedCollectionName): T[] => {
    const bucket = memoryDb.collections[col] || {};
    const allDocs: T[] = [];
    const exactDocs: T[] = [];
    const skipSoftDeleted = col !== 'trashItems' && col !== 'auditLogs';
    for (const [id, doc] of Object.entries(bucket)) {
      if (!doc || typeof doc !== 'object') continue;
      if (skipSoftDeleted && (doc.isDeleted === true || doc.deleted === true || isDocInTrashBin(uid, col, id))) continue;
      const rec = { ...doc, id } as unknown as T;
      allDocs.push(rec);
      if (
        !rec.ownerId ||
        rec.ownerId === uid ||
        LEGACY_LOCAL_WORKSPACE_UIDS.has(rec.ownerId)
      ) {
        exactDocs.push(rec);
      }
    }
    if (exactDocs.length === 0 && allDocs.length > 0 && col !== 'settings') {
      return allDocs;
    }
    return exactDocs;
  };

  const accounts: Account[] = shouldRead('accounts')
    ? getCachedOrBuild('accounts', () => {
        // Deduplicate accounts by code, preferring non-zero balance over 0-balance seeded placeholders
        const rawAccounts = filterByOwner<Account>('accounts').map(normalizeAccountRecord);
        const accountsByCode = new Map<string, Account>();
        for (const acc of rawAccounts) {
          const key = safeStr(acc.code || acc.id).trim();
          const prev = accountsByCode.get(key);
          if (!prev) {
            accountsByCode.set(key, acc);
          } else {
            const prevBal = Math.abs(Number(prev.balance) || 0);
            const currBal = Math.abs(Number(acc.balance) || 0);
            if (currBal > prevBal || (currBal === prevBal && acc.ownerId === uid)) {
              accountsByCode.set(key, acc);
            }
          }
        }
        return Array.from(accountsByCode.values()).sort((a, b) =>
          (a.code || '').localeCompare(b.code || '')
        );
      })
    : [];

  const parties: Party[] = shouldRead('parties')
    ? getCachedOrBuild('parties', () =>
        filterByOwner<Party>('parties')
          .map(normalizePartyRecord)
          .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'))
      )
    : [];

  const products: Product[] = shouldRead('products')
    ? getCachedOrBuild('products', () =>
        filterByOwner<Product>('products')
          .map(normalizeProductRecord)
          .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'))
      )
    : [];

  const imeis: ImeiRecord[] = shouldRead('imeis')
    ? getCachedOrBuild('imeis', () =>
        filterByOwner<ImeiRecord>('imeis').map(normalizeImeiRecord)
      )
    : [];

  const invoices: Invoice[] = shouldRead('invoices')
    ? getCachedOrBuild('invoices', () =>
        filterByOwner<Invoice>('invoices')
          .map(normalizeInvoiceRecord)
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      )
    : [];

  const repairs: RepairCard[] = shouldRead('repairs')
    ? getCachedOrBuild('repairs', () =>
        filterByOwner<RepairCard>('repairs')
          .map(normalizeRepairRecord)
          .sort((a, b) => (b.ticketNo || '').localeCompare(a.ticketNo || ''))
      )
    : [];

  const installments: InstallmentContract[] = shouldRead('installments')
    ? getCachedOrBuild('installments', () =>
        filterByOwner<InstallmentContract>('installments').map(normalizeInstallmentRecord)
      )
    : [];

  const vouchers: Voucher[] = shouldRead('vouchers')
    ? getCachedOrBuild('vouchers', () =>
        filterByOwner<Voucher>('vouchers')
          .map(normalizeVoucherRecord)
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      )
    : [];

  const auditLogs: AuditLogEntry[] = shouldRead('auditLogs')
    ? getCachedOrBuild('auditLogs', () =>
        filterByOwner<AuditLogEntry>('auditLogs').sort((a, b) =>
          `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`)
        )
      )
    : [];

  const shiftCloses: ShiftCloseRecord[] = shouldRead('shiftCloses')
    ? getCachedOrBuild('shiftCloses', () =>
        filterByOwner<ShiftCloseRecord>('shiftCloses').sort((a, b) =>
          (b.date || '').localeCompare(a.date || '')
        )
      )
    : [];

  const quotations: Quotation[] = shouldRead('quotations')
    ? getCachedOrBuild('quotations', () =>
        filterByOwner<Quotation>('quotations')
          .map(normalizeQuotationRecord)
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      )
    : [];

  const trashItems: TrashItem[] = shouldRead('trashItems')
    ? getCachedOrBuild('trashItems', () =>
        filterByOwner<TrashItem>('trashItems')
          .map(normalizeTrashItemRecord)
          .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''))
      )
    : [];

  const settings: WorkspaceSettings | null = shouldRead('settings')
    ? getCachedOrBuild('settings', () => {
        const rawSettings =
          memoryDb.collections.settings?.[uid] ||
          Object.values(memoryDb.collections.settings || {})[0];
        return rawSettings
          ? ({ ...DEFAULT_SETTINGS, ...rawSettings, ownerId: uid } as unknown as WorkspaceSettings)
          : null;
      })
    : null;

  return {
    accounts,
    parties,
    products,
    imeis,
    invoices,
    repairs,
    installments,
    vouchers,
    auditLogs,
    shiftCloses,
    quotations,
    trashItems,
    settings,
  };
}

export interface OtherOwnerLocalScan {
  otherOwnerIds: string[];
  invoices: number;
  vouchers: number;
  parties: number;
  products: number;
  repairs: number;
  installments: number;
  total: number;
}

export async function scanOtherOwnerRecordsInLocalDb(
  currentUid: string
): Promise<OtherOwnerLocalScan> {
  await hydrateEmbeddedDesktopDb();
  const ownerSet = new Set<string>();
  const counts = {
    invoices: 0,
    vouchers: 0,
    parties: 0,
    products: 0,
    repairs: 0,
    installments: 0,
  };
  const cols: Array<keyof typeof counts> = [
    'invoices',
    'vouchers',
    'parties',
    'products',
    'repairs',
    'installments',
  ];
  for (const col of cols) {
    const bucket = memoryDb.collections[col] || {};
    for (const rawDoc of Object.values(bucket)) {
      const docOwner = String((rawDoc as Record<string, unknown>)?.ownerId || '').trim();
      if (docOwner && docOwner !== currentUid && docOwner !== 'amh_desktop_owner_workspace') {
        ownerSet.add(docOwner);
        counts[col] += 1;
      }
    }
  }
  const total =
    counts.invoices +
    counts.vouchers +
    counts.parties +
    counts.products +
    counts.repairs +
    counts.installments;
  return {
    otherOwnerIds: Array.from(ownerSet),
    ...counts,
    total,
  };
}

export async function adoptOtherOwnerRecordsIntoCurrentUid(
  currentUid: string
): Promise<{ adoptedCount: number; invoices: number; vouchers: number }> {
  await hydrateEmbeddedDesktopDb();
  if (!currentUid) return { adoptedCount: 0, invoices: 0, vouchers: 0 };

  const targetCols: EmbeddedCollectionName[] = [
    'parties',
    'products',
    'imeis',
    'invoices',
    'vouchers',
    'repairs',
    'installments',
    'quotations',
  ];
  const ops: EmbeddedBatchOp[] = [];
  const pendingEntries: Array<{ path: string; type: 'upsert' | 'delete' }> = [];
  let adoptedInvoices = 0;
  let adoptedVouchers = 0;

  for (const col of targetCols) {
    const bucket = memoryDb.collections[col] || {};
    for (const [docId, rawDoc] of Object.entries(bucket)) {
      const rec = rawDoc as Record<string, unknown>;
      const docOwner = String(rec?.ownerId || '').trim();
      if (!docOwner || docOwner === currentUid || docOwner === 'amh_desktop_owner_workspace') {
        continue;
      }
      const nextDoc = {
        ...rec,
        ownerId: currentUid,
      };
      const path = `${col}/${docId}`;
      ops.push({ type: 'set', path, data: nextDoc, merge: false });
      pendingEntries.push({ path, type: 'upsert' });
      if (col === 'invoices') adoptedInvoices += 1;
      if (col === 'vouchers') adoptedVouchers += 1;
    }
  }

  if (ops.length > 0) {
    await localCommitBatch(ops);
    enqueuePendingCloudOps(currentUid, pendingEntries);
  }

  return {
    adoptedCount: ops.length,
    invoices: adoptedInvoices,
    vouchers: adoptedVouchers,
  };
}

export async function ensureEmbeddedDesktopDefaults(
  ownerId: string,
  currency: CurrencyCode = 'YER'
): Promise<void> {
  await hydrateEmbeddedDesktopDb();
  const current = readEmbeddedWorkspaceData(ownerId);
  const ops: EmbeddedBatchOp[] = [];
  const nowTs = { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 };

  if (current.accounts.length === 0) {
    for (const acc of STANDARD_CHART_ACCOUNTS) {
      const id = `acc_${ownerId.slice(0, 6)}_${acc.code}`;
      ops.push({
        type: 'set',
        path: `accounts/${id}`,
        data: {
          ownerId,
          code: acc.code,
          name: acc.name,
          parentCode: acc.parentCode,
          type: acc.type,
          isGroup: acc.isGroup,
          currency: acc.code === '1101' ? 'YER' : currency,
          balance: 0,
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      });
    }
  } else {
    const acc1102 = current.accounts.find((a) => a.code === '1102');
    if (acc1102) {
      const acc1101 = current.accounts.find((a) => a.code === '1101');
      if (acc1101 && Math.abs(Number(acc1102.balance) || 0) > 0.001) {
        ops.push({
          type: 'update',
          path: `accounts/${acc1101.id}`,
          data: {
            balance: Number(((Number(acc1101.balance) || 0) + (Number(acc1102.balance) || 0)).toFixed(2)),
            updatedAt: nowTs,
          },
        });
      }
      ops.push({
        type: 'delete',
        path: `accounts/${acc1102.id}`,
      });
    }
    const acc1103 = current.accounts.find((a) => a.code === '1103');
    if (acc1103 && isLegacyBankAccountName(acc1103.name)) {
      ops.push({
        type: 'update',
        path: `accounts/${acc1103.id}`,
        data: {
          name: 'الذيب للصرافة',
          updatedAt: nowTs,
        },
      });
    }
    const acc1105 = current.accounts.find((a) => a.code === '1105');
    if (acc1105 && acc1105.name === 'جوالي') {
      ops.push({
        type: 'update',
        path: `accounts/${acc1105.id}`,
        data: {
          name: 'تاجر جوالي',
          updatedAt: nowTs,
        },
      });
    }
    const existingCodes = new Set(current.accounts.map((a) => a.code));
    for (const acc of STANDARD_CHART_ACCOUNTS) {
      if (existingCodes.has(acc.code)) continue;
      const id = `acc_${ownerId.slice(0, 6)}_${acc.code}`;
      ops.push({
        type: 'set',
        path: `accounts/${id}`,
        data: {
          ownerId,
          code: acc.code,
          name: acc.name,
          parentCode: acc.parentCode,
          type: acc.type,
          isGroup: acc.isGroup,
          currency: acc.code === '1101' ? 'YER' : currency,
          balance: 0,
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      });
    }
  }

  if (!current.settings) {
    ops.push({
      type: 'set',
      path: `settings/${ownerId}`,
      data: {
        ownerId,
        ...DEFAULT_SETTINGS,
        baseCurrency: currency,
        exchangeRates: getDefaultRatesForBase(currency),
        updatedAt: nowTs,
      },
    });
  }

  if (ops.length > 0) {
    await localCommitBatch(ops);
  }
}
