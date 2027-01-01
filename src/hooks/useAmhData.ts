import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc as rawDeleteDoc,
  doc,
  getCountFromServer,
  getDocFromCache,
  getDocFromServer,
  getDocsFromCache,
  getDocsFromServer,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc as rawSetDoc,
  Timestamp,
  updateDoc as rawUpdateDoc,
  where,
  writeBatch as rawWriteBatch,
} from 'firebase/firestore';
import {
  auth,
  clearFirestoreQuotaPaused,
  commitOfflineSafe,
  db,
  disableFirestoreSync,
  enableFirestoreSync,
  flushPendingSync,
  handleFirestoreError,
  isFirestoreQuotaPaused,
  isQuotaExceededError,
  markFirestoreQuotaPaused,
  OperationType,
  subscribeDeferredWriteErrors,
  subscribeQuotaPaused,
} from '../lib/firebase';
import { formatAuditDiffSummary } from '../lib/auditDiff';
import {
  isMaxSaverModeEnabled,
  recordLocalFirestoreUsage,
} from '../lib/firestoreQuotaTracker';
import {
  broadcastCrossTabSyncSignal,
  formatOperatorWithPhoneTag,
  formatSyncTimestamp,
  getDeviceSyncRole,
  getOrCreateDeviceIdentity,
  getSyncSafetyPreferences,
  isPlatformAutoSyncActive,
  subscribeCrossTabSyncSignal,
  subscribeSyncSafetyPreferences,
  type DeviceSyncRole,
  type PendingSyncFailureDetail,
  type SyncLedgerSnapshotStats,
  type SyncSafetyTelemetry,
} from '../lib/syncEngine';
import {
  canMutateVouchersOnMobile,
  isPhoneReadOnlyMode,
  notifyPhoneReadOnlyBlocked,
  PHONE_READ_ONLY_MESSAGE,
} from '../lib/appMode';

function readWithTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`timeout: انتهت مهلة القراءة (${label}) بعد ${Math.round(timeoutMs / 1000)} ث`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}
import { compareDocsNewestFirst, extractTimestampMs, normalizeIsoDate } from '../lib/docSorting';
import {
  getNextUniqueInvoiceNo,
  getNextUniqueVoucherNo,
  resolveNumberConflictsInFirestore,
} from '../lib/numberConflictResolver';
import {
  computeAllProductsWeightedAverageUpdates,
  computeProductWeightedAverageFromHistory,
  computeWeightedAverageCost,
} from '../lib/weightedAverageCost';
import {
  computeAllAccountsBaseBalanceMap,
  computeAllPartiesMultiCurrencyMap,
  isAnyCashboxAccountCode,
  isCreditReturnInvoice,
  isPureCreditInvoiceZeroPaid,
  toYerAmountFromBase,
} from '../lib/multiCurrencyStatement';
import {
  computeMissingChartAccounts,
  PROTECTED_SYSTEM_ACCOUNT_CODES,
  STANDARD_CHART_ACCOUNTS,
} from '../lib/standardAccounts';
import {
  adoptOtherOwnerRecordsIntoCurrentUid,
  beginEmbeddedDbBatch,
  clearDeletedTombstone,
  clearPendingCloudOps,
  type EmbeddedBatchOp,
  type EmbeddedCollectionName,
  endEmbeddedDbBatch,
  enqueuePendingCloudOps,
  flushEmbeddedDbPersist,
  getDeltaWatermark,
  getDeletedTombstonesList,
  getEmbeddedCollectionVersions,
  getPendingCloudOps,
  getPendingCloudOpsCount,
  getPrimaryDoc,
  hydrateEmbeddedDesktopDb,
  isEmbeddedLocalModeActive,
  LEGACY_LOCAL_WORKSPACE_UIDS,
  localCommitBatch,
  localDeleteDoc,
  localSetDoc,
  localUpdateDoc,
  mergeAllCollectionsFromComputerSnapshot,
  mergeRemoteCollectionIntoPrimaryDb,
  readEmbeddedWorkspaceData,
  reloadEmbeddedDesktopDbFromDisk,
  replaceAllCollectionsFromComputerSnapshot,
  resetDeltaWatermarks,
  scanOtherOwnerRecordsInLocalDb,
  setDeltaWatermark,
  setEmbeddedLocalModeUid,
  subscribeEmbeddedDb,
} from '../lib/embeddedDesktopDb';
import { toUpperEnglishProductName } from '../lib/productSearch';
import {
  buildConfiguredManagerAndOmarAccounts,
  normalizeStaffAccounts,
} from '../lib/staffAuth';
import {
  AUTOTEXT_LOCAL_CHANGED_EVENT,
  applyRemoteAutoTextSyncBundle,
  readLocalAutoTextSyncBundle,
} from '../lib/autoTextEngine';
import {
  clearStoredRelayOutbox,
  enqueueRelayPush,
  flushMobileReminderSettingsOutbox,
  flushMobileVoucherOutbox,
  flushRelayOutbox,
  flushRelayOutboxDetailed,
  getMobileVoucherOutboxCount,
  getStoredRelaySeq,
  pullRelaySince,
  pushAutoSendSettingsToRelay,
  pushMobileVoucherToRelay,
  pushRelayAuthoritativeSnapshot,
  pushRelaySnapshotChunked,
  queueMobileReminderSettingsPatch,
  scheduleRelayAck,
  setActiveBalanceChecksum,
  setStoredRelaySeq,
  subscribeRelayEvents,
  type RelayPeerSummary,
  type SyncRelayDeltaEvent,
  type SyncRelayOp,
} from '../lib/realtimeSyncRelay';
import {
  computeBalanceChecksum,
  computeReconciliationPlan,
} from '../utils/balanceEngine';
import { listLocalBackupSnapshots } from '../lib/backupEngine';
import { seedFullDemoWorkspace, seedStandardAccounts } from '../lib/seedData';
import {
  Account,
  addMonthsISO,
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  AuditActionType,
  AuditLogEntry,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  convertBaseToForeign,
  convertToBase,
  convertToBaseExact,
  CurrencyCode,
  DailyAutoExpenseRule,
  DEFAULT_SETTINGS,
  EXPENSE_CATEGORIES,
  formatMoney,
  getCashboxAccountCode,
  getCashboxByAccountCode,
  getEffectiveRates,
  getEffectiveRatesForDate,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  InvoiceItem,
  InvoiceTemplateStyle,
  InvoiceType,
  isLegacyBankAccountName,
  LATEST_APP_VERSION,
  makeId,
  normalizeAutoScheduleSettings,
  normalizeDailyAutoExpenses,
  getStockTransferTitle,
  normalizeExchangeRateValue,
  normalizeWarehouseCode,
  NumberConflictEvent,
  Party,
  PaymentMethod,
  Product,
  Quotation,
  QuotationStatus,
  RepairCardType,
  RepairCard,
  RepairPart,
  RepairStatus,
  realTodayISO,
  resolveLatestAppVersion,
  roundExact,
  sanitizeCreditLimits,
  savePinnedTransactionDateState,
  SelfAuditFinding,
  ShiftCloseCashboxItem,
  ShiftCloseRecord,
  StaffRole,
  StockTransferSlip,
  StockTransferSlipItem,
  todayISO,
  TrashEntityType,
  TrashItem,
  Voucher,
  VoucherLine,
  VoucherType,
  WAREHOUSE_LABELS,
  WarehouseCode,
  WorkspaceSettings,
  EditConflictPending,
  INVOICE_TYPE_LABELS,
  REPAIR_STATUS_LABELS,
  VOUCHER_TYPE_LABELS,
} from '../types/amh';
import { stripUndefinedDeep } from '../lib/backupEngine';
import {
  checkAndNotifyInvoiceSupervisorAlerts,
  dispatchSupervisorWhatsAppAlert,
} from '../lib/supervisorAlerts';
import { mirrorOperationToSystemGroup } from '../lib/operationGroupMirror';

function clampStr(val: string | undefined, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function atomicIncrement(delta: number) {
  const num = Number((Number(delta) || 0).toFixed(2));
  const fv = increment(num) as unknown as Record<string, unknown>;
  if (fv && typeof fv === 'object' && typeof fv._operand !== 'number') {
    try {
      fv._operand = num;
    } catch {
      // Frozen object in some runtimes; extractIncrementOperand handles minified keys as well
    }
  }
  return fv as unknown as ReturnType<typeof increment>;
}

// Active session context for Local-First IndexedDB + Background Cloud Sync + Quota-Bypass Relay
let activeLocalFirstUid: string | null = null;
let activeCloudSyncEnabled = false;
let activeSyncPlatform = 'web';
let lastDiskChangeSignalAt = 0;
let manualSyncInFlight = false;

export function getLastLocalDataMutationMs(): number {
  return lastDiskChangeSignalAt;
}

function canPushDirectToCloud(): boolean {
  if (isPhoneReadOnlyMode()) return false;
  if (!manualSyncInFlight) return false;
  if (!activeLocalFirstUid || !activeCloudSyncEnabled) return false;
  if (isFirestoreQuotaPaused()) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (!auth.currentUser || auth.currentUser.uid !== activeLocalFirstUid) return false;
  return true;
}

function canPushToRelay(): boolean {
  if (isPhoneReadOnlyMode()) return false;
  if (!manualSyncInFlight) return false;
  if (!activeLocalFirstUid) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (!auth.currentUser || auth.currentUser.uid !== activeLocalFirstUid) return false;
  return true;
}

function pushPathsToRelay(
  uidSnapshot: string | null,
  items: Array<{ path: string; type: 'upsert' | 'delete' }>,
  options?: { force?: boolean }
): void {
  if (isPhoneReadOnlyMode()) return;
  if (!uidSnapshot || items.length === 0) return;
  if (options?.force) {
    if (!auth.currentUser || auth.currentUser.uid !== uidSnapshot) return;
  } else if (!canPushToRelay()) {
    return;
  }
  const now = Date.now();
  const relayOps: SyncRelayOp[] = [];
  for (const item of items) {
    const parts = item.path.split('/');
    if (parts.length < 2) continue;
    const col = parts[0];
    const docId = parts.slice(1).join('/');
    if (item.type === 'delete') {
      relayOps.push({ collection: col, docId, op: 'delete', updatedAtMs: now });
    } else {
      const localDoc = getPrimaryDoc(item.path);
      if (localDoc) {
        relayOps.push({
          collection: col,
          docId,
          op: 'upsert',
          data: localDoc,
          updatedAtMs: now,
        });
      }
    }
  }
  if (relayOps.length > 0) {
    enqueueRelayPush(uidSnapshot, relayOps, activeSyncPlatform);
  }
}

function markLocalDataChanged(): void {
  lastDiskChangeSignalAt = Date.now();
}

// Track debounced cloud sync/delete signal so every online mutation (invoice, voucher, party, delete)
// notifies other devices (Phone ↔ Computer) instantaneously via the single-doc settings/{uid} onSnapshot watcher.
const pendingStampBumpByUid = new Map<
  string,
  { timer: ReturnType<typeof setTimeout> | null; hadDelete: boolean }
>();
const lastSelfCloudStampByUid = new Map<string, string>();
const latestDeleteTokenByUid = new Map<string, string>();

function extractDeleteTokenFromStamp(stamp: string): string {
  if (!stamp) return '';
  const idx = stamp.indexOf('|d');
  if (idx >= 0) {
    return stamp.slice(idx + 2).trim();
  }
  if (stamp.endsWith(' D')) {
    return stamp;
  }
  return '';
}

function getPersistedDeleteToken(uidSnapshot: string): string {
  const mem = latestDeleteTokenByUid.get(uidSnapshot);
  if (mem) return mem;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(`amh_local_delete_epoch_${uidSnapshot}`) || '';
      if (stored) {
        latestDeleteTokenByUid.set(uidSnapshot, stored);
        return stored;
      }
    } catch {
      // Ignore storage error
    }
  }
  return '';
}

function pendingDeleteStampKey(uidSnapshot: string): string {
  return `amh_pending_delete_stamp_${uidSnapshot}`;
}

function markPendingDeleteStamp(uidSnapshot: string): void {
  if (!uidSnapshot || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(pendingDeleteStampKey(uidSnapshot), '1');
  } catch {
    // Ignore storage error
  }
}

function hasPendingDeleteStamp(uidSnapshot: string): boolean {
  if (!uidSnapshot || typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(pendingDeleteStampKey(uidSnapshot)) === '1';
  } catch {
    return false;
  }
}

function clearPendingDeleteStamp(uidSnapshot: string): void {
  if (!uidSnapshot || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(pendingDeleteStampKey(uidSnapshot));
  } catch {
    // Ignore storage error
  }
}

function rememberDeleteToken(uidSnapshot: string, token: string): void {
  if (!uidSnapshot || !token) return;
  latestDeleteTokenByUid.set(uidSnapshot, token);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`amh_local_delete_epoch_${uidSnapshot}`, token);
    } catch {
      // Ignore storage error
    }
  }
}

let stampSeqCounter = 0;

function makePreciseCloudStamp(hadDelete = false, uidSnapshot?: string): string {
  const nowMs = Date.now();
  stampSeqCounter = (stampSeqCounter + 1) % 1296;
  const seq = stampSeqCounter.toString(36);
  let deleteToken = uidSnapshot ? getPersistedDeleteToken(uidSnapshot) : '';
  if (hadDelete) {
    deleteToken = nowMs.toString(36);
    if (uidSnapshot) rememberDeleteToken(uidSnapshot, deleteToken);
  }
  // Compact format (~22 chars max) guarantees deleteToken is NEVER truncated by firestore.rules' 40-char limit.
  const core = `${nowMs.toString(36)}-${seq}`;
  return deleteToken ? `${core}|d${deleteToken}`.slice(0, 40) : core;
}

function isBusinessCollectionPath(docPath: string): boolean {
  if (!docPath) return false;
  const col = docPath.split('/')[0];
  return Boolean(col) && col !== 'settings' && col !== 'auditLogs';
}

async function writeSettingsCloudStampSafe(uidSnapshot: string, stamp: string): Promise<boolean> {
  if (isPhoneReadOnlyMode()) return false;
  if (!uidSnapshot) return false;
  const settingsRef = doc(db, 'settings', uidSnapshot);
  try {
    const ok = await commitOfflineSafe(
      rawUpdateDoc(settingsRef, {
        lastCloudSyncAt: stamp,
        updatedAt: serverTimestamp(),
      }),
      5000
    );
    if (ok) {
      if (stamp.includes('|d')) {
        clearPendingDeleteStamp(uidSnapshot);
      }
      return true;
    }
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaPaused();
      return false;
    }
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (/not-found|no document to update/i.test(`${code} ${msg}`)) {
      const localSettings = getPrimaryDoc(`settings/${uidSnapshot}`);
      const baseSettings = localSettings
        ? { ...DEFAULT_SETTINGS, ...localSettings, ownerId: uidSnapshot, lastCloudSyncAt: stamp }
        : { ...DEFAULT_SETTINGS, ownerId: uidSnapshot, lastCloudSyncAt: stamp };
      const payload = prepareDocForCloudPush(baseSettings, 'create', 'settings', uidSnapshot);
      payload.lastCloudSyncAt = stamp;
      try {
        const createdOk = await commitOfflineSafe(rawSetDoc(settingsRef, payload), 4000);
        if (createdOk && stamp.includes('|d')) {
          clearPendingDeleteStamp(uidSnapshot);
        }
        return createdOk;
      } catch (createErr) {
        if (isQuotaExceededError(createErr)) markFirestoreQuotaPaused();
        return false;
      }
    }
  }
  return false;
}

function pushCloudSyncStampNow(uidSnapshot: string, hadDelete: boolean): void {
  if (isPhoneReadOnlyMode()) return;
  const effectiveDelete = Boolean(hadDelete || hasPendingDeleteStamp(uidSnapshot));
  if (effectiveDelete && uidSnapshot) {
    markPendingDeleteStamp(uidSnapshot);
  }
  if (!uidSnapshot || !canPushDirectToCloud()) return;
  const stamp = makePreciseCloudStamp(effectiveDelete, uidSnapshot);
  lastSelfCloudStampByUid.set(uidSnapshot, stamp);
  void writeSettingsCloudStampSafe(uidSnapshot, stamp);
}

function flushPendingCloudSyncStamps(): void {
  for (const [uidKey, entry] of Array.from(pendingStampBumpByUid.entries())) {
    if (entry.timer) clearTimeout(entry.timer);
    pendingStampBumpByUid.delete(uidKey);
    pushCloudSyncStampNow(uidKey, entry.hadDelete);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingCloudSyncStamps);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingCloudSyncStamps();
    }
  });
}

function scheduleCloudSyncStampBump(
  uidSnapshot: string | null,
  touchedPaths: string[],
  hadDelete: boolean
): void {
  if (isPhoneReadOnlyMode()) return;
  if (!uidSnapshot) return;
  if (!touchedPaths.some(isBusinessCollectionPath)) return;
  if (hadDelete) {
    markPendingDeleteStamp(uidSnapshot);
  }
  if (!canPushDirectToCloud()) return;

  const existing = pendingStampBumpByUid.get(uidSnapshot);
  const nextHadDelete = Boolean(existing?.hadDelete || hadDelete || hasPendingDeleteStamp(uidSnapshot));
  if (existing?.timer) {
    clearTimeout(existing.timer);
  }
  // Near-instant stamp bump (150ms coalescing, flushed immediately on pagehide/tab switch)
  // so Phone <-> PC <-> Web sync triggers immediately in < 1 second
  const timer = setTimeout(() => {
    const entry = pendingStampBumpByUid.get(uidSnapshot);
    pendingStampBumpByUid.delete(uidSnapshot);
    pushCloudSyncStampNow(uidSnapshot, Boolean(entry?.hadDelete));
  }, 150);

  pendingStampBumpByUid.set(uidSnapshot, { timer, hadDelete: nextHadDelete });
}

// Local-First Offline-Resilient Write Wrappers:
// 1. Always persist immediately to local PC storage (memory + IndexedDB + desktop disk EXE if present).
// 2. Attempt Cloud Firestore sync with a strict timeout when online & quota is available.
// 3. On quota exhaustion, offline state, local-only session, or SDK backoff hang (>2.2s), resolve
//    cleanly and enqueue touched paths into pendingSyncQueue so the UI NEVER hangs or loses data.
function assertLocalSessionReady(): void {
  if (!activeLocalFirstUid) {
    throw new Error('لم يتم فتح مساحة العمل المحلية بعد — يرجى إعادة تسجيل الدخول.');
  }
}

async function runCloudWriteWithTimeout(
  writePromise: Promise<void>,
  timeoutMs = 4500,
  onLateSuccess?: () => void
): Promise<'synced' | 'quota' | 'deferred' | 'error'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let timedOut = false;
  try {
    return await Promise.race<'synced' | 'quota' | 'deferred' | 'error'>([
      writePromise.then(
        () => {
          settled = true;
          if (timedOut && onLateSuccess) {
            try {
              onLateSuccess();
            } catch {
              // Ignore late hook errors
            }
          }
          return 'synced';
        },
        (err) => {
          settled = true;
          if (isQuotaExceededError(err)) {
            markFirestoreQuotaPaused();
            return 'quota';
          }
          console.warn('[CloudWrite] Rejected, routing to fallback/pending queue:', err);
          return 'error';
        }
      ),
      new Promise<'deferred'>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          if (!settled) {
            void writePromise.catch((err) => {
              if (isQuotaExceededError(err)) {
                markFirestoreQuotaPaused();
              } else {
                console.warn('[CloudWrite] Late background write failed:', err);
              }
            });
          }
          resolve('deferred');
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const setDoc = (async (...args: Parameters<typeof rawSetDoc>) => {
  const [ref, data, opts] = args as [
    { path?: string },
    Record<string, unknown>,
    { merge?: boolean } | undefined,
  ];
  const docPath = ref?.path || '';
  const uidSnapshot = activeLocalFirstUid;

  if (isPhoneReadOnlyMode()) {
    notifyPhoneReadOnlyBlocked();
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
  assertLocalSessionReady();
  recordLocalFirestoreUsage('writes', 1);

  const cleanData = (sanitizePlainValueForCloud(data || {}) || {}) as Record<string, unknown>;
  await localSetDoc(docPath, cleanData, Boolean(opts?.merge));
  markLocalDataChanged();
  if (uidSnapshot && docPath) {
    pushPathsToRelay(uidSnapshot, [{ path: docPath, type: 'upsert' }]);
    const enqueuedAtMs = enqueuePendingCloudOps(
      uidSnapshot,
      [{ path: docPath, type: 'upsert' }],
      { silent: false }
    );
    if (canPushDirectToCloud()) {
      void (async () => {
        const cloudCall = opts
          ? rawSetDoc(ref as Parameters<typeof rawSetDoc>[0], cleanData, opts)
          : rawSetDoc(ref as Parameters<typeof rawSetDoc>[0], cleanData);
        const outcome = await runCloudWriteWithTimeout(cloudCall, 4500, () => {
          clearPendingCloudOps(uidSnapshot, [docPath], enqueuedAtMs);
          if (isBusinessCollectionPath(docPath)) pushCloudSyncStampNow(uidSnapshot, false);
        });
        if (outcome === 'synced') {
          clearPendingCloudOps(uidSnapshot, [docPath], enqueuedAtMs);
          scheduleCloudSyncStampBump(uidSnapshot, [docPath], false);
        }
      })();
    }
  }
}) as typeof rawSetDoc;

const updateDoc = (async (...args: unknown[]) => {
  const ref = args[0] as { path?: string } | undefined;
  const docPath = ref?.path || '';
  const uidSnapshot = activeLocalFirstUid;

  if (isPhoneReadOnlyMode()) {
    notifyPhoneReadOnlyBlocked();
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
  assertLocalSessionReady();
  recordLocalFirestoreUsage('writes', 1);

  let rawPatch: Record<string, unknown>;
  if (typeof args[1] === 'string') {
    rawPatch = {};
    for (let i = 1; i + 1 < args.length; i += 2) {
      rawPatch[String(args[i])] = args[i + 1];
    }
  } else {
    rawPatch = (args[1] as Record<string, unknown>) || {};
  }

  const patch = (sanitizePlainValueForCloud(rawPatch) || {}) as Record<string, unknown>;
  await localUpdateDoc(docPath, patch);
  markLocalDataChanged();
  if (uidSnapshot && docPath && Object.keys(patch).length > 0) {
    pushPathsToRelay(uidSnapshot, [{ path: docPath, type: 'upsert' }]);
    const enqueuedAtMs = enqueuePendingCloudOps(
      uidSnapshot,
      [{ path: docPath, type: 'upsert' }],
      { silent: false }
    );
    if (canPushDirectToCloud()) {
      void (async () => {
        const outcome = await runCloudWriteWithTimeout(
          (rawUpdateDoc as (...fnArgs: unknown[]) => Promise<void>)(ref, patch),
          4500,
          () => {
            clearPendingCloudOps(uidSnapshot, [docPath], enqueuedAtMs);
            if (isBusinessCollectionPath(docPath)) pushCloudSyncStampNow(uidSnapshot, false);
          }
        );
        if (outcome === 'synced') {
          clearPendingCloudOps(uidSnapshot, [docPath], enqueuedAtMs);
          scheduleCloudSyncStampBump(uidSnapshot, [docPath], false);
        }
      })();
    }
  }
}) as typeof rawUpdateDoc;

const deleteDoc = (async (...args: Parameters<typeof rawDeleteDoc>) => {
  const [ref] = args as [{ path?: string }];
  const docPath = ref?.path || '';
  const uidSnapshot = activeLocalFirstUid;

  if (isPhoneReadOnlyMode()) {
    notifyPhoneReadOnlyBlocked();
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
  assertLocalSessionReady();
  recordLocalFirestoreUsage('deletes', 1);

  await localDeleteDoc(docPath);
  markLocalDataChanged();
  if (uidSnapshot && docPath) {
    pushPathsToRelay(uidSnapshot, [{ path: docPath, type: 'delete' }]);
    if (isBusinessCollectionPath(docPath)) {
      markPendingDeleteStamp(uidSnapshot);
    }
    const enqueuedAtMs = enqueuePendingCloudOps(
      uidSnapshot,
      [{ path: docPath, type: 'delete' }],
      { silent: false }
    );
    if (canPushDirectToCloud()) {
      void (async () => {
        const outcome = await runCloudWriteWithTimeout(rawDeleteDoc(...args), 4500, () => {
          clearPendingCloudOps(uidSnapshot, [docPath], enqueuedAtMs);
          if (isBusinessCollectionPath(docPath)) pushCloudSyncStampNow(uidSnapshot, true);
        });
        if (outcome === 'synced') {
          clearPendingCloudOps(uidSnapshot, [docPath], enqueuedAtMs);
          scheduleCloudSyncStampBump(uidSnapshot, [docPath], true);
        }
      })();
    }
  }
}) as typeof rawDeleteDoc;

function writeBatch(firestore: typeof db) {
  const localOps: EmbeddedBatchOp[] = [];
  const touched: Array<{ path: string; type: 'upsert' | 'delete' }> = [];
  const cloudOps: Array<{
    type: 'set' | 'update' | 'delete';
    path: string;
    ref: { path?: string };
    data?: Record<string, unknown>;
    opts?: { merge?: boolean };
  }> = [];
  const cloudBatch = rawWriteBatch(firestore);
  let cloudBatchStageFailed = false;

  const dualBatch = {
    set: (ref: { path?: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      const path = ref?.path || '';
      const cleanData = (sanitizePlainValueForCloud(data || {}) || {}) as Record<string, unknown>;
      localOps.push({ type: 'set', path, data: cleanData, merge: Boolean(opts?.merge) });
      if (path) {
        touched.push({ path, type: 'upsert' });
        cloudOps.push({ type: 'set', path, ref, data: cleanData, opts });
      }
      try {
        if (opts) {
          cloudBatch.set(ref as Parameters<typeof cloudBatch.set>[0], cleanData, opts);
        } else {
          cloudBatch.set(ref as Parameters<typeof cloudBatch.set>[0], cleanData);
        }
      } catch (stageErr) {
        cloudBatchStageFailed = true;
        console.warn('[CloudBatch] Skipped invalid set payload for', path, stageErr);
      }
      return dualBatch;
    },
    update: (ref: { path?: string }, patch: Record<string, unknown>) => {
      const path = ref?.path || '';
      const cleanPatch = (sanitizePlainValueForCloud(patch || {}) || {}) as Record<string, unknown>;
      localOps.push({ type: 'update', path, data: cleanPatch });
      if (path) {
        touched.push({ path, type: 'upsert' });
        cloudOps.push({ type: 'update', path, ref, data: cleanPatch });
      }
      try {
        if (Object.keys(cleanPatch).length > 0) {
          cloudBatch.update(ref as Parameters<typeof cloudBatch.update>[0], cleanPatch);
        }
      } catch (stageErr) {
        cloudBatchStageFailed = true;
        console.warn('[CloudBatch] Skipped invalid update payload for', path, stageErr);
      }
      return dualBatch;
    },
    delete: (ref: { path?: string }) => {
      const path = ref?.path || '';
      localOps.push({ type: 'delete', path });
      if (path) {
        touched.push({ path, type: 'delete' });
        cloudOps.push({ type: 'delete', path, ref });
      }
      try {
        cloudBatch.delete(ref as Parameters<typeof cloudBatch.delete>[0]);
      } catch (stageErr) {
        cloudBatchStageFailed = true;
        console.warn('[CloudBatch] Skipped invalid delete ref for', path, stageErr);
      }
      return dualBatch;
    },
    commit: async () => {
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        throw new Error(PHONE_READ_ONLY_MESSAGE);
      }
      const uidSnapshot = activeLocalFirstUid;
      assertLocalSessionReady();

      // Always commit to local memory + queued IDB/Disk first so saves finish in < 10ms without blocking UI on network latency
      await localCommitBatch(localOps);
      markLocalDataChanged();
      if (uidSnapshot && touched.length > 0) {
        broadcastCrossTabSyncSignal(uidSnapshot, 'local_write');
        pushPathsToRelay(uidSnapshot, touched);
      }

      const touchedPaths = touched.map((t) => t.path);
      const hadDelete = touched.some((t) => t.type === 'delete');
      if (hadDelete && uidSnapshot && touchedPaths.some(isBusinessCollectionPath)) {
        markPendingDeleteStamp(uidSnapshot);
      }

      if (!uidSnapshot || touched.length === 0) return;

      const enqueuedAtMs = enqueuePendingCloudOps(uidSnapshot, touched, { silent: false });
      if (!canPushDirectToCloud()) return;

      const commitCloudOpsChunked = async (): Promise<'synced' | 'quota' | 'deferred' | 'offline' | 'error'> => {
        if (cloudBatchStageFailed) return 'error';
        if (cloudOps.length <= 450) {
          return runCloudWriteWithTimeout(cloudBatch.commit(), 8000, () => {
            if (touchedPaths.length > 0) {
              clearPendingCloudOps(uidSnapshot, touchedPaths, enqueuedAtMs);
              if (touchedPaths.some(isBusinessCollectionPath)) {
                pushCloudSyncStampNow(uidSnapshot, hadDelete);
              }
            }
          });
        }
        for (let i = 0; i < cloudOps.length; i += 450) {
          const chunk = cloudOps.slice(i, i + 450);
          const chunkBatch = rawWriteBatch(firestore);
          for (const op of chunk) {
            if (op.type === 'delete') {
              chunkBatch.delete(op.ref as Parameters<typeof chunkBatch.delete>[0]);
            } else if (op.type === 'set') {
              if (op.opts) {
                chunkBatch.set(op.ref as Parameters<typeof chunkBatch.set>[0], op.data || {}, op.opts);
              } else {
                chunkBatch.set(op.ref as Parameters<typeof chunkBatch.set>[0], op.data || {});
              }
            } else if (op.type === 'update' && op.data && Object.keys(op.data).length > 0) {
              chunkBatch.update(op.ref as Parameters<typeof chunkBatch.update>[0], op.data);
            }
          }
          const chunkOutcome = await runCloudWriteWithTimeout(chunkBatch.commit(), 8000);
          if (chunkOutcome !== 'synced') {
            return chunkOutcome;
          }
        }
        if (touchedPaths.length > 0) {
          clearPendingCloudOps(uidSnapshot, touchedPaths, enqueuedAtMs);
          if (touchedPaths.some(isBusinessCollectionPath)) {
            pushCloudSyncStampNow(uidSnapshot, hadDelete);
          }
        }
        return 'synced';
      };

      // Dispatch Firestore commit immediately in background so slow connections or SDK backoff never stall the user interface
      void (async () => {
        const outcome = await commitCloudOpsChunked();

        if (outcome === 'synced') {
          clearPendingCloudOps(uidSnapshot, touchedPaths, enqueuedAtMs);
          scheduleCloudSyncStampBump(uidSnapshot, touchedPaths, hadDelete);
          return;
        }

        if (outcome === 'error' && canPushDirectToCloud() && !isFirestoreQuotaPaused()) {
          // If an atomic cloud batch rejected (e.g. a single subsidiary doc wasn't on Firestore yet),
          // apply individual delete/update/set operations in background so valid invoices/vouchers NEVER stay stuck.
          const confirmedPaths: string[] = [];
          await Promise.all(
            cloudOps.map(async (cOp) => {
              let singleOk = false;
              const colName = cOp.path.split('/')[0] || '';
              try {
                if (cOp.type === 'delete') {
                  singleOk =
                    (await runCloudWriteWithTimeout(
                      rawDeleteDoc(cOp.ref as Parameters<typeof rawDeleteDoc>[0]),
                      5000
                    )) === 'synced';
                } else if (cOp.type === 'update' && cOp.data && Object.keys(cOp.data).length > 0) {
                  singleOk =
                    (await runCloudWriteWithTimeout(
                      (rawUpdateDoc as (ref: unknown, data: Record<string, unknown>) => Promise<void>)(
                        cOp.ref,
                        cOp.data
                      ),
                      5000
                    )) === 'synced';
                  if (!singleOk) {
                    const localFallback = getPrimaryDoc(cOp.path);
                    if (localFallback) {
                      const createPayload = prepareDocForCloudPush(
                        localFallback,
                        'create',
                        colName,
                        uidSnapshot
                      );
                      singleOk =
                        (await runCloudWriteWithTimeout(
                          rawSetDoc(cOp.ref as Parameters<typeof rawSetDoc>[0], createPayload),
                          5000
                        )) === 'synced';
                    }
                  }
                } else if (cOp.type === 'set' && cOp.data) {
                  const p = cOp.opts
                    ? rawSetDoc(cOp.ref as Parameters<typeof rawSetDoc>[0], cOp.data, cOp.opts)
                    : rawSetDoc(cOp.ref as Parameters<typeof rawSetDoc>[0], cOp.data);
                  singleOk = (await runCloudWriteWithTimeout(p, 5000)) === 'synced';
                  if (!singleOk) {
                    const localFallback = getPrimaryDoc(cOp.path);
                    if (localFallback) {
                      const createPayload = prepareDocForCloudPush(
                        localFallback,
                        'create',
                        colName,
                        uidSnapshot
                      );
                      singleOk =
                        (await runCloudWriteWithTimeout(
                          rawSetDoc(cOp.ref as Parameters<typeof rawSetDoc>[0], createPayload),
                          5000
                        )) === 'synced';
                    }
                  }
                }
              } catch {
                singleOk = false;
              }
              if (singleOk) {
                confirmedPaths.push(cOp.path);
              }
            })
          );
          if (confirmedPaths.length > 0) {
            clearPendingCloudOps(uidSnapshot, confirmedPaths, enqueuedAtMs);
            scheduleCloudSyncStampBump(
              uidSnapshot,
              confirmedPaths,
              cloudOps.some((op) => op.type === 'delete' && confirmedPaths.includes(op.path))
            );
          }
        }
      })();
    },
  };
  return dualBatch as unknown as ReturnType<typeof rawWriteBatch>;
}

const DELTA_SYNC_COLLECTIONS: EmbeddedCollectionName[] = [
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

function sanitizePlainValueForCloud(val: unknown): unknown {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (typeof val === 'function') {
    return undefined;
  }
  if (Array.isArray(val)) {
    return val
      .filter((item) => item !== undefined && typeof item !== 'function')
      .map((item) => sanitizePlainValueForCloud(item))
      .filter((item) => item !== undefined);
  }
  if (val && typeof val === 'object') {
    const proto = Object.getPrototypeOf(val);
    // Preserve Firestore FieldValue sentinels (serverTimestamp, increment, deleteField), Timestamp, Date, etc.
    if (proto === Object.prototype || proto === null) {
      const cleaned: Record<string, unknown> = {};
      for (const [subK, subV] of Object.entries(val as Record<string, unknown>)) {
        if (subV === undefined || typeof subV === 'function') continue;
        const nextV = sanitizePlainValueForCloud(subV);
        if (nextV === undefined) continue;
        cleaned[subK] = nextV;
      }
      return cleaned;
    }
  }
  return val;
}

// Strictly aligned with firestore.rules so queued offline invoices/vouchers NEVER fail hasOnly or immutability rules
const CLOUD_ALLOWED_FIELDS: Record<string, Set<string>> = {
  accounts: new Set([
    'ownerId', 'code', 'name', 'parentCode', 'type', 'isGroup', 'currency', 'balance', 'openingBalances', 'creditLimits', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  parties: new Set([
    'ownerId', 'name', 'partyType', 'category', 'phone', 'email', 'address', 'accountCode', 'priceTier',
    'creditLimit', 'creditLimits', 'loyaltyPoints', 'balance', 'openingBalances', 'notes', 'debtReminderEnabled',
    'debtReminderFrequency', 'debtReminderChannel', 'debtNotifyStaff', 'nextReminderDate',
    'lastReminderSentAt', 'debtReminderNote', 'smsReminderEnabled', 'smsReminderFrequency',
    'smsReminderSimSlot', 'nextSmsReminderDate', 'lastSmsSentAt', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  products: new Set([
    'ownerId', 'sku', 'barcode', 'name', 'category', 'brand', 'warehouse', 'unit', 'supplierId', 'supplierName',
    'requiresImei', 'costPrice', 'retailPrice', 'semiWholesalePrice', 'wholesalePrice', 'stockQty', 'minStock',
    'warrantyMonths', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  imeis: new Set([
    'ownerId', 'imei', 'imei2', 'productId', 'productName', 'brand', 'color', 'storage', 'status',
    'supplierName', 'purchaseInvoiceNo', 'purchaseDate', 'purchasePrice', 'customerName', 'saleInvoiceNo',
    'saleDate', 'salePrice', 'warrantyExpiry', 'notes', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  invoices: new Set([
    'ownerId', 'invoiceNo', 'invoiceType', 'paymentMethod', 'partyId', 'partyName', 'partyPhone', 'partyEmail',
    'warehouse', 'cashbox', 'currency', 'exchangeRate', 'exchangeRateAtTime', 'items', 'subtotal', 'discount', 'taxRate', 'tax',
    'total', 'paidAmount', 'remainingAmount', 'templateStyle', 'emailSentAt', 'whatsappSentAt', 'status',
    'sourcePlatform', 'originalNo', 'renumberedAt', 'lastEditedByDeviceId', 'recordedBy', 'notes', 'date', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  repairs: new Set([
    'ownerId', 'ticketNo', 'cardType', 'customerId', 'customerName', 'customerPhone', 'deviceBrand', 'deviceModel',
    'imei', 'passcode', 'accessoriesReceived', 'reportedFault', 'technicalDiagnosis', 'technicianName', 'status',
    'estimatedCost', 'partsCost', 'laborCost', 'totalCost', 'advancePaid', 'remainingAmount', 'currency',
    'exchangeRate', 'warrantyDays', 'partsUsed', 'expectedDeliveryDate', 'deliveredAt', 'parentTicketNo',
    'smsNotified', 'recordedBy', 'notes', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  installments: new Set([
    'ownerId', 'contractNo', 'invoiceNo', 'customerId', 'customerName', 'customerPhone', 'guarantorName',
    'guarantorPhone', 'deviceName', 'imei', 'totalPrice', 'downPayment', 'financedAmount', 'monthsCount',
    'monthlyAmount', 'paidTotal', 'remainingTotal', 'nextDueDate', 'status', 'schedule', 'recordedBy',
    'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  vouchers: new Set([
    'ownerId', 'voucherNo', 'voucherType', 'sourceModule', 'sourceRef', 'date', 'currency', 'exchangeRateAtTime', 'totalAmount',
    'nativeAmount', 'description', 'cashbox', 'partyId', 'partyName', 'partyPhone', 'whatsappSentAt', 'lines',
    'status', 'sourcePlatform', 'originalNo', 'renumberedAt', 'recordedBy', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
  quotations: new Set([
    'ownerId', 'quotationNo', 'partyId', 'partyName', 'partyPhone', 'currency', 'exchangeRate', 'items',
    'subtotal', 'discount', 'taxRate', 'tax', 'total', 'validUntil', 'status', 'convertedInvoiceNo',
    'recordedBy', 'notes', 'date', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
  ]),
};

const CLOUD_MUTABLE_UPDATE_FIELDS: Record<string, string[]> = {
  accounts: ['code', 'name', 'parentCode', 'type', 'isGroup', 'currency', 'balance', 'openingBalances', 'creditLimits', 'isDeleted', 'deletedAt'],
  parties: [
    'name', 'partyType', 'category', 'phone', 'email', 'address', 'accountCode', 'priceTier', 'creditLimit',
    'creditLimits', 'loyaltyPoints', 'balance', 'openingBalances', 'notes', 'debtReminderEnabled', 'debtReminderFrequency',
    'debtReminderChannel', 'debtNotifyStaff', 'nextReminderDate', 'lastReminderSentAt', 'debtReminderNote',
    'smsReminderEnabled', 'smsReminderFrequency', 'smsReminderSimSlot', 'nextSmsReminderDate', 'lastSmsSentAt',
    'isDeleted', 'deletedAt',
  ],
  products: [
    'sku', 'barcode', 'name', 'category', 'brand', 'warehouse', 'unit', 'supplierId', 'supplierName',
    'requiresImei', 'costPrice', 'retailPrice', 'semiWholesalePrice', 'wholesalePrice', 'stockQty', 'minStock',
    'warrantyMonths', 'isDeleted', 'deletedAt',
  ],
  imeis: [
    'imei2', 'color', 'storage', 'status', 'customerName', 'purchaseInvoiceNo', 'saleInvoiceNo', 'saleDate',
    'salePrice', 'warrantyExpiry', 'notes', 'isDeleted', 'deletedAt',
  ],
  invoices: [
    'invoiceNo', 'originalNo', 'renumberedAt',
    'invoiceType', 'paymentMethod', 'partyId', 'partyName', 'partyPhone', 'partyEmail', 'warehouse', 'cashbox',
    'currency', 'exchangeRate', 'exchangeRateAtTime', 'items', 'subtotal', 'discount', 'taxRate', 'tax', 'total', 'paidAmount',
    'remainingAmount', 'templateStyle', 'emailSentAt', 'whatsappSentAt', 'status', 'sourcePlatform', 'lastEditedByDeviceId', 'recordedBy', 'notes', 'date',
    'isDeleted', 'deletedAt',
  ],
  repairs: [
    'cardType', 'status', 'customerId', 'customerName', 'customerPhone', 'deviceBrand', 'deviceModel', 'imei',
    'passcode', 'accessoriesReceived', 'reportedFault', 'technicalDiagnosis', 'technicianName', 'partsUsed',
    'estimatedCost', 'partsCost', 'laborCost', 'totalCost', 'advancePaid', 'remainingAmount', 'currency',
    'exchangeRate', 'warrantyDays', 'expectedDeliveryDate', 'deliveredAt', 'parentTicketNo', 'smsNotified', 'recordedBy', 'notes',
    'isDeleted', 'deletedAt',
  ],
  installments: ['paidTotal', 'remainingTotal', 'nextDueDate', 'status', 'schedule', 'recordedBy', 'isDeleted', 'deletedAt'],
  vouchers: [
    'voucherNo', 'originalNo', 'renumberedAt', 'sourceRef',
    'date', 'currency', 'exchangeRateAtTime', 'totalAmount', 'nativeAmount', 'description', 'cashbox', 'partyId', 'partyName',
    'partyPhone', 'whatsappSentAt', 'lines', 'status', 'sourcePlatform', 'recordedBy', 'isDeleted', 'deletedAt',
  ],
  quotations: ['status', 'convertedInvoiceNo', 'isDeleted', 'deletedAt'],
};

const PROTECTED_CORE_COLLECTIONS = new Set([
  'accounts',
  'parties',
  'products',
  'imeis',
  'invoices',
  'vouchers',
  'repairs',
  'installments',
  'quotations',
]);

function prepareDocForCloudPush(
  rawDoc: Record<string, unknown>,
  mode: 'create' | 'update' | 'preserve' = 'update',
  colName?: string,
  targetUid?: string
): Record<string, unknown> {
  const allowedSet = colName ? CLOUD_ALLOWED_FIELDS[colName] : undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawDoc)) {
    if (k === 'id' || v === undefined) continue;
    if (allowedSet && !allowedSet.has(k)) continue;
    if (k === 'updatedAt') {
      out[k] = serverTimestamp();
      continue;
    }
    if (k === 'createdAt') {
      if (mode === 'update') {
        // Omit createdAt on merge-updates so Firestore preserves existing.createdAt (with exact nanoseconds)
        // and affectedKeys() never trips createdAt immutability rules.
        continue;
      }
      if (mode === 'create') {
        out[k] = serverTimestamp();
        continue;
      }
      if (
        v &&
        typeof v === 'object' &&
        'seconds' in (v as Record<string, unknown>) &&
        typeof (v as { seconds?: unknown }).seconds === 'number'
      ) {
        const sec = Math.trunc((v as { seconds: number }).seconds || 0);
        const rawNs = (v as { nanoseconds?: unknown }).nanoseconds;
        const ns =
          typeof rawNs === 'number' && Number.isFinite(rawNs)
            ? Math.max(0, Math.min(999999999, Math.trunc(rawNs)))
            : 0;
        out[k] = new Timestamp(sec, ns);
      } else {
        out[k] = serverTimestamp();
      }
      continue;
    }
    if (typeof v === 'function') continue;
    const sanitized = sanitizePlainValueForCloud(v);
    if (sanitized !== undefined) {
      out[k] = sanitized;
    }
  }
  if (targetUid) {
    out.ownerId = targetUid;
  }
  // Guarantee required constraints for invoices & vouchers so offline-created records always pass firestore.rules
  if (colName === 'invoices') {
    if (typeof out.partyName !== 'string' || !out.partyName.trim()) {
      out.partyName = 'عميل نقدي';
    }
    if (typeof out.exchangeRate === 'number' && out.exchangeRate <= 0) {
      out.exchangeRate = 1;
    }
    if (typeof out.total === 'number' && out.total < 0) out.total = 0;
    if (typeof out.paidAmount === 'number' && out.paidAmount < 0) out.paidAmount = 0;
    if (typeof out.remainingAmount === 'number' && out.remainingAmount < 0) out.remainingAmount = 0;
  } else if (colName === 'vouchers') {
    if (typeof out.description !== 'string' || !out.description.trim()) {
      out.description = 'سند محاسبي';
    }
    if (typeof out.totalAmount === 'number' && out.totalAmount < 0) out.totalAmount = 0;
    if (typeof out.nativeAmount === 'number' && out.nativeAmount < 0) out.nativeAmount = 0;
  }
  if (mode === 'create' && !('createdAt' in out)) {
    out.createdAt = serverTimestamp();
  }
  if (!('updatedAt' in out)) {
    out.updatedAt = serverTimestamp();
  }
  return out;
}

function buildCloudUpdatePatch(
  colName: string,
  localDoc: Record<string, unknown>,
  serverDoc: Record<string, unknown>
): Record<string, unknown> {
  const mutableKeys = CLOUD_MUTABLE_UPDATE_FIELDS[colName];
  const patch: Record<string, unknown> = {};
  const keysToCompare = mutableKeys || Object.keys(localDoc).filter((k) => k !== 'id' && k !== 'ownerId' && k !== 'createdAt' && k !== 'updatedAt');
  for (const key of keysToCompare) {
    if (!(key in localDoc) || localDoc[key] === undefined) continue;
    const nextVal = sanitizePlainValueForCloud(localDoc[key]);
    if (nextVal === undefined) continue;
    const prevVal = serverDoc[key] !== undefined ? sanitizePlainValueForCloud(serverDoc[key]) : undefined;
    if (JSON.stringify(nextVal) !== JSON.stringify(prevVal)) {
      patch[key] = nextVal;
    }
  }
  return patch;
}

export interface CloudRecoveryReport {
  ranAt: string;
  email: string;
  uid: string;
  recoveredFromCacheCount: number;
  pushedPendingCount: number;
  remainingPendingCount: number;
  cloudInvoicesCount: number;
  cloudVouchersCount: number;
  cloudPartiesCount: number;
  cloudProductsCount: number;
  latestInvoiceDate: string;
  latestInvoiceNo: string;
  latestVoucherDate: string;
  latestVoucherNo: string;
  otherLocalOwnerDocsCount: number;
  otherLocalOwnerInvoices: number;
  otherLocalOwnerVouchers: number;
  bestCloudBackup: {
    id: string;
    backupDate: string;
    backupTime: string;
    invoicesCount: number;
    vouchersCount: number;
    hasMoreThanLive: boolean;
  } | null;
  bestLocalBackup: {
    id: string;
    backupDate: string;
    backupTime: string;
    invoicesCount: number;
    vouchersCount: number;
    hasMoreThanLive: boolean;
  } | null;
  error?: string;
}

export interface PushLocalToCloudResult {
  pushedCount: number;
  newlyQueuedCount: number;
  alreadySyncedCount: number;
  remainingPendingCount: number;
  otherOwnerCount: number;
  error?: string;
}

export interface ComputerSyncResult {
  id: number;
  status: 'synced_with_pc' | 'queued_for_pc' | 'failed';
  title: string;
  detail: string;
  pcOnline: boolean;
  pcDeviceName?: string;
  pushedCount: number;
  pulledCount: number;
  conflictsResolved: number;
  at: string;
}

export function useAmhData(
  uid: string | null,
  activeOperatorName = 'المدير',
  cloudAuthUid?: string | null,
  activeOperatorRole: StaffRole = 'manager'
) {
  const effectiveCloudAuthUid =
    cloudAuthUid !== undefined ? cloudAuthUid : auth.currentUser?.uid || null;
  const isCloudAuthenticated = Boolean(uid && effectiveCloudAuthUid && effectiveCloudAuthUid === uid);
  const isPhoneOperator = getOrCreateDeviceIdentity().platform === 'apk';
  const operatorLabel = formatOperatorWithPhoneTag(activeOperatorName || 'المدير', isPhoneOperator, false);
  const editOperatorLabel = formatOperatorWithPhoneTag(activeOperatorName || 'المدير', isPhoneOperator, true);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const latestProductsRef = useRef<Product[]>([]);
  const [imeis, setImeis] = useState<ImeiRecord[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [repairs, setRepairs] = useState<RepairCard[]>([]);
  const [installments, setInstallments] = useState<InstallmentContract[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [shiftCloses, setShiftCloses] = useState<ShiftCloseRecord[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [pendingEditConflict, setPendingEditConflict] = useState<EditConflictPending | null>(null);
  const [resolvingEditConflict, setResolvingEditConflict] = useState<boolean>(false);
  const forceIgnoreConflictIdRef = useRef<string | null>(null);
  const pendingConflictContinuationRef = useRef<(() => Promise<void>) | null>(null);
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Cross-Platform Auto-Sync State (PC-Primary Authority: Desktop/PC ↔ Mobile)
  const [currentDevice] = useState(() => getOrCreateDeviceIdentity(DEFAULT_SETTINGS.appVersion));
  const deviceRole: DeviceSyncRole = getDeviceSyncRole(currentDevice.platform);
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncingNow, setSyncingNow] = useState<boolean>(false);
  const [syncStartedAt, setSyncStartedAt] = useState<number | null>(null);
  const [hasPendingWrites, setHasPendingWrites] = useState<boolean>(false);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [realtimeConnected, setRealtimeConnected] = useState<boolean>(false);
  const [relayConnected, setRelayConnected] = useState<boolean>(false);
  const [realtimeRetryNonce, setRealtimeRetryNonce] = useState<number>(0);
  const relaySeededUidRef = useRef<string | null>(null);
  const relayCollectionSeedSigRef = useRef<Map<string, string>>(new Map());
  const relayForcedSnapSeqRef = useRef<number>(-1);
  const lastPcAuthoritativeReplaceSigRef = useRef<string>('');
  const lastPcSnapPullSigRef = useRef<string>('');
  const lastMobileChecksumHealRef = useRef<string>('');
  const lastMobileHealAttemptMsRef = useRef<number>(0);
  const lastPeerMismatchHealMsRef = useRef<number>(0);
  const lastCountProbeMsRef = useRef<number>(0);
  const lastWakeSyncMsRef = useRef<number>(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(() => {
    if (typeof window !== 'undefined' && uid) {
      try {
        const saved = window.localStorage.getItem(`amh_last_sync_success_at_${uid}`);
        if (saved) return saved;
      } catch {
        // ignore
      }
    }
    return '';
  });
  const [lastSyncDurationSec, setLastSyncDurationSec] = useState<number | null>(null);
  const [lastSyncFailureAt, setLastSyncFailureAt] = useState<string | null>(() => {
    if (typeof window !== 'undefined' && uid) {
      try {
        return window.localStorage.getItem(`amh_last_sync_failure_at_${uid}`) || null;
      } catch {
        // ignore
      }
    }
    return null;
  });
  const [lastSyncFailureReason, setLastSyncFailureReason] = useState<string | null>(() => {
    if (typeof window !== 'undefined' && uid) {
      try {
        return window.localStorage.getItem(`amh_last_sync_failure_reason_${uid}`) || null;
      } catch {
        // ignore
      }
    }
    return null;
  });
  const [syncToast, setSyncToast] = useState<{
    id: number;
    kind: 'success' | 'error';
    title: string;
    detail: string;
    at: string;
  } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [peerSummary, setPeerSummary] = useState<RelayPeerSummary | null>(null);
  const peerSummaryRef = useRef<RelayPeerSummary | null>(null);
  const [computerSyncResult, setComputerSyncResult] = useState<ComputerSyncResult | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(() => isFirestoreQuotaPaused());
  const [conflictEvents, setConflictEvents] = useState<NumberConflictEvent[]>([]);
  const [safetyPrefs, setSafetyPrefs] = useState(() => getSyncSafetyPreferences());
  useEffect(() => subscribeSyncSafetyPreferences(setSafetyPrefs), []);
  const [protectedDocsCount, setProtectedDocsCount] = useState<number>(0);
  const [antiWipeBlockedCount, setAntiWipeBlockedCount] = useState<number>(0);
  const [lastGuardNotice, setLastGuardNotice] = useState<string | null>(null);
  const [lastGuardAt, setLastGuardAt] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);
  const deviceRegisteredRef = useRef<boolean>(false);
  const resolvingConflictsRef = useRef<boolean>(false);
  const dailyAutoExpenseLockRef = useRef<boolean>(false);
  const realtimeRetryAttemptRef = useRef<number>(0);
  const cloudReceivedRef = useRef<Set<string>>(new Set());
  const pendingResyncRef = useRef<{ requested: boolean; force: boolean }>({
    requested: false,
    force: false,
  });
  const pendingRetryAttemptRef = useRef<number>(0);
  const flushInFlightRef = useRef<Promise<number> | null>(null);
  const [pendingFailures, setPendingFailures] = useState<PendingSyncFailureDetail[]>([]);
  const [syncLedgerStats, setSyncLedgerStats] = useState<SyncLedgerSnapshotStats | undefined>(
    undefined
  );
  const lastPendingFailureRef = useRef<{ count: number; reason: string }>({
    count: 0,
    reason: '',
  });
  const lastRelayFlushCountRef = useRef<number>(0);
  const HOURLY_SYNC_INTERVAL_MS = 60 * 60 * 1000;
  const getLastSyncRunStorageKey = (targetUid: string) => `amh_last_sync_run_ms_${targetUid}`;

  const updatePeerSummary = useCallback((next?: RelayPeerSummary | null) => {
    if (!next) return;
    peerSummaryRef.current = next;
    setPeerSummary(next);
  }, []);

  const emitComputerSyncOutcome = useCallback(
    (params: {
      ok: boolean;
      errorReason?: string;
      pushedCount: number;
      pulledCount: number;
      conflictsResolved?: number;
      summaryOverride?: RelayPeerSummary | null;
      notifyToast?: boolean;
    }): ComputerSyncResult => {
      const nowStamp = formatSyncTimestamp(new Date());
      const nowId = Date.now();
      const summary = params.summaryOverride ?? peerSummaryRef.current;
      const pcOnline = Boolean(summary?.pcOnlineNow);
      const pcName = summary?.pcDeviceName || 'الكمبيوتر';
      const conflicts = Number(params.conflictsResolved) || 0;
      const pushed = Math.max(0, Number(params.pushedCount) || 0);
      const pulled = Math.max(0, Number(params.pulledCount) || 0);

      let result: ComputerSyncResult;
      if (!params.ok) {
        result = {
          id: nowId,
          status: 'failed',
          title:
            deviceRole === 'mobile_secondary'
              ? 'فشلت المزامنة مع الكمبيوتر ✕'
              : 'فشلت المزامنة ✕',
          detail:
            params.errorReason ||
            'تعذر إتمام المزامنة مع الخادم — بياناتك محفوظة محلياً بأمان وسيُعاد المحاولة.',
          pcOnline,
          pcDeviceName: pcName,
          pushedCount: pushed,
          pulledCount: pulled,
          conflictsResolved: conflicts,
          at: nowStamp,
        };
      } else if (deviceRole === 'mobile_secondary') {
        const opsSummary =
          pulled > 0
            ? ` (تم استلام ${pulled} سجل وتحديث الأرصدة)`
            : ' (جميع البيانات متطابقة مع آخر نسخة)';
        const conflictNote =
          conflicts > 0 ? ` · تم حل ${conflicts} تضارب رقمي تلقائياً` : '';

        if (pcOnline) {
          result = {
            id: nowId,
            status: 'synced_with_pc',
            title: 'تمت المزامنة مع الكمبيوتر بنجاح ✓',
            detail: `${pcName} متصل ومحدّث الآن${opsSummary}${conflictNote} — وضع العرض فقط`,
            pcOnline: true,
            pcDeviceName: pcName,
            pushedCount: 0,
            pulledCount: pulled,
            conflictsResolved: conflicts,
            at: nowStamp,
          };
        } else {
          const lastSeenNote =
            summary?.pcLastSeenMs && summary.pcLastSeenMs > 0
              ? ` · آخر اتصال للكمبيوتر: ${formatSyncTimestamp(new Date(summary.pcLastSeenMs)).slice(11, 16)}`
              : '';
          result = {
            id: nowId,
            status: 'queued_for_pc',
            title: 'تم التحديث من الخادم — الكمبيوتر غير مفتوح حالياً',
            detail: `تم جلب آخر نسخة محفوظة من الخادم${opsSummary}${conflictNote} (الهاتف للعرض فقط)${lastSeenNote}.`,
            pcOnline: false,
            pcDeviceName: pcName,
            pushedCount: 0,
            pulledCount: pulled,
            conflictsResolved: conflicts,
            at: nowStamp,
          };
        }
      } else {
        const mobileOnline = Boolean(summary?.mobileOnlineNow);
        const mobileNote = mobileOnline
          ? `الهاتف (${summary?.mobileDeviceName || 'الأندرويد'}) متصل ومحدّث`
          : 'البيانات محفوظة على الخادم وسيستلمها الهاتف تلقائياً';
        const opsSummary =
          pushed > 0 || pulled > 0
            ? ` · رفع ${pushed} واستلام ${pulled} سجل`
            : ' · تطابق كامل';
        const conflictNote =
          conflicts > 0 ? ` · تم حل ${conflicts} تضارب رقمي` : '';
        result = {
          id: nowId,
          status: 'synced_with_pc',
          title: 'تمت المزامنة بنجاح ✓',
          detail: `${mobileNote}${opsSummary}${conflictNote}`,
          pcOnline: true,
          pcDeviceName: pcName,
          pushedCount: pushed,
          pulledCount: pulled,
          conflictsResolved: conflicts,
          at: nowStamp,
        };
      }

      setComputerSyncResult(result);
      if (params.notifyToast === true) {
        setSyncToast({
          id: result.id,
          kind: result.status === 'failed' ? 'error' : 'success',
          title: result.title,
          detail: result.detail,
          at: result.at,
        });
      }
      return result;
    },
    [deviceRole]
  );

  const recordSyncSuccess = useCallback(
    (durationMs: number, options?: { notify?: boolean; pushedCount?: number }) => {
      const nowStamp = formatSyncTimestamp(new Date());
      const durationSec = Math.max(0, Math.round(durationMs / 1000));
      setLastSyncedAt(nowStamp);
      setLastSyncDurationSec(durationSec);
      setSyncError(null);
      if (typeof window !== 'undefined' && uid) {
        try {
          window.localStorage.setItem(`amh_last_sync_success_at_${uid}`, nowStamp);
        } catch {
          // ignore
        }
      }
      void options;
    },
    [uid]
  );

  const recordSyncFailure = useCallback(
    (reason: string) => {
      const nowStamp = formatSyncTimestamp(new Date());
      setSyncError(reason);
      setLastSyncFailureAt(nowStamp);
      setLastSyncFailureReason(reason);
      if (typeof window !== 'undefined' && uid) {
        try {
          window.localStorage.setItem(`amh_last_sync_failure_at_${uid}`, nowStamp);
          window.localStorage.setItem(`amh_last_sync_failure_reason_${uid}`, reason);
        } catch {
          // ignore
        }
      }
      emitComputerSyncOutcome({
        ok: false,
        errorReason: reason,
        pushedCount: 0,
        pulledCount: 0,
        notifyToast: true,
      });
    },
    [uid, emitComputerSyncOutcome]
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !uid) return;
    try {
      const savedSuccess = window.localStorage.getItem(`amh_last_sync_success_at_${uid}`);
      if (savedSuccess) setLastSyncedAt(savedSuccess);
      const savedFailAt = window.localStorage.getItem(`amh_last_sync_failure_at_${uid}`);
      const savedFailReason = window.localStorage.getItem(`amh_last_sync_failure_reason_${uid}`);
      if (savedFailAt) setLastSyncFailureAt(savedFailAt);
      if (savedFailReason) setLastSyncFailureReason(savedFailReason);
    } catch {
      // ignore
    }
  }, [uid]);

  const prevQuotaPausedRef = useRef<boolean>(isFirestoreQuotaPaused());
  const runDeltaSyncRef = useRef<
    ((options?: { force?: boolean; allowQuotaRetry?: boolean; fastDelta?: boolean }) => Promise<void>) | null
  >(null);
  const autoScheduleMirrorHashRef = useRef<string>('');

  useEffect(() => {
    return subscribeQuotaPaused((paused) => {
      const wasPaused = prevQuotaPausedRef.current;
      prevQuotaPausedRef.current = paused;
      setQuotaExceeded(paused);
      if (paused) {
        setSyncError(null);
      } else if (wasPaused) {
        // Manual sync only: reset retry counter without triggering automatic background sync
        pendingRetryAttemptRef.current = 0;
      }
    });
  }, []);

  // Surface any deferred background write failure (e.g. permission-denied / quota) cleanly
  useEffect(() => {
    return subscribeDeferredWriteErrors((err) => {
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaPaused();
        return;
      }
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (/permission|unauthenticated/i.test(msg)) {
        setSyncError(
          'تعذر رفع بعض التعديلات للسحابة لعدم توثيق جلسة Google — اضغط «ربط حساب Google» أو أعد تسجيل الدخول بنفس حساب الهاتف.'
        );
      }
    });
  }, []);

  // Hydrate instant local mirror on frame 0 (even before Firebase Auth finishes initializing)
  useEffect(() => {
    if (!uid) {
      setAccounts([]);
      setParties([]);
      latestProductsRef.current = [];
      setProducts([]);
      setImeis([]);
      setInvoices([]);
      setRepairs([]);
      setInstallments([]);
      setVouchers([]);
      setAuditLogs([]);
      setShiftCloses([]);
      setQuotations([]);
      setTrashItems([]);
      setSettings(null);
      setIsDbHydrated(false);
      setLoading(false);
      cloudReceivedRef.current = new Set();
      return;
    }

    setIsDbHydrated(false);
    setLoading(true);
  }, [uid]);

  // Real-time Local-First Sync: every save writes to local IndexedDB immediately (< 10ms),
  // pushes instantly to the zero-quota Relay stream, and syncs directly to Firestore when online & under quota.
  useEffect(() => {
    activeLocalFirstUid = uid;
    activeCloudSyncEnabled = Boolean(uid && isCloudAuthenticated);
    activeSyncPlatform = currentDevice.platform;
    setEmbeddedLocalModeUid(uid);
    return () => {
      if (activeLocalFirstUid === uid) {
        activeLocalFirstUid = null;
        activeCloudSyncEnabled = false;
        setEmbeddedLocalModeUid(null);
      }
    };
  }, [uid, isCloudAuthenticated, currentDevice.platform]);

  const [isDbHydrated, setIsDbHydrated] = useState<boolean>(false);
  const [localBalanceChecksum, setLocalBalanceChecksum] = useState<string>('');
  const localBalanceChecksumRef = useRef<string>('');
  localBalanceChecksumRef.current = localBalanceChecksum;
  const missingIndexColsRef = useRef<Set<string>>(new Set());
  const deltaSyncRunningRef = useRef<boolean>(false);
  const sessionInitialReconcileDoneRef = useRef<string | null>(null);
  const lastRemoteSettingsStampRef = useRef<string>('');
  const lastRemoteDeleteStampRef = useRef<string>('');
  const lastAutoDeltaCheckMsRef = useRef<number>(0);

  // Normalize settings document consistently for both IndexedDB and Delta-Synced Firestore payloads
  const normalizeWorkspaceSettings = useCallback(
    (raw: WorkspaceSettings | null, ownerUid: string): WorkspaceSettings => {
      if (!raw) {
        return {
          ownerId: ownerUid,
          ...DEFAULT_SETTINGS,
          staffAccounts: normalizeStaffAccounts(DEFAULT_SETTINGS.staffAccounts),
          dailyAutoExpenses: normalizeDailyAutoExpenses(DEFAULT_SETTINGS.dailyAutoExpenses, true),
          autoSchedule: normalizeAutoScheduleSettings(DEFAULT_SETTINGS.autoSchedule),
        };
      }
      const isLegacyDefaultPhone = !raw.companyPhone || raw.companyPhone === '+966 50 123 4567';
      const rawBaseCurrency: CurrencyCode = ALL_CURRENCIES.includes(raw.baseCurrency)
        ? raw.baseCurrency
        : DEFAULT_SETTINGS.baseCurrency;
      const effectiveExchangeRates = getEffectiveRates({
        baseCurrency: rawBaseCurrency,
        exchangeRates: raw.exchangeRates,
      });
      const legacyTechSet = new Set(['م. أحمد المنصور', 'م. خالد العلي', 'م. سامر الحسن']);
      const rawTechList = Array.isArray(raw.technicians) ? raw.technicians : [];
      const cleanedTechs = rawTechList
        .map((t) => String(t || '').trim())
        .filter((t) => Boolean(t) && !legacyTechSet.has(t));
      if (!cleanedTechs.includes('المهندس عبدالرحمن ظافر')) {
        cleanedTechs.unshift('المهندس عبدالرحمن ظافر');
      }
      return {
        ...DEFAULT_SETTINGS,
        ...raw,
        ownerId: ownerUid,
        companyName:
          typeof raw.companyName === 'string' && raw.companyName.trim()
            ? raw.companyName
            : DEFAULT_SETTINGS.companyName,
        baseCurrency: rawBaseCurrency,
        exchangeRates: effectiveExchangeRates,
        technicians: cleanedTechs,
        taxRate: Number.isFinite(Number(raw.taxRate)) ? Number(raw.taxRate) : 0,
        companyPhone: isLegacyDefaultPhone ? DEFAULT_SETTINGS.companyPhone : String(raw.companyPhone || ''),
        whatsappCountryCode:
          !raw.whatsappCountryCode ||
          (isLegacyDefaultPhone && raw.whatsappCountryCode === '966')
            ? DEFAULT_SETTINGS.whatsappCountryCode
            : raw.whatsappCountryCode,
        whatsappFallbackPhone:
          raw.whatsappFallbackPhone ||
          (isLegacyDefaultPhone ? DEFAULT_SETTINGS.whatsappFallbackPhone : ''),
        managerReminderPhone: raw.managerReminderPhone || DEFAULT_SETTINGS.managerReminderPhone,
        staffReminderPhones: (() => {
          const list = Array.isArray(raw.staffReminderPhones) ? [...raw.staffReminderPhones] : [];
          const hasOmar = list.some((p) => (p || '').replace(/\D/g, '').endsWith('777853253'));
          if (!hasOmar) list.unshift('+967777853253');
          return list;
        })(),
        apkDownloadUrl: raw.apkDownloadUrl || '',
        exeDownloadUrl: raw.exeDownloadUrl || '',
        appVersion: resolveLatestAppVersion(raw.appVersion),
        appUpdates: Array.isArray(raw.appUpdates) ? raw.appUpdates : [],
        autoSyncEnabled: raw.autoSyncEnabled ?? true,
        autoSyncApk: raw.autoSyncApk ?? true,
        autoSyncExe: raw.autoSyncExe ?? true,
        autoSyncOfflineCache: raw.autoSyncOfflineCache ?? true,
        autoSyncIntervalSec: Number.isFinite(Number(raw.autoSyncIntervalSec))
          ? Number(raw.autoSyncIntervalSec)
          : 0,
        lastCloudSyncAt: raw.lastCloudSyncAt || '',
        syncedDevices: Array.isArray(raw.syncedDevices) ? raw.syncedDevices : [],
        exchangeRatesUpdatedAt: raw.exchangeRatesUpdatedAt || '',
        exchangeRateHistory: Array.isArray(raw.exchangeRateHistory)
          ? raw.exchangeRateHistory.map((h) => {
              const entryBase: CurrencyCode =
                h && ALL_CURRENCIES.includes(h.baseCurrency) ? h.baseCurrency : rawBaseCurrency;
              return {
                ...h,
                baseCurrency: entryBase,
                rates: getEffectiveRates({
                  baseCurrency: entryBase,
                  exchangeRates: h?.rates,
                }),
              };
            })
          : [],
        whatsappDebtReminderTemplate: raw.whatsappDebtReminderTemplate || '',
        customerCategories:
          Array.isArray(raw.customerCategories) && raw.customerCategories.length > 0
            ? raw.customerCategories
            : DEFAULT_SETTINGS.customerCategories,
        supplierCategories:
          Array.isArray(raw.supplierCategories) && raw.supplierCategories.length > 0
            ? raw.supplierCategories
            : DEFAULT_SETTINGS.supplierCategories,
        autoDailyBackupEnabled: raw.autoDailyBackupEnabled ?? true,
        autoDailyBackupRetentionDays: Number.isFinite(Number(raw.autoDailyBackupRetentionDays))
          ? Math.min(90, Math.max(7, Math.round(Number(raw.autoDailyBackupRetentionDays))))
          : 30,
        lastDailyBackupDate: raw.lastDailyBackupDate || '',
        lastDailyBackupAt: raw.lastDailyBackupAt || '',
        autoBackupToWhatsAppGroup: raw.autoBackupToWhatsAppGroup ?? true,
        lastWhatsAppGroupBackupDate: raw.lastWhatsAppGroupBackupDate || '',
        supervisorAlertsEnabled: raw.supervisorAlertsEnabled ?? true,
        supervisorAlertMaxDiscountPct: Number.isFinite(Number(raw.supervisorAlertMaxDiscountPct))
          ? Math.min(100, Math.max(0, Number(raw.supervisorAlertMaxDiscountPct)))
          : 5,
        supervisorAlertOnDelete: raw.supervisorAlertOnDelete ?? true,
        supervisorAlertOnBelowCost: raw.supervisorAlertOnBelowCost ?? true,
        supervisorAlertOnOpeningBalance: raw.supervisorAlertOnOpeningBalance ?? true,
        supervisorAlertToGroup: raw.supervisorAlertToGroup ?? false,
        autoMirrorOperationsToGroup: raw.autoMirrorOperationsToGroup ?? false,
        lastSelfAuditDate: raw.lastSelfAuditDate || '',
        staffLoginEnabled: Boolean(raw.staffLoginEnabled),
        staffAccounts: normalizeStaffAccounts(raw.staffAccounts),
        dailyAutoExpenses: normalizeDailyAutoExpenses(raw.dailyAutoExpenses, true),
        autoSchedule: normalizeAutoScheduleSettings(raw.autoSchedule),
        lastBackupRestoreAt: raw.lastBackupRestoreAt || '',
        lastBackupRestoreBy: raw.lastBackupRestoreBy || '',
      };
    },
    []
  );

  // Recover any documents present in Firestore's own persistent IndexedDB cache (0 network / 0 quota)
  const recoverFromFirestoreLocalCache = useCallback(
    async (
      targetUid: string,
      options?: { mergeMissingDocs?: boolean; enqueueMissing?: boolean }
    ): Promise<number> => {
      if (!targetUid) return 0;
      let recoveredDocs = 0;
      const mergeMissingDocs = Boolean(options?.mergeMissingDocs);
      const enqueueMissing = Boolean(options?.enqueueMissing);

      try {
        const cachedSettings = await getDocFromCache(doc(db, 'settings', targetUid));
        if (cachedSettings.exists()) {
          const sData = cachedSettings.data() as Record<string, unknown>;
          await mergeRemoteCollectionIntoPrimaryDb(
            targetUid,
            'settings',
            [{ id: targetUid, data: { ...sData, ownerId: targetUid } }],
            0,
            false
          );
        }
      } catch {
        // Cache miss on settings is fine
      }

      const currentSnap = readEmbeddedWorkspaceData(targetUid);
      for (const colName of DELTA_SYNC_COLLECTIONS) {
        const existingList = (currentSnap as unknown as Record<string, Array<{ id?: string }>>)[
          colName
        ];
        const isAccountsOnlyZeroDefaults =
          colName === 'accounts' &&
          Array.isArray(existingList) &&
          existingList.every(
            (a) => Math.abs(Number((a as { balance?: unknown }).balance) || 0) < 0.001
          );
        if (
          !mergeMissingDocs &&
          Array.isArray(existingList) &&
          existingList.length > 0 &&
          !isAccountsOnlyZeroDefaults
        ) {
          continue;
        }

        const existingIds = new Set(
          Array.isArray(existingList) ? existingList.map((d) => String(d?.id || '')) : []
        );

        try {
          let snap = await getDocsFromCache(
            query(collection(db, colName), where('ownerId', '==', targetUid))
          );
          if (snap.empty || mergeMissingDocs) {
            // Also scan full collection cache table in case query target wasn't indexed in cache
            const fullCacheSnap = await getDocsFromCache(collection(db, colName));
            if (fullCacheSnap.size > snap.size) {
              snap = fullCacheSnap;
            }
          }
          if (!snap.empty) {
            const allCached = snap.docs.map((d) => ({
              id: d.id,
              data: d.data() as Record<string, unknown>,
            }));
            const matchingOwner = allCached.filter(
              (item) =>
                !item.data.ownerId ||
                item.data.ownerId === targetUid ||
                item.data.ownerId === 'amh_desktop_owner_workspace'
            );
            const chosen = matchingOwner.length > 0 ? matchingOwner : allCached;
            const docsToMerge = mergeMissingDocs
              ? chosen.filter((item) => !existingIds.has(item.id))
              : chosen;
            const normalizedDocs = docsToMerge.map((item) => ({
              id: item.id,
              data: { ...item.data, ownerId: targetUid },
            }));
            if (normalizedDocs.length > 0) {
              await mergeRemoteCollectionIntoPrimaryDb(
                targetUid,
                colName,
                normalizedDocs,
                0,
                false
              );
              if (enqueueMissing && PROTECTED_CORE_COLLECTIONS.has(colName)) {
                enqueuePendingCloudOps(
                  targetUid,
                  normalizedDocs.map((d) => ({ path: `${colName}/${d.id}`, type: 'upsert' }))
                );
              }
              recoveredDocs += normalizedDocs.length;
            }
          }
        } catch {
          // Ignore individual collection cache miss
        }
      }

      return recoveredDocs;
    },
    []
  );

  // PRIMARY LOCAL-FIRST INDEXEDDB ENGINE:
  // All reads, searches, dashboard KPIs, reports & statements run 100% locally off IndexedDB (zero cloud reads!).
  // Tracks per-collection versions so saving one entity never re-sorts or re-renders unrelated collections.
  useEffect(() => {
    if (!uid) return;

    let disposed = false;
    let dbHydratedForEffect = false;
    let lastSyncedVersions: Partial<Record<EmbeddedCollectionName, number>> = {};
    let lastPendingCount = -1;

    const syncStateFromPrimaryIndexedDb = () => {
      if (disposed) return;
      const curVersions = getEmbeddedCollectionVersions();
      const changedCols = new Set<EmbeddedCollectionName>();
      (Object.keys(curVersions) as EmbeddedCollectionName[]).forEach((col) => {
        if (curVersions[col] !== lastSyncedVersions[col]) {
          changedCols.add(col);
        }
      });

      if (changedCols.size > 0) {
        const snap = readEmbeddedWorkspaceData(uid, changedCols);
        lastSyncedVersions = curVersions;

        if (changedCols.has('accounts')) setAccounts(snap.accounts);
        if (changedCols.has('parties')) setParties(snap.parties);
        if (changedCols.has('products')) {
          const normalizedProds = snap.products.map((p) => ({
            ...p,
            warehouse: normalizeWarehouseCode(p.warehouse),
          }));
          latestProductsRef.current = normalizedProds;
          setProducts(normalizedProds);
        }
        if (changedCols.has('imeis')) setImeis(snap.imeis);
        if (changedCols.has('invoices')) {
          setInvoices(
            snap.invoices
              .map((inv) => ({
                ...inv,
                warehouse: normalizeWarehouseCode(inv.warehouse),
              }))
              .sort((a, b) =>
                compareDocsNewestFirst(
                  { date: a.date, createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.invoiceNo },
                  { date: b.date, createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.invoiceNo }
                )
              )
          );
        }
        if (changedCols.has('repairs')) {
          const legacyNames = new Set(['م. أحمد المنصور', 'م. خالد العلي', 'م. سامر الحسن']);
          const normalizedRepairs = snap.repairs.map((r) =>
            r.technicianName && legacyNames.has(r.technicianName.trim())
              ? { ...r, technicianName: 'المهندس عبدالرحمن ظافر' }
              : r
          );
          setRepairs(
            normalizedRepairs.sort((a, b) =>
              compareDocsNewestFirst(
                {
                  date: a.deliveredAt || a.expectedDeliveryDate || '',
                  createdAt: a.createdAt,
                  updatedAt: a.updatedAt,
                  docNo: a.ticketNo,
                },
                {
                  date: b.deliveredAt || b.expectedDeliveryDate || '',
                  createdAt: b.createdAt,
                  updatedAt: b.updatedAt,
                  docNo: b.ticketNo,
                }
              )
            )
          );
        }
        if (changedCols.has('installments')) {
          setInstallments(
            [...snap.installments].sort((a, b) =>
              compareDocsNewestFirst(
                { date: a.nextDueDate || '', createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.contractNo },
                { date: b.nextDueDate || '', createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.contractNo }
              )
            )
          );
        }
        if (changedCols.has('vouchers')) {
          setVouchers(
            [...snap.vouchers].sort((a, b) =>
              compareDocsNewestFirst(
                { date: a.date, createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.voucherNo },
                { date: b.date, createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.voucherNo }
              )
            )
          );
        }
        if (changedCols.has('auditLogs')) setAuditLogs(snap.auditLogs);
        if (changedCols.has('shiftCloses')) setShiftCloses(snap.shiftCloses);
        if (changedCols.has('quotations')) {
          setQuotations(
            [...snap.quotations].sort((a, b) =>
              compareDocsNewestFirst(
                { date: a.date, createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.quotationNo },
                { date: b.date, createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.quotationNo }
              )
            )
          );
        }
        if (changedCols.has('trashItems')) {
          setTrashItems(
            [...(snap.trashItems || [])].sort((a, b) =>
              (b.deletedAt || '').localeCompare(a.deletedAt || '')
            )
          );
        }
        if (changedCols.has('settings') && snap.settings) {
          setSettings(normalizeWorkspaceSettings(snap.settings, uid));
          const remoteAutoJson = snap.settings.autoSchedule?.autoTextStateJson;
          if (typeof remoteAutoJson === 'string' && remoteAutoJson.trim()) {
            applyRemoteAutoTextSyncBundle(remoteAutoJson);
          }
        }
        if (
          changedCols.has('accounts') ||
          changedCols.has('parties') ||
          changedCols.has('invoices') ||
          changedCols.has('vouchers') ||
          changedCols.has('settings')
        ) {
          const fullSnap = readEmbeddedWorkspaceData(uid);
          const chk = computeBalanceChecksum(
            fullSnap.accounts,
            fullSnap.parties,
            fullSnap.invoices,
            fullSnap.vouchers,
            normalizeWorkspaceSettings(fullSnap.settings || null, uid)
          );
          if (deviceRole === 'pc_primary') {
            setActiveBalanceChecksum(chk);
          }
          setLocalBalanceChecksum(chk);
        }
      }

      const pendingCount = getPendingCloudOpsCount(uid);
      if (pendingCount !== lastPendingCount) {
        lastPendingCount = pendingCount;
        setPendingSyncCount(pendingCount);
        setHasPendingWrites(pendingCount > 0);
      }
      if (dbHydratedForEffect) {
        setIsDbHydrated(true);
        setLoading(false);
      }
    };

    const unsub = subscribeEmbeddedDb(syncStateFromPrimaryIndexedDb);
    const unsubCrossTab = subscribeCrossTabSyncSignal((signal) => {
      if (signal.uid !== uid) return;
      if (!getSyncSafetyPreferences().crossTabCoordination) return;
      void reloadEmbeddedDesktopDbFromDisk().then((updated) => {
        if (updated && !disposed) {
          syncStateFromPrimaryIndexedDb();
        }
      });
    });

    void hydrateEmbeddedDesktopDb().then(() => {
      if (disposed) return;
      dbHydratedForEffect = true;
      syncStateFromPrimaryIndexedDb();
    });

    return () => {
      disposed = true;
      unsub();
      unsubCrossTab();
    };
  }, [uid, isCloudAuthenticated, normalizeWorkspaceSettings, deviceRole]);

  // Flush locally queued IndexedDB mutations to Relay immediately AND Firestore when online & quota is available
  // Protected by flushInFlightRef so two flushes can never race each other.
  const flushPendingLocalQueueToCloud = useCallback(async (targetUid: string, deadlineMs?: number): Promise<number> => {
    if (isPhoneReadOnlyMode()) return 0;
    if (flushInFlightRef.current) {
      return flushInFlightRef.current;
    }
    const isPastDeadline = () => typeof deadlineMs === 'number' && deadlineMs > 0 && Date.now() >= deadlineMs;
    const runner = (async (): Promise<number> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return 0;
    }
    if (!auth.currentUser || auth.currentUser.uid !== targetUid) return 0;

    const pending = getPendingCloudOps(targetUid);
    lastRelayFlushCountRef.current = 0;
    if (pending.length > 0 && !isPastDeadline()) {
      // Force-enqueue to Relay even when background auto-sync is paused so manual/hourly sync ALWAYS uploads new records!
      pushPathsToRelay(
        targetUid,
        pending.map((p) => ({ path: p.path, type: p.type === 'delete' ? 'delete' : 'upsert' })),
        { force: true }
      );
      try {
        const relayFlushRes = await flushRelayOutboxDetailed(targetUid, currentDevice.platform);
        lastRelayFlushCountRef.current = relayFlushRes.pushedCount || 0;
        if (relayFlushRes.peerSummary) {
          updatePeerSummary(relayFlushRes.peerSummary);
        }
      } catch {
        // Non-fatal: Firestore push below will still run if quota allows
      }
    }

    if (isFirestoreQuotaPaused() || pending.length === 0 || isPastDeadline()) {
      if (pending.length === 0) {
        lastPendingFailureRef.current = { count: 0, reason: '' };
        setPendingFailures([]);
      }
      return 0;
    }

    let pushedCount = 0;
    const MAX_OPS = 350;
    const deleteOps = pending.filter((op) => op.type === 'delete');
    const upsertOps = pending.filter((op) => op.type !== 'delete');

    // 1. Always push DELETE ops FIRST in isolation so no upsert schema error can ever block a delete!
    for (let i = 0; i < deleteOps.length; i += MAX_OPS) {
      if (isFirestoreQuotaPaused() || isPastDeadline()) return pushedCount;
      const chunk = deleteOps.slice(i, i + MAX_OPS);
      const batch = rawWriteBatch(db);
      const syncedPaths: string[] = [];
      for (const op of chunk) {
        const parts = op.path.split('/');
        if (parts.length < 2) continue;
        batch.delete(doc(db, parts[0], parts.slice(1).join('/')));
        syncedPaths.push(op.path);
      }
      if (syncedPaths.length === 0) continue;
      try {
        const confirmed = await commitOfflineSafe(batch.commit(), 4500);
        if (confirmed) {
          clearPendingCloudOps(targetUid, syncedPaths);
          pushedCount += syncedPaths.length;
          if (syncedPaths.some(isBusinessCollectionPath)) {
            markPendingDeleteStamp(targetUid);
          }
          continue;
        }
      } catch (err) {
        if (isQuotaExceededError(err)) {
          markFirestoreQuotaPaused();
          return pushedCount;
        }
      }
      // Per-op delete fallback if chunk failed (including docs never pushed to cloud or already deleted)
      const serverIdsCache = new Map<string, Set<string>>();
      for (const op of chunk) {
        if (isFirestoreQuotaPaused() || isPastDeadline()) return pushedCount;
        const parts = op.path.split('/');
        if (parts.length < 2) continue;
        const colName = parts[0];
        const docId = parts.slice(1).join('/');
        try {
          const ok = await commitOfflineSafe(rawDeleteDoc(doc(db, colName, docId)), 3500);
          if (ok) {
            clearPendingCloudOps(targetUid, [op.path]);
            pushedCount += 1;
            if (isBusinessCollectionPath(op.path)) {
              markPendingDeleteStamp(targetUid);
            }
          }
        } catch (err) {
          if (isQuotaExceededError(err)) {
            markFirestoreQuotaPaused();
            return pushedCount;
          }
          const errCode =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code || '')
              : '';
          const errMsg = err instanceof Error ? err.message : String(err ?? '');
          if (/permission-denied|not-found/i.test(`${errCode} ${errMsg}`)) {
            try {
              let existingIds = serverIdsCache.get(colName);
              if (!existingIds) {
                const srvSnap = await readWithTimeout(
                  getDocsFromServer(
                    query(collection(db, colName), where('ownerId', '==', targetUid))
                  ),
                  15_000,
                  `delete-check:${colName}`
                );
                existingIds = new Set(srvSnap.docs.map((d) => d.id));
                serverIdsCache.set(colName, existingIds);
              }
              if (!existingIds.has(docId)) {
                // Doc is already absent on Firestore (e.g. offline-created or deleted on another device)
                clearPendingCloudOps(targetUid, [op.path]);
                pushedCount += 1;
              }
            } catch {
              // Keep in pending queue for next retry if server check failed
            }
          }
        }
      }
    }

    // 2. Push UPSERT ops efficiently: prefetch server docs in 1 query per touched collection when >=2 ops,
    // batch creates via writeBatch, run updates with bounded concurrency, and never drop core records silently!
    let failedCoreCount = 0;
    let lastCoreFailureReason = '';
    const collectedFailures: PendingSyncFailureDetail[] = [];

    const describePendingDoc = (colName: string, docId: string, rawDoc: Record<string, unknown>): string => {
      const colLabel: Record<string, string> = {
        vouchers: 'سند',
        invoices: 'فاتورة',
        parties: 'حساب/طرف',
        accounts: 'حساب دليلي',
        products: 'صنف',
        imeis: 'سيريال IMEI',
        repairs: 'ورقة صيانة',
        installments: 'قسط',
        quotations: 'عرض سعر',
        settings: 'إعدادات',
      };
      const refNo = String(
        rawDoc.voucherNo ||
          rawDoc.invoiceNo ||
          rawDoc.ticketNo ||
          rawDoc.contractNo ||
          rawDoc.quotationNo ||
          rawDoc.name ||
          rawDoc.partyName ||
          rawDoc.customerName ||
          rawDoc.code ||
          docId
      ).trim();
      return `${colLabel[colName] || colName}: ${refNo.slice(0, 48)}`;
    };

    const translateFirestoreFailCode = (errCode: string, errMsg: string): string => {
      const blob = `${errCode} ${errMsg}`;
      if (/permission-denied/i.test(blob)) {
        return 'رفض صلاحيات من السحابة (permission-denied)';
      }
      if (/invalid-argument/i.test(blob)) {
        return 'تنسيق حقل غير مطابق لقواعد السحابة (invalid-argument)';
      }
      if (/unavailable|network|deadline-exceeded/i.test(blob)) {
        return 'تعذر الاتصال بالسحابة حالياً — سيُعاد رفعه';
      }
      return errCode || errMsg.slice(0, 90) || 'خطأ غير محدد';
    };

    const pushSingleUpsertOp = async (
      colName: string,
      docId: string,
      opPath: string,
      localDoc: Record<string, unknown>,
      prefetchedMap?: Map<string, Record<string, unknown>> | null
    ): Promise<number> => {
      if (isFirestoreQuotaPaused() || isPastDeadline()) return 0;
      const docRef = doc(db, colName, docId);
      const recordTimeoutFailure = (stage: string) => {
        const friendlyReason = `انتهت مهلة تأكيد الرفع للسحابة (${stage}) — لم يُؤكَّد حفظ السجل على الخادم وسيُعاد رفعه`;
        const docLabel = describePendingDoc(colName, docId, localDoc);
        console.warn(`[DeltaSync] Pending upsert timed out for ${opPath} (${stage})`);
        if (PROTECTED_CORE_COLLECTIONS.has(colName)) {
          failedCoreCount += 1;
          lastCoreFailureReason = `${docLabel} — ${friendlyReason}`;
          collectedFailures.push({
            path: opPath,
            colName,
            docId,
            label: docLabel,
            code: 'deadline-exceeded',
            reason: friendlyReason,
          });
        }
      };
      try {
        let serverExists = false;
        let serverData: Record<string, unknown> = {};

        if (prefetchedMap) {
          const hit = prefetchedMap.get(docId);
          if (hit) {
            serverExists = true;
            serverData = hit;
          }
        } else {
          const serverSnap = await readWithTimeout(
            getDocFromServer(docRef),
            8_000,
            `doc:${colName}`
          );
          if (serverSnap.exists()) {
            serverExists = true;
            serverData = (serverSnap.data() || {}) as Record<string, unknown>;
          }
        }

        if (!serverExists) {
          const createPayload = prepareDocForCloudPush(localDoc, 'create', colName, targetUid);
          const okCreate = await commitOfflineSafe(rawSetDoc(docRef, createPayload), 7000);
          if (okCreate) {
            clearPendingCloudOps(targetUid, [opPath]);
            return 1;
          }
          recordTimeoutFailure('create');
          return 0;
        }

        if (colName === 'auditLogs' || colName === 'shiftCloses') {
          clearPendingCloudOps(targetUid, [opPath]);
          return 1;
        }
        if (colName === 'settings') {
          const settingsPayload = prepareDocForCloudPush(localDoc, 'update', colName, targetUid);
          // PC-Primary Authority: Mobile never overwrites newer authoritative PC settings in Firestore,
          // EXCEPT autoSchedule (Debt Collection & AutoText) edits from Phone ALWAYS sync cleanly to PC!
          if (
            deviceRole === 'mobile_secondary' &&
            getSyncSafetyPreferences().pcPrimaryAuthority &&
            serverExists
          ) {
            const serverMs = extractTimestampMs(serverData.updatedAt);
            const localMs = extractTimestampMs(localDoc.updatedAt);
            const serverAutoMs = Number((serverData.autoSchedule as { updatedAtMs?: unknown } | undefined)?.updatedAtMs) || 0;
            const localAutoMs = Number((localDoc.autoSchedule as { updatedAtMs?: unknown } | undefined)?.updatedAtMs) || 0;
            if (serverMs > 0 && serverMs >= localMs) {
              if (localAutoMs > serverAutoMs && settingsPayload.autoSchedule) {
                const okAutoOnly = await commitOfflineSafe(
                  rawSetDoc(
                    docRef,
                    {
                      autoSchedule: settingsPayload.autoSchedule,
                      updatedAt: serverTimestamp(),
                    },
                    { merge: true }
                  ),
                  7000
                );
                if (okAutoOnly) {
                  clearPendingCloudOps(targetUid, [opPath]);
                  return 1;
                }
                recordTimeoutFailure('settings:autoSchedule');
                return 0;
              }
              clearPendingCloudOps(targetUid, [opPath]);
              return 0;
            }
          }
          const okSettings = await commitOfflineSafe(
            rawSetDoc(docRef, settingsPayload, { merge: true }),
            7000
          );
          if (okSettings) {
            clearPendingCloudOps(targetUid, [opPath]);
            return 1;
          }
          recordTimeoutFailure('settings');
          return 0;
        }

        const patch = buildCloudUpdatePatch(colName, localDoc, serverData);
        if (Object.keys(patch).length === 0) {
          clearPendingCloudOps(targetUid, [opPath]);
          return 1;
        }
        patch.updatedAt = serverTimestamp();
        const okUpdate = await commitOfflineSafe(rawUpdateDoc(docRef, patch), 7000);
        if (okUpdate) {
          clearPendingCloudOps(targetUid, [opPath]);
          return 1;
        }
        recordTimeoutFailure('update');
        return 0;
      } catch (opErr) {
        if (isQuotaExceededError(opErr)) {
          markFirestoreQuotaPaused();
          return 0;
        }
        const errCode =
          typeof opErr === 'object' && opErr !== null && 'code' in opErr
            ? String((opErr as { code?: unknown }).code || '')
            : '';
        const errMsg = opErr instanceof Error ? opErr.message : String(opErr ?? '');
        const friendlyReason = translateFirestoreFailCode(errCode, errMsg);
        const docLabel = describePendingDoc(colName, docId, localDoc);
        console.warn(`[DeltaSync] Pending upsert failed for ${opPath}:`, errCode, errMsg);

        if (PROTECTED_CORE_COLLECTIONS.has(colName)) {
          failedCoreCount += 1;
          lastCoreFailureReason = `${docLabel} — ${friendlyReason}`;
          collectedFailures.push({
            path: opPath,
            colName,
            docId,
            label: docLabel,
            code: errCode || 'error',
            reason: friendlyReason,
          });
        } else if (/permission-denied|invalid-argument/i.test(`${errCode} ${errMsg}`)) {
          clearPendingCloudOps(targetUid, [opPath]);
        }
        return 0;
      }
    };

    const groupedByCol = new Map<
      string,
      Array<{ opPath: string; colName: string; docId: string; localDoc: Record<string, unknown> }>
    >();
    for (const op of upsertOps) {
      const parts = op.path.split('/');
      if (parts.length < 2) {
        clearPendingCloudOps(targetUid, [op.path]);
        continue;
      }
      const colName = parts[0];
      const docId = parts.slice(1).join('/');
      let localDoc = getPrimaryDoc(op.path);
      if (!localDoc) {
        clearPendingCloudOps(targetUid, [op.path]);
        continue;
      }
      const docOwner = String(localDoc.ownerId || '');
      if (docOwner && docOwner !== targetUid && !LEGACY_LOCAL_WORKSPACE_UIDS.has(docOwner)) {
        clearPendingCloudOps(targetUid, [op.path]);
        continue;
      }
      if (!docOwner || LEGACY_LOCAL_WORKSPACE_UIDS.has(docOwner)) {
        localDoc = { ...localDoc, ownerId: targetUid };
        void localUpdateDoc(op.path, { ownerId: targetUid }).catch(() => {
          // Non-fatal
        });
      }
      const list = groupedByCol.get(colName) || [];
      list.push({ opPath: op.path, colName, docId, localDoc });
      groupedByCol.set(colName, list);
    }

    for (const [colName, colItems] of groupedByCol.entries()) {
      if (isFirestoreQuotaPaused() || isPastDeadline()) return pushedCount;
      let prefetchedMap: Map<string, Record<string, unknown>> | null = null;
      // Only fetch the entire collection when there are >= 25 pending docs in it;
      // otherwise targeted per-doc reads save thousands of Firestore read units!
      if (colName !== 'settings' && colItems.length >= 25) {
        try {
          const srvSnap = await readWithTimeout(
            getDocsFromServer(
              query(collection(db, colName), where('ownerId', '==', targetUid))
            ),
            15_000,
            `prefetch:${colName}`
          );
          prefetchedMap = new Map(
            srvSnap.docs.map((d) => [d.id, (d.data() || {}) as Record<string, unknown>])
          );
        } catch (prefErr) {
          if (isQuotaExceededError(prefErr)) {
            markFirestoreQuotaPaused();
            return pushedCount;
          }
          prefetchedMap = null;
        }
      }

      if (prefetchedMap && colName !== 'settings') {
        const toCreate = colItems.filter((item) => !prefetchedMap!.has(item.docId));
        const toUpdate = colItems.filter((item) => prefetchedMap!.has(item.docId));

        // Batch creates for high-speed Phone -> Cloud bulk uploads
        for (let i = 0; i < toCreate.length; i += 250) {
          if (isFirestoreQuotaPaused() || isPastDeadline()) return pushedCount;
          const chunk = toCreate.slice(i, i + 250);
          const batch = rawWriteBatch(db);
          for (const item of chunk) {
            const createPayload = prepareDocForCloudPush(
              item.localDoc,
              'create',
              colName,
              targetUid
            );
            batch.set(doc(db, colName, item.docId), createPayload);
          }
          let batchConfirmed = false;
          try {
            batchConfirmed = await commitOfflineSafe(batch.commit(), 8000);
          } catch (batchErr) {
            if (isQuotaExceededError(batchErr)) {
              markFirestoreQuotaPaused();
              return pushedCount;
            }
            batchConfirmed = false;
          }
          if (batchConfirmed) {
            clearPendingCloudOps(
              targetUid,
              chunk.map((c) => c.opPath)
            );
            pushedCount += chunk.length;
          } else {
            // Isolate any single invalid document so remaining docs upload cleanly
            for (const item of chunk) {
              if (isFirestoreQuotaPaused() || isPastDeadline()) return pushedCount;
              pushedCount += await pushSingleUpsertOp(
                item.colName,
                item.docId,
                item.opPath,
                item.localDoc,
                prefetchedMap
              );
            }
          }
        }

        // Parallelize updates in bounded chunks of 6
        for (let i = 0; i < toUpdate.length; i += 6) {
          if (isFirestoreQuotaPaused() || isPastDeadline()) return pushedCount;
          const slice = toUpdate.slice(i, i + 6);
          const counts = await Promise.all(
            slice.map((item) =>
              pushSingleUpsertOp(
                item.colName,
                item.docId,
                item.opPath,
                item.localDoc,
                prefetchedMap
              )
            )
          );
          pushedCount += counts.reduce((s, c) => s + c, 0);
        }
      } else {
        for (let i = 0; i < colItems.length; i += 4) {
          if (isFirestoreQuotaPaused()) return pushedCount;
          const slice = colItems.slice(i, i + 4);
          const counts = await Promise.all(
            slice.map((item) =>
              pushSingleUpsertOp(item.colName, item.docId, item.opPath, item.localDoc, null)
            )
          );
          pushedCount += counts.reduce((s, c) => s + c, 0);
        }
      }
    }

    if (failedCoreCount > 0) {
      lastPendingFailureRef.current = {
        count: failedCoreCount,
        reason: lastCoreFailureReason || 'خطأ غير محدد أثناء الرفع',
      };
      setPendingFailures(collectedFailures.slice(0, 25));
      recordSyncFailure(
        `بقي ${failedCoreCount} سجل محلي بانتظار الرفع للسحابة (${lastCoreFailureReason}). بياناتك محفوظة محلياً ولن تُحذف.`
      );
    } else {
      lastPendingFailureRef.current = { count: 0, reason: '' };
      setPendingFailures([]);
    }

    return pushedCount;
    })();
    flushInFlightRef.current = runner;
    try {
      return await runner;
    } finally {
      if (flushInFlightRef.current === runner) {
        flushInFlightRef.current = null;
      }
    }
  }, [recordSyncFailure, deviceRole, currentDevice.platform]);

  const applyRelayDeltaEvent = useCallback(
    async (targetUid: string, ev: SyncRelayDeltaEvent): Promise<number> => {
      if (!targetUid) return 0;
      const evPlat = String(ev.sourcePlatform || '').toLowerCase();
      const isFromMobilePlatform =
        evPlat === 'apk' ||
        evPlat === 'ios' ||
        evPlat === 'mobile' ||
        evPlat === 'android' ||
        evPlat === 'mobile_web' ||
        evPlat === 'pwa_mobile';
      const isMobileVoucherData = String(ev.data?.sourceDevice || '').toLowerCase() === 'mobile';
      const isFromMobile = isFromMobilePlatform || isMobileVoucherData;
      const isMobileVoucherUpsert =
        ev.collection === 'vouchers' &&
        ev.op === 'upsert' &&
        !ev.isDeleted &&
        ev.data?.isDeleted !== true &&
        Boolean(ev.data) &&
        isFromMobile;
      const isPcPeerEvent = !isFromMobile;

      // STRICT AUTHORITY:
      // - Computer (pc_primary: Web & Windows EXE) accepts incoming Mobile voucher upserts
      //   AND upserts/deletes pushed by OTHER pc_primary peers (Web <-> EXE).
      // - Non-voucher writes and deletes from Mobile remain strictly blocked.
      if (deviceRole === 'pc_primary' && !isMobileVoucherUpsert && !isPcPeerEvent) return 0;

      let changedCount = 0;

      if (ev.collection === 'autotext') {
        if (ev.op === 'upsert' && ev.data) {
          if (applyRemoteAutoTextSyncBundle(ev.data)) {
            changedCount = 1;
          }
        }
        if (ev.seq > getStoredRelaySeq(targetUid)) {
          setStoredRelaySeq(targetUid, ev.seq);
        }
        return changedCount;
      }

      const validCol =
        ev.collection === 'settings' ||
        (DELTA_SYNC_COLLECTIONS as readonly string[]).includes(ev.collection);
      if (!validCol) return 0;

      const prefs = getSyncSafetyPreferences();

      if (ev.op === 'delete' || ev.isDeleted || ev.data?.isDeleted === true) {
        if (ev.collection === 'settings') return 0;
        const deletedAtIso =
          ev.deletedAt ||
          (typeof ev.data?.deletedAt === 'string' && ev.data.deletedAt) ||
          new Date(ev.updatedAtMs || Date.now()).toISOString();
        const mergeDelRes = await mergeRemoteCollectionIntoPrimaryDb(
          targetUid,
          ev.collection as EmbeddedCollectionName,
          [
            {
              id: ev.docId,
              data: {
                id: ev.docId,
                isDeleted: true,
                deletedAt: deletedAtIso,
                updatedAt: deletedAtIso,
              },
            },
          ],
          0,
          false,
          {
            antiWipeGuard: prefs.antiWipeGuard,
            timestampConflictGuard: prefs.timestampConflictGuard,
            deviceRole,
            pcPrimaryAuthority: deviceRole === 'pc_primary' ? false : prefs.pcPrimaryAuthority,
            skipWatermarkUpdate: true,
          }
        );
        changedCount = mergeDelRes.removed;
      } else if (ev.data) {
        let shouldIgnoreLocalDelete =
          ev.collection !== 'parties' || (deviceRole === 'pc_primary' && isPcPeerEvent);
        if (ev.collection === 'parties' && !ev.data.isDeleted) {
          const snapChk = readEmbeddedWorkspaceData(targetUid);
          const isExplicitlyTrashed = (snapChk.trashItems || []).some(
            (t) => String(t.entityType || '') === 'party' && String(t.originalId || '').trim() === ev.docId
          );
          if (!isExplicitlyTrashed) {
            clearDeletedTombstone(targetUid, 'parties', ev.docId);
            shouldIgnoreLocalDelete = false;
          }
        }
        const mergeRes = await mergeRemoteCollectionIntoPrimaryDb(
          targetUid,
          ev.collection as EmbeddedCollectionName,
          [{ id: ev.docId, data: ev.data }],
          0,
          false,
          {
            antiWipeGuard: prefs.antiWipeGuard,
            timestampConflictGuard: prefs.timestampConflictGuard,
            deviceRole,
            pcPrimaryAuthority: deviceRole === 'pc_primary' ? false : prefs.pcPrimaryAuthority,
            skipWatermarkUpdate: true,
            enqueueMergedForCloud: false,
            ignoreLocallyDeleted: shouldIgnoreLocalDelete,
          }
        );
        changedCount = mergeRes.upserted;
        if (ev.collection === 'settings') {
          const autoJson = (ev.data.autoSchedule as { autoTextStateJson?: unknown } | undefined)
            ?.autoTextStateJson;
          if (typeof autoJson === 'string' && autoJson.trim()) {
            applyRemoteAutoTextSyncBundle(autoJson);
          }
        }
        // On PC (Master), immediately re-weight balanceChecksum after merging an incoming Mobile voucher
        if (deviceRole === 'pc_primary' && isMobileVoucherUpsert) {
          const snapAfter = readEmbeddedWorkspaceData(targetUid);
          const nextSettings = normalizeWorkspaceSettings(snapAfter.settings || null, targetUid);
          const nextChk = computeBalanceChecksum(
            snapAfter.accounts,
            snapAfter.parties,
            snapAfter.invoices,
            snapAfter.vouchers,
            nextSettings
          );
          setActiveBalanceChecksum(nextChk);
          setLocalBalanceChecksum(nextChk);
          // Broadcast updated authoritative balanceChecksum back to Relay so Phone sees 0.00 ✓
          enqueueRelayPush(
            targetUid,
            [
              {
                collection: 'vouchers',
                docId: ev.docId,
                op: 'upsert',
                data: { ...ev.data, id: ev.docId },
                updatedAtMs: Math.max(ev.updatedAtMs || 0, Date.now()),
              },
            ],
            currentDevice.platform
          );
        }
      }
      if (ev.seq > getStoredRelaySeq(targetUid)) {
        setStoredRelaySeq(targetUid, ev.seq);
        scheduleRelayAck(targetUid, ev.seq);
      }
      setLastSyncSummary(
        deviceRole === 'pc_primary' && isMobileVoucherUpsert
          ? 'تم استلام وموازنة سند وارد من الهاتف ✓'
          : `مزامنة فورية مباشر (${ev.collection}) ✓`
      );
      recordSyncSuccess(0);
      return changedCount;
    },
    [deviceRole, currentDevice.platform, recordSyncSuccess, normalizeWorkspaceSettings]
  );

  const collectPcAuthoritativeDeleteOps = useCallback(
    (targetUid: string, snap: ReturnType<typeof readEmbeddedWorkspaceData>): SyncRelayOp[] => {
      if (!targetUid || deviceRole !== 'pc_primary') return [];
      const colLists: Record<string, Set<string>> = {
        accounts: new Set((snap.accounts || []).map((r) => r.id)),
        parties: new Set((snap.parties || []).map((r) => r.id)),
        products: new Set((snap.products || []).map((r) => r.id)),
        imeis: new Set((snap.imeis || []).map((r) => r.id)),
        invoices: new Set((snap.invoices || []).map((r) => r.id)),
        repairs: new Set((snap.repairs || []).map((r) => r.id)),
        installments: new Set((snap.installments || []).map((r) => r.id)),
        vouchers: new Set((snap.vouchers || []).map((r) => r.id)),
        quotations: new Set((snap.quotations || []).map((r) => r.id)),
      };
      const entityToCol: Record<string, string> = {
        invoice: 'invoices',
        voucher: 'vouchers',
        party: 'parties',
        product: 'products',
        repair: 'repairs',
        installment: 'installments',
        account: 'accounts',
        quotation: 'quotations',
      };
      const confirmedTrashPartyIds = new Set(
        (snap.trashItems || [])
          .filter((t) => String(t.entityType || '') === 'party')
          .map((t) => String(t.originalId || '').trim())
          .filter(Boolean)
      );
      const dedup = new Map<string, SyncRelayOp>();
      for (const entry of getDeletedTombstonesList(targetUid)) {
        const liveSet = colLists[entry.col];
        if (!liveSet || liveSet.has(entry.id)) continue;
        // Never propagate unconfirmed party tombstones back as deletes (prevents accidental/dedup deletion loops)
        if (entry.col === 'parties' && !confirmedTrashPartyIds.has(entry.id)) continue;
        dedup.set(`${entry.col}/${entry.id}`, {
          collection: entry.col,
          docId: entry.id,
          op: 'delete',
          updatedAtMs: entry.deletedAtMs || Date.now(),
        });
      }
      for (const t of snap.trashItems || []) {
        const col = entityToCol[String(t.entityType || '')];
        const origId = String(t.originalId || '').trim();
        if (!col || !origId) continue;
        const liveSet = colLists[col];
        if (!liveSet || liveSet.has(origId)) continue;
        const parsedDelMs = Date.parse(String(t.deletedAt || ''));
        const deletedMs = Number.isFinite(parsedDelMs) && parsedDelMs > 0 ? parsedDelMs : Date.now();
        const key = `${col}/${origId}`;
        if (!dedup.has(key)) {
          dedup.set(key, {
            collection: col,
            docId: origId,
            op: 'delete',
            updatedAtMs: deletedMs,
          });
        }
      }
      return Array.from(dedup.values());
    },
    [deviceRole]
  );

  const seedRelayWithLocalSnapshotIfEmpty = useCallback(
    async (
      targetUid: string,
      options?: {
        remoteCounts?: Record<string, number>;
        forceAll?: boolean;
        bypassSeedMarker?: boolean;
        authoritativeReplace?: boolean;
      }
    ): Promise<{ ok: boolean; pushedCount: number; peerSummary?: RelayPeerSummary; error?: string }> => {
      if (!targetUid) return { ok: true, pushedCount: 0 };
      const snap = readEmbeddedWorkspaceData(targetUid);
      const hasLocalBusinessDocs =
        snap.accounts.length > 0 ||
        snap.parties.length > 0 ||
        snap.products.length > 0 ||
        snap.invoices.length > 0 ||
        snap.vouchers.length > 0 ||
        snap.repairs.length > 0 ||
        snap.installments.length > 0;
      const seedMarker = `${targetUid}:${hasLocalBusinessDocs ? 'biz' : 'empty'}`;
      if (
        options?.forceAll &&
        !options?.bypassSeedMarker &&
        relaySeededUidRef.current === seedMarker &&
        !options?.remoteCounts
      ) {
        return { ok: true, pushedCount: 0 };
      }

      const remoteCounts = options?.remoteCounts;
      const forceAll = Boolean(options?.forceAll || !remoteCounts);
      const ops: SyncRelayOp[] = [];
      const seededSigs: Array<{ key: string; sig: string }> = [];

      const computeListMaxMs = (list: unknown[]): number => {
        let maxMs = 0;
        for (const row of list) {
          if (row && typeof row === 'object') {
            const rec = row as Record<string, unknown>;
            const ms = extractTimestampMs(rec.updatedAt) || extractTimestampMs(rec.createdAt);
            if (ms > maxMs) maxMs = ms;
          }
        }
        return maxMs;
      };

      const maybePushList = (col: string, list: unknown[], alwaysCheckRemote = true) => {
        if (!Array.isArray(list) || list.length === 0) return;
        const remoteCount = remoteCounts ? Number(remoteCounts[col] ?? 0) : 0;
        const maxUpdatedAtMs = computeListMaxMs(list);
        const sigKey = `${targetUid}:${col}`;
        const sig = `${list.length}:${maxUpdatedAtMs}:${remoteCount}`;
        const prevSig = relayCollectionSeedSigRef.current.get(sigKey);
        const prevMaxMs = prevSig ? Number(prevSig.split(':')[1] || 0) : 0;
        const hasNewerLocalEdit = Boolean(
          prevSig && maxUpdatedAtMs > 0 && maxUpdatedAtMs !== prevMaxMs
        );
        const shouldPush =
          forceAll ||
          (alwaysCheckRemote && remoteCount !== list.length) ||
          hasNewerLocalEdit;
        if (!shouldPush) return;

        if (!forceAll && prevSig === sig) {
          return;
        }
        let addedForCol = 0;
        for (const row of list) {
          if (row && typeof row === 'object' && 'id' in row) {
            const rec = row as Record<string, unknown>;
            const id = String(rec.id || '').trim();
            if (id) {
              ops.push({
                collection: col,
                docId: id,
                op: 'upsert',
                data: rec,
                updatedAtMs: extractTimestampMs(rec.updatedAt) || Date.now(),
              });
              addedForCol += 1;
            }
          }
        }
        if (addedForCol > 0) {
          seededSigs.push({ key: sigKey, sig });
        }
      };

      // Seed core business records first so mobile immediately sees accounts, parties, products, invoices, vouchers
      maybePushList('accounts', snap.accounts);
      maybePushList('parties', snap.parties);
      maybePushList('products', snap.products);
      maybePushList('imeis', snap.imeis);
      maybePushList('invoices', snap.invoices);
      maybePushList('repairs', snap.repairs);
      maybePushList('installments', snap.installments);
      maybePushList('vouchers', snap.vouchers);
      maybePushList('quotations', snap.quotations);
      maybePushList('shiftCloses', snap.shiftCloses || [], false);
      maybePushList('trashItems', snap.trashItems || [], false);
      maybePushList('auditLogs', (snap.auditLogs || []).slice(0, 120), false);

      // Also broadcast PC authoritative delete tombstones & trashed-record deletions so Relay/Phone never retain deleted duplicates
      if (deviceRole === 'pc_primary') {
        const pcDeleteOps = collectPcAuthoritativeDeleteOps(targetUid, snap);
        if (pcDeleteOps.length > 0) {
          const delSigKey = `${targetUid}:__deletes`;
          const delSig = String(pcDeleteOps.length);
          if (forceAll || relayCollectionSeedSigRef.current.get(delSigKey) !== delSig) {
            for (const delOp of pcDeleteOps) {
              ops.push(delOp);
            }
            seededSigs.push({ key: delSigKey, sig: delSig });
          }
        }
      }

      const remoteSettingsCount = remoteCounts ? Number(remoteCounts.settings ?? 0) : 0;
      if (snap.settings && (forceAll || remoteSettingsCount === 0)) {
        const sigKey = `${targetUid}:settings`;
        const sig = `1:${remoteSettingsCount}`;
        if (forceAll || relayCollectionSeedSigRef.current.get(sigKey) !== sig) {
          ops.push({
            collection: 'settings',
            docId: targetUid,
            op: 'upsert',
            data: snap.settings as unknown as Record<string, unknown>,
            updatedAtMs: extractTimestampMs(snap.settings.updatedAt) || Date.now(),
          });
          seededSigs.push({ key: sigKey, sig });
        }
      }

      if (forceAll) {
        const autoBundle = readLocalAutoTextSyncBundle();
        if (autoBundle.tasks.length > 0 || autoBundle.customTemplates.length > 0 || autoBundle.updatedAtMs > 0) {
          ops.push({
            collection: 'autotext',
            docId: 'state',
            op: 'upsert',
            data: autoBundle as unknown as Record<string, unknown>,
            updatedAtMs: autoBundle.updatedAtMs || Date.now(),
          });
        }
      }

      if (ops.length === 0) return { ok: true, pushedCount: 0 };

      if (deviceRole === 'pc_primary') {
        const chk = computeBalanceChecksum(
          snap.accounts,
          snap.parties,
          snap.invoices,
          snap.vouchers,
          normalizeWorkspaceSettings(snap.settings || null, targetUid)
        );
        setActiveBalanceChecksum(chk);
        setLocalBalanceChecksum(chk);
      }

      const seedRes =
        options?.authoritativeReplace && deviceRole === 'pc_primary'
          ? await pushRelayAuthoritativeSnapshot(targetUid, ops, currentDevice.platform)
          : await pushRelaySnapshotChunked(targetUid, ops, currentDevice.platform);
      if (seedRes.ok) {
        if (forceAll) {
          relaySeededUidRef.current = seedMarker;
        }
        for (const s of seededSigs) {
          relayCollectionSeedSigRef.current.set(s.key, s.sig);
        }
      }
      return {
        ok: seedRes.ok,
        pushedCount: seedRes.pushedCount,
        peerSummary: seedRes.peerSummary,
        ...(seedRes.error ? { error: seedRes.error } : {}),
      };
    },
    [currentDevice.platform, deviceRole, collectPcAuthoritativeDeleteOps]
  );

  const runRelayPullSync = useCallback(
    async (
      targetUid: string,
      options?: {
        notifyOnUpdate?: boolean;
        skipCollections?: ReadonlySet<string>;
        forceSnapshot?: boolean;
        allowDisasterRestore?: boolean;
      }
    ): Promise<{
      ok: boolean;
      appliedCount: number;
      pushedCount: number;
      skippedCount: number;
      conflictSkippedCount: number;
      peerSummary: RelayPeerSummary | null;
      error?: string;
    }> => {
      if (!targetUid || !isCloudAuthenticated) {
        return {
          ok: false,
          appliedCount: 0,
          pushedCount: 0,
          skippedCount: 0,
          conflictSkippedCount: 0,
          peerSummary: peerSummaryRef.current,
          error: 'الجلسة السحابية غير مرتبطة',
        };
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return {
          ok: false,
          appliedCount: 0,
          pushedCount: 0,
          skippedCount: 0,
          conflictSkippedCount: 0,
          peerSummary: peerSummaryRef.current,
          error: 'الجهاز غير متصل بالإنترنت',
        };
      }

      // Always mirror any offline/queued IndexedDB mutations into Relay outbox before flushing to Relay
      const queuedCloudOps = getPendingCloudOps(targetUid);
      if (queuedCloudOps.length > 0) {
        pushPathsToRelay(
          targetUid,
          queuedCloudOps.map((p) => ({
            path: p.path,
            type: p.type === 'delete' ? 'delete' : 'upsert',
          })),
          { force: true }
        );
      }

      // Ensure active PC balance checksum is refreshed BEFORE any incremental Relay outbox flush
      if (deviceRole === 'pc_primary') {
        const preSnap = readEmbeddedWorkspaceData(targetUid);
        const preChk = computeBalanceChecksum(
          preSnap.accounts,
          preSnap.parties,
          preSnap.invoices,
          preSnap.vouchers,
          normalizeWorkspaceSettings(preSnap.settings || null, targetUid)
        );
        setActiveBalanceChecksum(preChk);
        setLocalBalanceChecksum(preChk);
      }

      // Strict view & review mode on phone: clear any stale mobile outboxes and NEVER upload from phone.
      if (deviceRole === 'mobile_secondary' || isPhoneReadOnlyMode()) {
        clearStoredRelayOutbox(targetUid);
      }

      const pushRes = await flushRelayOutboxDetailed(targetUid, currentDevice.platform);
      if (pushRes.peerSummary) {
        updatePeerSummary(pushRes.peerSummary);
      }
      if (pushRes.conflictSkippedCount > 0) {
        setLastGuardNotice(
          `تم تخطي ${pushRes.conflictSkippedCount} تعديل محلي أثناء المزامنة الفورية لوجود تعديل أحدث على الجهاز الآخر.`
        );
        setLastGuardAt(formatSyncTimestamp(new Date()));
      }

      const sinceSeq = getStoredRelaySeq(targetUid);
      const pullRes = await pullRelaySince(
        targetUid,
        options?.forceSnapshot ? 0 : sinceSeq,
        sinceSeq,
        Boolean(options?.forceSnapshot),
        Boolean(options?.allowDisasterRestore)
      );
      if (!pullRes || !pullRes.ok) {
        setRelayConnected(false);
        return {
          ok: false,
          appliedCount: 0,
          pushedCount: pushRes.pushedCount,
          skippedCount: pushRes.skippedCount,
          conflictSkippedCount: pushRes.conflictSkippedCount,
          peerSummary: pushRes.peerSummary || peerSummaryRef.current,
          error: pushRes.error || 'تعذر الوصول لخادم المزامنة المباشرة',
        };
      }

      if (pullRes.peerSummary) {
        updatePeerSummary(pullRes.peerSummary);
      }

      let pcPreAppliedCount = 0;

      // On PC (Web & Windows EXE), merge incoming Relay deltas (mobile vouchers + other pc_primary peers)
      // FIRST so checksum checks never overwrite newer Web-created customers/invoices/vouchers!
      if (deviceRole === 'pc_primary' && pullRes.mode === 'delta' && Array.isArray(pullRes.events) && pullRes.events.length > 0) {
        beginEmbeddedDbBatch();
        try {
          for (const ev of pullRes.events) {
            if (options?.skipCollections?.has(ev.collection)) {
              if (ev.seq > getStoredRelaySeq(targetUid)) {
                setStoredRelaySeq(targetUid, ev.seq);
              }
              continue;
            }
            pcPreAppliedCount += await applyRelayDeltaEvent(targetUid, ev);
          }
        } finally {
          endEmbeddedDbBatch(true);
        }
      }

      const serverResetBehindClient = pullRes.latestSeq < sinceSeq;
      if (serverResetBehindClient) {
        setStoredRelaySeq(targetUid, 0);
        relaySeededUidRef.current = null;
        relayCollectionSeedSigRef.current.clear();
        relayForcedSnapSeqRef.current = -1;
        lastPcSnapPullSigRef.current = '';
      }

      const remoteCounts = pullRes.peerSummary?.collectionCounts;
      const relayTrackedCols = [
        'accounts',
        'parties',
        'products',
        'imeis',
        'invoices',
        'repairs',
        'installments',
        'vouchers',
        'quotations',
      ] as const;

      // If another pc_primary peer (e.g. Web) pushed additional customers/transactions while EXE was closed
      // or lagged past delta ring buffer, non-destructively pull & merge Relay's snapshot FIRST before checking
      // whether EXE needs to seed/replace Relay downward!
      const preCheckSnap = readEmbeddedWorkspaceData(targetUid);
      const preRemoteCountsSig = remoteCounts
        ? relayTrackedCols.map((c) => `${c}:${Number(remoteCounts[c]) || 0}`).join('|')
        : '';
      const preRemoteChk = pullRes.peerSummary?.balanceChecksum || '';
      const pcPreSnapSig = `${preRemoteChk}:${pullRes.latestSeq}:${preRemoteCountsSig}`;
      const preLocalChk =
        deviceRole === 'pc_primary'
          ? computeBalanceChecksum(
              preCheckSnap.accounts,
              preCheckSnap.parties,
              preCheckSnap.invoices,
              preCheckSnap.vouchers,
              normalizeWorkspaceSettings(preCheckSnap.settings || null, targetUid)
            )
          : '';
      const pcHasRemoteCountExcess =
        deviceRole === 'pc_primary' &&
        Boolean(pullRes.peerSummary?.hasBusinessData) &&
        Boolean(remoteCounts) &&
        relayTrackedCols.some((col) => {
          const localArr = (preCheckSnap as unknown as Record<string, unknown[]>)[col];
          const localLen = Array.isArray(localArr) ? localArr.length : 0;
          return (Number(remoteCounts?.[col]) || 0) > localLen;
        });
      const pcHasUnpulledPeerDiff =
        deviceRole === 'pc_primary' &&
        Boolean(pullRes.peerSummary?.hasBusinessData) &&
        ((pullRes.latestSeq > sinceSeq && pullRes.mode === 'noop') ||
          Boolean(preRemoteChk && preLocalChk && preRemoteChk !== preLocalChk && pullRes.latestSeq > sinceSeq) ||
          pcHasRemoteCountExcess) &&
        lastPcSnapPullSigRef.current !== pcPreSnapSig;

      const pcCoreMissingPre =
        deviceRole === 'pc_primary' &&
        (preCheckSnap.parties?.length || 0) === 0 &&
        (preCheckSnap.invoices?.length || 0) === 0 &&
        (preCheckSnap.vouchers?.length || 0) === 0 &&
        (preCheckSnap.products?.length || 0) === 0 &&
        Boolean(pullRes.peerSummary?.hasBusinessData);

      let effectivePullRes = pullRes;
      let pcSnapshotPulledOk = false;
      const pcSnapshotMergeSkipped = new Set<string>();
      if (
        deviceRole === 'pc_primary' &&
        (pcCoreMissingPre || options?.allowDisasterRestore || pcHasUnpulledPeerDiff || effectivePullRes.mode === 'snapshot') &&
        pullRes.peerSummary?.hasBusinessData
      ) {
        if (effectivePullRes.mode !== 'snapshot') {
          const pcSnapRes = await pullRelaySince(
            targetUid,
            0,
            sinceSeq,
            true,
            Boolean(options?.allowDisasterRestore || pcCoreMissingPre)
          );
          if (pcSnapRes && pcSnapRes.ok && pcSnapRes.mode === 'snapshot') {
            effectivePullRes = pcSnapRes;
            if (pcSnapRes.peerSummary) {
              updatePeerSummary(pcSnapRes.peerSummary);
            }
          }
        }
        if (effectivePullRes.mode === 'snapshot' && effectivePullRes.collections) {
          pcSnapshotPulledOk = true;
          lastPcSnapPullSigRef.current = pcPreSnapSig;
          const prefs = getSyncSafetyPreferences();
          const pcProtectedPaths = new Set<string>();
          const pcConfirmedTrashPaths = new Set<string>();
          const entityToColMap: Record<string, string> = {
            invoice: 'invoices',
            voucher: 'vouchers',
            party: 'parties',
            product: 'products',
            repair: 'repairs',
            installment: 'installments',
            account: 'accounts',
            quotation: 'quotations',
          };
          for (const t of preCheckSnap.trashItems || []) {
            const c = entityToColMap[String(t.entityType || '')];
            const oid = String(t.originalId || '').trim();
            if (c && oid) pcConfirmedTrashPaths.add(`${c}/${oid}`);
          }
          for (const dOp of collectPcAuthoritativeDeleteOps(targetUid, preCheckSnap)) {
            pcProtectedPaths.add(`${dOp.collection}/${dOp.docId}`);
          }
          beginEmbeddedDbBatch();
          try {
            for (const [col, items] of Object.entries(effectivePullRes.collections)) {
              if (options?.skipCollections?.has(col)) continue;
              if (col === 'autotext') {
                for (const item of items) {
                  if (item.op === 'upsert' && item.data) {
                    if (applyRemoteAutoTextSyncBundle(item.data)) {
                      pcPreAppliedCount += 1;
                    }
                  }
                }
                continue;
              }
              const validCol =
                col === 'settings' || (DELTA_SYNC_COLLECTIONS as readonly string[]).includes(col);
              if (!validCol) continue;

              const deletes = items.filter(
                (i) => i.op === 'delete' || i.isDeleted === true || i.data?.isDeleted === true
              );
              if (deletes.length > 0 && col !== 'settings') {
                const delDocs = deletes.map((d) => ({
                  id: d.id,
                  data: {
                    id: d.id,
                    isDeleted: true,
                    deletedAt: d.deletedAt || new Date(d.updatedAtMs || Date.now()).toISOString(),
                    updatedAt: d.deletedAt || new Date(d.updatedAtMs || Date.now()).toISOString(),
                  },
                }));
                const delRes = await mergeRemoteCollectionIntoPrimaryDb(
                  targetUid,
                  col as EmbeddedCollectionName,
                  delDocs,
                  0,
                  false,
                  {
                    antiWipeGuard: prefs.antiWipeGuard,
                    timestampConflictGuard: prefs.timestampConflictGuard,
                    deviceRole,
                    pcPrimaryAuthority: false,
                    skipWatermarkUpdate: true,
                  }
                );
                pcPreAppliedCount += delRes.removed;
              }

              const upserts = items
                .filter((i) => {
                  if (i.op !== 'upsert' || i.isDeleted || !i.data || i.data.isDeleted === true) {
                    return false;
                  }
                  const p = `${col}/${i.id}`;
                  if (pcProtectedPaths.has(p)) {
                    pcSnapshotMergeSkipped.add(p);
                    return false;
                  }
                  return true;
                })
                .map((i) => {
                  // Recover live parties from Web/Relay that were only blocked by an unconfirmed stale local tombstone
                  if (col === 'parties' && !pcConfirmedTrashPaths.has(`parties/${i.id}`)) {
                    clearDeletedTombstone(targetUid, 'parties', i.id);
                  }
                  return { id: i.id, data: i.data };
                });

              if (upserts.length > 0) {
                const mergeRes = await mergeRemoteCollectionIntoPrimaryDb(
                  targetUid,
                  col as EmbeddedCollectionName,
                  upserts,
                  0,
                  false,
                  {
                    antiWipeGuard: prefs.antiWipeGuard,
                    timestampConflictGuard: prefs.timestampConflictGuard,
                    deviceRole,
                    pcPrimaryAuthority: false,
                    skipWatermarkUpdate: true,
                    enqueueMergedForCloud: false,
                    ignoreLocallyDeleted: col !== 'parties',
                  }
                );
                pcPreAppliedCount += mergeRes.upserted;
                for (const p of mergeRes.ignoredDeletedPaths) {
                  if (pcConfirmedTrashPaths.has(p)) {
                    pcSnapshotMergeSkipped.add(p);
                  }
                }
                if (col === 'settings') {
                  for (const u of upserts) {
                    const autoJson = (
                      u.data.autoSchedule as { autoTextStateJson?: unknown } | undefined
                    )?.autoTextStateJson;
                    if (typeof autoJson === 'string' && autoJson.trim()) {
                      applyRemoteAutoTextSyncBundle(autoJson);
                    }
                  }
                }
              }
            }
          } finally {
            endEmbeddedDbBatch(true);
          }
          const confirmedDeletePushPaths = Array.from(pcSnapshotMergeSkipped).filter((p) =>
            pcConfirmedTrashPaths.has(p)
          );
          if (confirmedDeletePushPaths.length > 0) {
            pushPathsToRelay(
              targetUid,
              confirmedDeletePushPaths.map((p) => ({ path: p, type: 'delete' as const }))
            );
          }
        }
      }

      const localSnapNow = readEmbeddedWorkspaceData(targetUid);

      const pcDeleteOpsPendingSeed =
        deviceRole === 'pc_primary'
          ? collectPcAuthoritativeDeleteOps(targetUid, localSnapNow)
          : [];
      const pcHasUnsentDeleteSeed =
        pcDeleteOpsPendingSeed.length > 0 &&
        relayCollectionSeedSigRef.current.get(`${targetUid}:__deletes`) !==
          String(pcDeleteOpsPendingSeed.length);

      const persistedPcDigestKey = `amh_pc_relay_digest_${targetUid}`;
      const persistedPcDigest = (() => {
        if (deviceRole !== 'pc_primary' || typeof window === 'undefined') return {} as Record<string, string>;
        try {
          const raw = window.localStorage.getItem(persistedPcDigestKey);
          return raw ? (JSON.parse(raw) as Record<string, string>) : {};
        } catch {
          return {} as Record<string, string>;
        }
      })();

      const pcHasUpdatedEditToSeed = (col: string, list: unknown[]): boolean => {
        if (!Array.isArray(list) || list.length === 0) return false;
        let maxMs = 0;
        for (const row of list) {
          if (row && typeof row === 'object') {
            const rec = row as Record<string, unknown>;
            const ms = extractTimestampMs(rec.updatedAt) || extractTimestampMs(rec.createdAt);
            if (ms > maxMs) maxMs = ms;
          }
        }
        const prevSig =
          relayCollectionSeedSigRef.current.get(`${targetUid}:${col}`) || persistedPcDigest[col] || '';
        if (!prevSig) return false;
        const prevMaxMs = Number(prevSig.split(':')[1] || 0);
        return maxMs > 0 && maxMs !== prevMaxMs;
      };

      const localSettingsForChk = normalizeWorkspaceSettings(localSnapNow.settings || null, targetUid);
      const localBalanceChkNow = computeBalanceChecksum(
        localSnapNow.accounts,
        localSnapNow.parties,
        localSnapNow.invoices,
        localSnapNow.vouchers,
        localSettingsForChk
      );
      if (deviceRole === 'pc_primary') {
        setActiveBalanceChecksum(localBalanceChkNow);
        setLocalBalanceChecksum(localBalanceChkNow);
      }

      const effectiveCounts = effectivePullRes.peerSummary?.collectionCounts || remoteCounts;

      const pcHasCountMismatch =
        deviceRole === 'pc_primary' &&
        effectiveCounts !== undefined &&
        (relayTrackedCols.some((col) => {
          const localArr = (localSnapNow as unknown as Record<string, unknown[]>)[col];
          return Array.isArray(localArr) && localArr.length !== (Number(effectiveCounts[col]) || 0);
        }) ||
          (Boolean(localSnapNow.settings) && (Number(effectiveCounts.settings) || 0) === 0));

      const pcHasLaggingRelayCol =
        deviceRole === 'pc_primary' &&
        effectiveCounts !== undefined &&
        (pcHasCountMismatch ||
          relayTrackedCols.some((col) => {
            const localArr = (localSnapNow as unknown as Record<string, unknown[]>)[col];
            return Array.isArray(localArr) && pcHasUpdatedEditToSeed(col, localArr);
          }) ||
          pcHasUnsentDeleteSeed);

      const remotePeerChk = effectivePullRes.peerSummary?.balanceChecksum || pullRes.peerSummary?.balanceChecksum || '';
      const pcHasBusinessLocally =
        localSnapNow.accounts.length > 0 ||
        localSnapNow.parties.length > 0 ||
        localSnapNow.invoices.length > 0 ||
        localSnapNow.vouchers.length > 0;
      const pcChecksumSig = `${localBalanceChkNow}:${remotePeerChk}:${effectivePullRes.latestSeq}`;
      const pcNeedsChecksumReplace =
        deviceRole === 'pc_primary' &&
        pcHasBusinessLocally &&
        Boolean(effectivePullRes.peerSummary?.hasBusinessData) &&
        remotePeerChk !== localBalanceChkNow &&
        lastPcAuthoritativeReplaceSigRef.current !== pcChecksumSig &&
        (!pcHasRemoteCountExcess || pcSnapshotPulledOk);

      const shouldAuthoritativeReplace =
        pcNeedsChecksumReplace ||
        (pcHasCountMismatch &&
          pcHasBusinessLocally &&
          (!pcHasRemoteCountExcess || pcSnapshotPulledOk));

      const relayMissingBusinessData =
        effectivePullRes.peerSummary?.hasBusinessData === false ||
        (effectivePullRes.peerSummary?.businessDocsCount !== undefined &&
          effectivePullRes.peerSummary.businessDocsCount === 0);
      const shouldSeedBusinessData =
        effectivePullRes.latestSeq === 0 ||
        (deviceRole === 'pc_primary' &&
          (relayMissingBusinessData || pcHasLaggingRelayCol || pcNeedsChecksumReplace));

      let seededRelayPushed = 0;
      if (shouldSeedBusinessData) {
        const wasServerReset = effectivePullRes.latestSeq === 0 && (effectivePullRes.rev ?? effectivePullRes.serverRev ?? 0) === 0;
        const seedOut = await seedRelayWithLocalSnapshotIfEmpty(targetUid, {
          remoteCounts: effectiveCounts,
          forceAll: wasServerReset || shouldAuthoritativeReplace,
          bypassSeedMarker: (wasServerReset || shouldAuthoritativeReplace) && deviceRole === 'pc_primary',
          authoritativeReplace: shouldAuthoritativeReplace,
        });
        seededRelayPushed = seedOut.pushedCount;
        if (seedOut.peerSummary) {
          updatePeerSummary(seedOut.peerSummary);
        }
        if (!seedOut.ok) {
          if (pcNeedsChecksumReplace) {
            lastPcAuthoritativeReplaceSigRef.current = '';
          }
          setRelayConnected(false);
          return {
            ok: false,
            appliedCount: pcPreAppliedCount,
            pushedCount: pushRes.pushedCount + seededRelayPushed,
            skippedCount: pushRes.skippedCount,
            conflictSkippedCount: pushRes.conflictSkippedCount,
            peerSummary: seedOut.peerSummary || effectivePullRes.peerSummary || peerSummaryRef.current,
            error: seedOut.error || 'تعذر رفع جميع بيانات الكمبيوتر إلى خادم المزامنة',
          };
        }
        if (pcNeedsChecksumReplace) {
          lastPcAuthoritativeReplaceSigRef.current = pcChecksumSig;
        }
        if (deviceRole === 'pc_primary' && typeof window !== 'undefined') {
          try {
            const nextDigest: Record<string, string> = {};
            for (const col of relayTrackedCols) {
              const localArr = (localSnapNow as unknown as Record<string, unknown[]>)[col];
              let maxMs = 0;
              if (Array.isArray(localArr)) {
                for (const row of localArr) {
                  if (row && typeof row === 'object') {
                    const rec = row as Record<string, unknown>;
                    const ms = extractTimestampMs(rec.updatedAt) || extractTimestampMs(rec.createdAt);
                    if (ms > maxMs) maxMs = ms;
                  }
                }
                nextDigest[col] = `${localArr.length}:${maxMs}:${Number(effectiveCounts?.[col] ?? localArr.length)}`;
              }
            }
            window.localStorage.setItem(persistedPcDigestKey, JSON.stringify(nextDigest));
          } catch {
            // ignore storage errors
          }
        }
        if (wasServerReset && seededRelayPushed > 0) {
          setRelayConnected(true);
          if (deviceRole === 'pc_primary') {
            setLastGuardNotice('تمت إعادة تنشيط الخادم تلقائياً من الكمبيوتر');
            setLastGuardAt(formatSyncTimestamp(new Date()));
            setLastSyncSummary('تمت إعادة تنشيط الخادم تلقائياً من الكمبيوتر ✓');
          }
          return {
            ok: true,
            appliedCount: pcPreAppliedCount,
            pushedCount: pushRes.pushedCount + seededRelayPushed,
            skippedCount: pushRes.skippedCount,
            conflictSkippedCount: pushRes.conflictSkippedCount,
            peerSummary: seedOut.peerSummary || effectivePullRes.peerSummary || peerSummaryRef.current,
          };
        }
      }

      if (deviceRole === 'pc_primary') {
        if (effectivePullRes.latestSeq > (serverResetBehindClient ? 0 : sinceSeq)) {
          setStoredRelaySeq(targetUid, effectivePullRes.latestSeq);
          const ackPull = await pullRelaySince(
            targetUid,
            effectivePullRes.latestSeq,
            effectivePullRes.latestSeq
          );
          if (ackPull?.peerSummary) {
            updatePeerSummary(ackPull.peerSummary);
          }
        }
        setRelayConnected(true);
        if (pcPreAppliedCount > 0 || seededRelayPushed > 0 || options?.notifyOnUpdate) {
          recordSyncSuccess(0, { notify: false, pushedCount: pushRes.pushedCount + seededRelayPushed });
          if (pcPreAppliedCount > 0) {
            setLastSyncSummary(`تحديث لحظي عبر الخادم المباشر (${pcPreAppliedCount}) ✓`);
          }
        }
        return {
          ok: true,
          appliedCount: pcPreAppliedCount,
          pushedCount: pushRes.pushedCount + seededRelayPushed,
          skippedCount: pushRes.skippedCount,
          conflictSkippedCount: pushRes.conflictSkippedCount,
          peerSummary: effectivePullRes.peerSummary || peerSummaryRef.current,
        };
      }
      const coreMissingLocally =
        (preCheckSnap.parties?.length || 0) === 0 &&
        (preCheckSnap.invoices?.length || 0) === 0 &&
        (preCheckSnap.vouchers?.length || 0) === 0 &&
        (preCheckSnap.products?.length || 0) === 0 &&
        Boolean(pullRes.peerSummary?.hasBusinessData);
      const allowAutoSnapCatchUp = true;
      const remoteCountsSig = remoteCounts
        ? relayTrackedCols.map((c) => `${c}:${Number(remoteCounts[c]) || 0}`).join('|')
        : '';
      const mobileHealKey = `${remotePeerChk}:${effectivePullRes.latestSeq}:${remoteCountsSig}`;
      const nowHealMs = Date.now();
      const canCooldownHeal = nowHealMs - lastMobileHealAttemptMsRef.current >= 15_000;
      const missingRemoteDocsPre = Boolean(
        remoteCounts &&
          relayTrackedCols.some((col) => {
            const localArr = (localSnapNow as unknown as Record<string, unknown[]>)[col];
            const localLen = Array.isArray(localArr) ? localArr.length : 0;
            const remLen = Number(remoteCounts[col]) || 0;
            return Boolean(pullRes.peerSummary?.hasBusinessData) && remLen !== localLen;
          })
      );
      const mobileChecksumDrifted = Boolean(
        pullRes.peerSummary?.hasBusinessData &&
          remotePeerChk &&
          localBalanceChkNow &&
          remotePeerChk !== localBalanceChkNow &&
          (options?.forceSnapshot ||
            lastMobileChecksumHealRef.current !== mobileHealKey ||
            canCooldownHeal)
      );
      if (
        allowAutoSnapCatchUp &&
        effectivePullRes.mode !== 'snapshot' &&
        (options?.forceSnapshot ||
          mobileChecksumDrifted ||
          (missingRemoteDocsPre &&
            (lastMobileChecksumHealRef.current !== mobileHealKey ||
              relayForcedSnapSeqRef.current !== effectivePullRes.latestSeq ||
              canCooldownHeal)))
      ) {
        relayForcedSnapSeqRef.current = effectivePullRes.latestSeq;
        lastMobileHealAttemptMsRef.current = nowHealMs;
        if (mobileChecksumDrifted || missingRemoteDocsPre) {
          lastMobileChecksumHealRef.current = mobileHealKey;
        }
        const snapRes = await pullRelaySince(
          targetUid,
          0,
          sinceSeq,
          true,
          Boolean(options?.allowDisasterRestore || coreMissingLocally)
        );
        if (snapRes && snapRes.ok) {
          effectivePullRes = snapRes;
          if (snapRes.peerSummary) {
            updatePeerSummary(snapRes.peerSummary);
          }
        }
      }

      let appliedCount = 0;
      const prefs = getSyncSafetyPreferences();

      if (effectivePullRes.mode === 'delta' && Array.isArray(effectivePullRes.events)) {
        beginEmbeddedDbBatch();
        try {
          for (const ev of effectivePullRes.events) {
            if (options?.skipCollections?.has(ev.collection)) {
              if (ev.seq > getStoredRelaySeq(targetUid)) {
                setStoredRelaySeq(targetUid, ev.seq);
              }
              continue;
            }
            await applyRelayDeltaEvent(targetUid, ev);
            appliedCount += 1;
          }

          // Post-delta Mobile integrity guard: if delta events left counts or checksum different
          // from PC peerSummary inside this same sync cycle, upgrade immediately to atomic snapshot
          // BEFORE ending the DB batch so UI never flashes intermediate 474 vs 475 drift.
          if (
            deviceRole === 'mobile_secondary' &&
            pullRes.peerSummary?.hasBusinessData &&
            lastMobileChecksumHealRef.current !== mobileHealKey
          ) {
            const postDeltaSnap = readEmbeddedWorkspaceData(targetUid);
            const postDeltaCountDrift = Boolean(
              remoteCounts &&
                relayTrackedCols.some((col) => {
                  const arr = (postDeltaSnap as unknown as Record<string, unknown[]>)[col];
                  const len = Array.isArray(arr) ? arr.length : 0;
                  return len !== (Number(remoteCounts[col]) || 0);
                })
            );
            const postDeltaChk = remotePeerChk
              ? computeBalanceChecksum(
                  postDeltaSnap.accounts,
                  postDeltaSnap.parties,
                  postDeltaSnap.invoices,
                  postDeltaSnap.vouchers,
                  normalizeWorkspaceSettings(postDeltaSnap.settings || null, targetUid)
                )
              : '';
            const postDeltaChkDrift = Boolean(
              remotePeerChk && postDeltaChk && remotePeerChk !== postDeltaChk
            );
            if (postDeltaCountDrift || postDeltaChkDrift) {
              lastMobileChecksumHealRef.current = mobileHealKey;
              lastMobileHealAttemptMsRef.current = Date.now();
              const catchupSnap = await pullRelaySince(
                targetUid,
                0,
                sinceSeq,
                true,
                Boolean(options?.allowDisasterRestore || coreMissingLocally)
              );
              if (catchupSnap && catchupSnap.ok && catchupSnap.mode === 'snapshot') {
                effectivePullRes = catchupSnap;
                if (catchupSnap.peerSummary) {
                  updatePeerSummary(catchupSnap.peerSummary);
                }
              }
            }
          }
        } finally {
          endEmbeddedDbBatch(true);
        }
      }
      if (effectivePullRes.mode === 'snapshot' && effectivePullRes.collections) {
        const readOnlyPhone = isPhoneReadOnlyMode();
        const hasUnsyncedLocalMobileChanges = readOnlyPhone
          ? false
          : getPendingCloudOpsCount(targetUid) > 0 || getMobileVoucherOutboxCount(targetUid) > 0;
        const canVerbatimReplaceOnMobile =
          deviceRole === 'mobile_secondary' &&
          (!options?.skipCollections || options.skipCollections.size === 0) &&
          !hasUnsyncedLocalMobileChanges;

        let handledMobileVerbatim = false;
        if (canVerbatimReplaceOnMobile) {
          const incomingCols: Partial<
            Record<EmbeddedCollectionName, Array<{ id: string; data: Record<string, unknown> }>>
          > = {};
          const incomingDeletedIds: Partial<Record<EmbeddedCollectionName, string[]>> = {};
          let incomingSettings: Record<string, unknown> | null = null;
          let totalIncomingBiz = 0;

          for (const [col, items] of Object.entries(effectivePullRes.collections)) {
            if (!Array.isArray(items)) continue;
            if (col === 'autotext') {
              for (const item of items) {
                if (item.op === 'upsert' && item.data) {
                  applyRemoteAutoTextSyncBundle(item.data);
                }
              }
              continue;
            }
            const activeRows = items
              .filter(
                (i) => i.op === 'upsert' && !i.isDeleted && i.data && i.data.isDeleted !== true
              )
              .map((i) => ({ id: i.id, data: i.data }));
            const deletedRows = items
              .filter((i) => i.op === 'delete' || i.isDeleted === true || i.data?.isDeleted === true)
              .map((i) => i.id)
              .filter(Boolean);
            if (col === 'settings') {
              if (activeRows.length > 0) {
                incomingSettings = activeRows[activeRows.length - 1].data;
              }
              continue;
            }
            if ((DELTA_SYNC_COLLECTIONS as readonly string[]).includes(col)) {
              const typedCol = col as EmbeddedCollectionName;
              incomingCols[typedCol] = activeRows;
              if (deletedRows.length > 0) {
                incomingDeletedIds[typedCol] = deletedRows;
              }
              // Exclude `accounts` (default chart of accounts) so a partial/empty snapshot never wipes local APK data
              if (['parties', 'products', 'invoices', 'vouchers', 'repairs'].includes(col)) {
                totalIncomingBiz += activeRows.length;
              }
            }
          }

          const localBizCount =
            (localSnapNow.parties?.length || 0) +
            (localSnapNow.products?.length || 0) +
            (localSnapNow.invoices?.length || 0) +
            (localSnapNow.vouchers?.length || 0) +
            (localSnapNow.repairs?.length || 0);

          if (totalIncomingBiz > 0 || localBizCount === 0) {
            if (totalIncomingBiz === 0) {
              // Do not merge when incoming snapshot has zero core business records
              handledMobileVerbatim = false;
            } else {
            // Non-destructive smart merge: preserves existing phone records, local customReminders,
            // and pending mobile vouchers; adds new PC records, updates newer ones, applies explicit tombstones only.
            const { counts } = await mergeAllCollectionsFromComputerSnapshot({
              uid: targetUid,
              collections: incomingCols,
              deletedIds: incomingDeletedIds,
              settings: incomingSettings,
            });
            if (readOnlyPhone) {
              const stalePending = getPendingCloudOps(targetUid);
              if (stalePending.length > 0) {
                clearPendingCloudOps(
                  targetUid,
                  stalePending.map((op) => op.path)
                );
              }
              clearStoredRelayOutbox(targetUid);
            }
            if (incomingSettings) {
              const autoJson = (incomingSettings.autoSchedule as { autoTextStateJson?: unknown } | undefined)
                ?.autoTextStateJson;
              if (typeof autoJson === 'string' && autoJson.trim()) {
                applyRemoteAutoTextSyncBundle(autoJson);
              }
            }
            const freshSnap = readEmbeddedWorkspaceData(targetUid);
            const healedChk = computeBalanceChecksum(
              freshSnap.accounts,
              freshSnap.parties,
              freshSnap.invoices,
              freshSnap.vouchers,
              normalizeWorkspaceSettings(freshSnap.settings || null, targetUid)
            );
            setLocalBalanceChecksum(healedChk);
            appliedCount = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
            handledMobileVerbatim = true;
            }
          }
        }

        if (!handledMobileVerbatim) {
          beginEmbeddedDbBatch();
          try {
          for (const [col, items] of Object.entries(effectivePullRes.collections)) {
            if (options?.skipCollections?.has(col)) continue;
            if (col === 'autotext') {
              for (const item of items) {
                if (item.op === 'upsert' && item.data) {
                  if (applyRemoteAutoTextSyncBundle(item.data)) {
                    appliedCount += 1;
                  }
                }
              }
              continue;
            }
            const validCol =
              col === 'settings' || (DELTA_SYNC_COLLECTIONS as readonly string[]).includes(col);
            if (!validCol) continue;

            const deletes = items.filter(
              (i) => i.op === 'delete' || i.isDeleted === true || i.data?.isDeleted === true
            );
            for (const del of deletes) {
              if (!options?.skipCollections?.has(col)) {
                await localDeleteDoc(`${col}/${del.id}`);
                appliedCount += 1;
              }
            }

            const upserts = items
              .filter(
                (i) =>
                  i.op === 'upsert' &&
                  !i.isDeleted &&
                  i.data &&
                  i.data.isDeleted !== true
              )
              .map((i) => ({ id: i.id, data: i.data }));

            if (upserts.length > 0) {
              const mergeRes = await mergeRemoteCollectionIntoPrimaryDb(
                targetUid,
                col as EmbeddedCollectionName,
                upserts,
                0,
                false,
                {
                  antiWipeGuard: prefs.antiWipeGuard,
                  timestampConflictGuard: prefs.timestampConflictGuard,
                  deviceRole,
                  pcPrimaryAuthority: prefs.pcPrimaryAuthority,
                  forceCloudAuthoritative: true,
                  skipWatermarkUpdate: true,
                  enqueueMergedForCloud: false,
                  ignoreLocallyDeleted: true,
                }
              );
              appliedCount += mergeRes.upserted;
              if (col === 'settings') {
                for (const u of upserts) {
                  const autoJson = (
                    u.data.autoSchedule as { autoTextStateJson?: unknown } | undefined
                  )?.autoTextStateJson;
                  if (typeof autoJson === 'string' && autoJson.trim()) {
                    applyRemoteAutoTextSyncBundle(autoJson);
                  }
                }
              }
            }
          }
          } finally {
            endEmbeddedDbBatch(true);
          }

          // On Mobile, prune any leftover zombie records whose deletion is confirmed in trashItems
          // (guards against missed SSE deletes or Relay restarts while keeping brand-new pending Phone edits safe)
          if (deviceRole === 'mobile_secondary') {
            const snapAfterRelay = readEmbeddedWorkspaceData(targetUid);
            const pendingKeys = new Set(getPendingCloudOps(targetUid).map((op) => op.path));
            const entityToCol: Record<string, string> = {
              invoice: 'invoices',
              voucher: 'vouchers',
              party: 'parties',
              product: 'products',
              repair: 'repairs',
              installment: 'installments',
              account: 'accounts',
              quotation: 'quotations',
            };
            for (const t of snapAfterRelay.trashItems || []) {
              const targetCol = entityToCol[String(t.entityType || '')];
              const origId = String(t.originalId || '').trim();
              if (!targetCol || !origId) continue;
              const targetPath = `${targetCol}/${origId}`;
              if (pendingKeys.has(targetPath)) continue;
              const existingLocal = getPrimaryDoc(targetPath);
              if (!existingLocal) continue;
              const parsedDelMs = Date.parse(String(t.deletedAt || ''));
              const deletedMs = Number.isFinite(parsedDelMs) && parsedDelMs > 0 ? parsedDelMs : 0;
              const localModMs = Math.max(
                extractTimestampMs(existingLocal.updatedAt),
                extractTimestampMs(existingLocal.createdAt)
              );
              if (deletedMs === 0 || localModMs <= deletedMs + 5000) {
                await localDeleteDoc(targetPath);
                appliedCount += 1;
              }
            }
          }
        }
      }

      if (effectivePullRes.latestSeq > (serverResetBehindClient ? 0 : sinceSeq)) {
        setStoredRelaySeq(targetUid, effectivePullRes.latestSeq);
        const ackPull = await pullRelaySince(
          targetUid,
          effectivePullRes.latestSeq,
          effectivePullRes.latestSeq
        );
        if (ackPull?.peerSummary) {
          updatePeerSummary(ackPull.peerSummary);
        }
      }
      setRelayConnected(true);
      if (appliedCount > 0 || options?.notifyOnUpdate) {
        recordSyncSuccess(0, { notify: false, pushedCount: pushRes.pushedCount + seededRelayPushed });
        if (appliedCount > 0) {
          setLastSyncSummary(`تحديث لحظي عبر الخادم المباشر (${appliedCount}) ✓`);
        }
      }
      return {
        ok: true,
        appliedCount,
        pushedCount: pushRes.pushedCount + seededRelayPushed,
        skippedCount: pushRes.skippedCount,
        conflictSkippedCount: pushRes.conflictSkippedCount,
        peerSummary: effectivePullRes.peerSummary || peerSummaryRef.current,
      };
    },
    [
      isCloudAuthenticated,
      currentDevice.platform,
      deviceRole,
      normalizeWorkspaceSettings,
      applyRelayDeltaEvent,
      collectPcAuthoritativeDeleteOps,
      seedRelayWithLocalSnapshotIfEmpty,
      recordSyncSuccess,
      updatePeerSummary,
    ]
  );

  // STRICT CLOUD DELTA SYNC ENGINE (updatedAt > lastSyncTimestamp):
  // - Reads ONLY documents modified since lastSyncTimestamp per collection (instead of 12 live full-collection listeners).
  // - Uses a 1-read settings/{uid} gate so idle devices consume 0 collection reads when nothing changed on another device!
  const runDeltaSync = useCallback(
    async (options?: { force?: boolean; allowQuotaRetry?: boolean; fastDelta?: boolean }) => {
      if (!uid) return;
      if (!isCloudAuthenticated || !auth.currentUser || auth.currentUser.uid !== uid) {
        if (options?.force) {
          recordSyncFailure(
            'الحساب يعمل بالوضع المحلي — اضغط «ربط السحابة» بحساب Google لتفعيل الرفع والمزامنة بين الهاتف والكمبيوتر.'
          );
        }
        return;
      }
      if (deltaSyncRunningRef.current) {
        // Never drop a live remote push signal that arrived mid-sync — chain one follow-up pass immediately
        pendingResyncRef.current = {
          requested: true,
          force: Boolean(pendingResyncRef.current.force || options?.force),
        };
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (options?.force) {
          recordSyncFailure('الجهاز غير متصل بالإنترنت حالياً — بياناتك محفوظة محلياً وستُزامن فور عودة الشبكة.');
        }
        return;
      }

      await hydrateEmbeddedDesktopDb();
      const localBeforeSync = readEmbeddedWorkspaceData(uid);
      const hasMissingCoreData =
        localBeforeSync.products.length === 0 &&
        localBeforeSync.parties.length === 0 &&
        localBeforeSync.invoices.length === 0;

      const canRetryQuotaNow = Boolean(options?.force && options?.allowQuotaRetry);
      if (isFirestoreQuotaPaused() && !canRetryQuotaNow) {
        const startedWallMs = Date.now();
        setSyncingNow(true);
        setSyncStartedAt(startedWallMs);
        try {
          await recoverFromFirestoreLocalCache(uid, { mergeMissingDocs: hasMissingCoreData });
          // Push pending local edits to Relay FIRST even when Firestore quota is paused
          await flushPendingLocalQueueToCloud(uid);
          const quotaRelayPushed = lastRelayFlushCountRef.current;
          const relayRes = await runRelayPullSync(uid, {
            notifyOnUpdate: Boolean(options?.force),
            forceSnapshot: deviceRole === 'mobile_secondary' && Boolean(options?.force),
          });
          let resolvedConflictsCount = 0;
          if (
            !isPhoneReadOnlyMode() &&
            safetyPrefs.autoResolveNumberConflicts &&
            !resolvingConflictsRef.current
          ) {
            try {
              resolvingConflictsRef.current = true;
              const snapAfter = readEmbeddedWorkspaceData(uid);
              const resolved = await resolveNumberConflictsInFirestore(
                snapAfter.invoices,
                snapAfter.vouchers,
                snapAfter.imeis,
                {
                  accounts: snapAfter.accounts,
                  parties: snapAfter.parties,
                  products: snapAfter.products,
                  ownerId: uid,
                  operatorLabel,
                  onMutationsCommitted: ({ uid: committedUid, hadDelete, confirmedCloud }) => {
                    if (hadDelete) markPendingDeleteStamp(committedUid);
                    if (confirmedCloud && canPushDirectToCloud()) {
                      pushCloudSyncStampNow(committedUid, hadDelete);
                    }
                  },
                }
              );
              resolvedConflictsCount = resolved.length;
              if (resolved.length > 0) {
                setConflictEvents((prev) => [...resolved, ...prev].slice(0, 20));
              }
            } finally {
              resolvingConflictsRef.current = false;
            }
          }
          const snapQuotaAfter = readEmbeddedWorkspaceData(uid);
          const qLatestInv = [...snapQuotaAfter.invoices].sort(
            (a, b) =>
              String(b.date || '').localeCompare(String(a.date || '')) ||
              extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt)
          )[0];
          const qLatestVch = [...snapQuotaAfter.vouchers].sort(
            (a, b) =>
              String(b.date || '').localeCompare(String(a.date || '')) ||
              extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt)
          )[0];
          setSyncLedgerStats({
            localAccounts: snapQuotaAfter.accounts.length,
            localParties: snapQuotaAfter.parties.length,
            localInvoices: snapQuotaAfter.invoices.length,
            localVouchers: snapQuotaAfter.vouchers.length,
            latestInvoiceNo: qLatestInv?.invoiceNo || '-',
            latestVoucherNo: qLatestVch?.voucherNo || '-',
            lastCheckedAt: formatSyncTimestamp(new Date()),
            appVersion: LATEST_APP_VERSION,
          });
          setRelayConnected(relayRes.ok);
          if (relayRes.ok) {
            recordSyncSuccess(Date.now() - startedWallMs, {
              notify: false,
              pushedCount: quotaRelayPushed + relayRes.pushedCount,
            });
            setSyncError(null);
            setLastSyncSummary(
              deviceRole === 'mobile_secondary'
                ? 'تم جلب وتحديث البيانات عبر الخادم المباشر ⚡ — Firestore متوقف مؤقتاً بسبب الحصة اليومية'
                : 'تمت المزامنة عبر الخادم المباشر ⚡ — Firestore متوقف مؤقتاً بسبب الحصة اليومية'
            );
          }
          if (options?.force) {
            const quotaSkipReason =
              'تعذر الوصول لـ Firestore (الحد اليومي) وللخادم المباشر حالياً — بياناتك محفوظة محلياً.';
            emitComputerSyncOutcome({
              ok: relayRes.ok,
              errorReason: relayRes.ok
                ? undefined
                : relayRes.error
                ? `${quotaSkipReason} (${relayRes.error})`
                : quotaSkipReason,
              pushedCount: quotaRelayPushed + relayRes.pushedCount,
              pulledCount: relayRes.appliedCount,
              conflictsResolved: resolvedConflictsCount,
              summaryOverride: relayRes.peerSummary,
              notifyToast: true,
            });
          }
        } finally {
          setSyncingNow(false);
          setSyncStartedAt(null);
        }
        return;
      }

      const startedWallMs = Date.now();
      deltaSyncRunningRef.current = true;
      manualSyncInFlight = true;
      setSyncingNow(true);
      setSyncStartedAt(startedWallMs);
      if (options?.force) setSyncError(null);

      try {
        if (canRetryQuotaNow) {
          await clearFirestoreQuotaPaused();
        } else {
          await enableFirestoreSync();
        }

        // 1. Lightweight single-doc probe on settings/{uid} (1 read) first so backup-restore flags
        // can clear stale local queue entries BEFORE we upload anything.
        let remoteSettingsData: Record<string, unknown> | null = null;
        try {
          const settingsSnap = await readWithTimeout(
            getDocFromServer(doc(db, 'settings', uid)),
            10_000,
            'settings'
          );
          if (settingsSnap.exists()) {
            remoteSettingsData = settingsSnap.data() as Record<string, unknown>;
          }
        } catch (probeErr) {
          if (isQuotaExceededError(probeErr)) {
            markFirestoreQuotaPaused();
            await recoverFromFirestoreLocalCache(uid);
            await flushPendingLocalQueueToCloud(uid);
            const fallbackRelayPushed = lastRelayFlushCountRef.current;
            const fallbackRelay = await runRelayPullSync(uid, {
              notifyOnUpdate: Boolean(options?.force),
              forceSnapshot: deviceRole === 'mobile_secondary' && Boolean(options?.force),
            });
            const snapFallbackAfter = readEmbeddedWorkspaceData(uid);
            const fLatestInv = [...snapFallbackAfter.invoices].sort(
              (a, b) =>
                String(b.date || '').localeCompare(String(a.date || '')) ||
                extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt)
            )[0];
            const fLatestVch = [...snapFallbackAfter.vouchers].sort(
              (a, b) =>
                String(b.date || '').localeCompare(String(a.date || '')) ||
                extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt)
            )[0];
            setSyncLedgerStats({
              localAccounts: snapFallbackAfter.accounts.length,
              localParties: snapFallbackAfter.parties.length,
              localInvoices: snapFallbackAfter.invoices.length,
              localVouchers: snapFallbackAfter.vouchers.length,
              latestInvoiceNo: fLatestInv?.invoiceNo || '-',
              latestVoucherNo: fLatestVch?.voucherNo || '-',
              lastCheckedAt: formatSyncTimestamp(new Date()),
              appVersion: LATEST_APP_VERSION,
            });
            setRelayConnected(fallbackRelay.ok);
            if (fallbackRelay.ok) {
              recordSyncSuccess(Date.now() - startedWallMs, {
                notify: false,
                pushedCount: fallbackRelayPushed + fallbackRelay.pushedCount,
              });
              setSyncError(null);
              setLastSyncSummary(
                'تم جلب وتحديث البيانات عبر الخادم المباشر ⚡ — Firestore متوقف مؤقتاً بسبب الحصة اليومية'
              );
            }
            if (options?.force) {
              const quotaMsg =
                'تم إيقاف المزامنة السحابية مؤقتاً بسبب بلوغ الحد اليومي (Firestore Quota) وتعذر الوصول للخادم المباشر.';
              emitComputerSyncOutcome({
                ok: fallbackRelay.ok,
                errorReason: fallbackRelay.ok
                  ? undefined
                  : fallbackRelay.error
                  ? `${quotaMsg} (${fallbackRelay.error})`
                  : quotaMsg,
                pushedCount: fallbackRelayPushed + fallbackRelay.pushedCount,
                pulledCount: fallbackRelay.appliedCount,
                summaryOverride: fallbackRelay.peerSummary,
                notifyToast: true,
              });
            }
            return;
          }
          const msg = probeErr instanceof Error ? probeErr.message : String(probeErr ?? '');
          if (/permission|unauthenticated/i.test(msg)) {
            recordSyncFailure('تعذر قراءة البيانات السحابية — تأكد من تسجيل الدخول بنفس حساب Google.');
            return;
          }
          // Non-fatal probe timeout/network glitch: proceed to queue flush, Relay & core collections
          console.warn('[DeltaSync] settings probe skipped:', msg);
        }

        // 1b. If another device (e.g., Computer) recently restored and deduplicated a backup,
        // drop older local pending queue items on this device BEFORE flushing so duplicates are NEVER re-pushed!
        const remoteRestoreAtMs = Number(remoteSettingsData?.lastBackupRestoreAt || 0) || 0;
        const remoteRestoreBy = String(remoteSettingsData?.lastBackupRestoreBy || '');
        const lastSeenRestoreKey = `amh_last_seen_restore_at_${uid}`;
        const lastSeenRestoreMs =
          typeof window !== 'undefined'
            ? Number(window.localStorage.getItem(lastSeenRestoreKey) || 0) || 0
            : 0;
        let remoteRestoreTriggered = false;
        if (
          remoteRestoreAtMs > lastSeenRestoreMs &&
          remoteRestoreBy !== currentDevice.deviceId
        ) {
          remoteRestoreTriggered = true;
          const queuedBefore = getPendingCloudOps(uid);
          const stalePaths = queuedBefore
            .filter((op) => !op.updatedAtMs || op.updatedAtMs <= remoteRestoreAtMs)
            .map((op) => op.path);
          if (stalePaths.length > 0) {
            clearPendingCloudOps(uid, stalePaths);
          }
          if (typeof window !== 'undefined') {
            try {
              window.localStorage.setItem(lastSeenRestoreKey, String(remoteRestoreAtMs));
            } catch {
              // Ignore storage quota errors
            }
          }
        }

        // Read-only Phone/APK never pushes local mutations upward; clear any stale pre-lock queue
        // so frozen pendingSyncQueue entries never block authoritative PC balance updates.
        if (isPhoneReadOnlyMode()) {
          const staleMobileOps = getPendingCloudOps(uid);
          if (staleMobileOps.length > 0) {
            clearPendingCloudOps(
              uid,
              staleMobileOps.map((op) => op.path)
            );
          }
          clearStoredRelayOutbox(uid);
          setPendingSyncCount(0);
          setHasPendingWrites(false);
        }

        // 2. Push pending local edits to Relay & Firestore FIRST — capped at 15s so a slow/flaky
        // cellular upload can NEVER starve pulling missing customers/invoices/vouchers from Cloud!
        let pushedLocalCount = 0;
        let flushTimedOut = false;
        const flushPromise = flushPendingLocalQueueToCloud(uid, Date.now() + 15_000);
        try {
          pushedLocalCount = await Promise.race([
            flushPromise,
            new Promise<number>((resolve) => {
              window.setTimeout(() => {
                flushTimedOut = true;
                resolve(0);
              }, 15_000);
            }),
          ]);
        } catch {
          pushedLocalCount = 0;
        }
        const relayFlushPushedCount = lastRelayFlushCountRef.current;
        if (isFirestoreQuotaPaused()) {
          await recoverFromFirestoreLocalCache(uid);
          const fallbackRelay = await runRelayPullSync(uid, {
            notifyOnUpdate: Boolean(options?.force),
            forceSnapshot: deviceRole === 'mobile_secondary' && Boolean(options?.force),
          });
          if (fallbackRelay.ok) {
            setSyncError(null);
            setLastSyncSummary(
              'تمت المزامنة عبر الخادم المباشر ⚡ — Firestore متوقف مؤقتاً بسبب الحصة اليومية'
            );
          }
          if (options?.force) {
            const quotaMsg =
              'تم إيقاف المزامنة السحابية مؤقتاً بسبب بلوغ الحد اليومي (Firestore Quota) وتعذر الوصول للخادم المباشر.';
            emitComputerSyncOutcome({
              ok: fallbackRelay.ok,
              errorReason: fallbackRelay.ok
                ? undefined
                : fallbackRelay.error
                ? `${quotaMsg} (${fallbackRelay.error})`
                : quotaMsg,
              pushedCount: pushedLocalCount + relayFlushPushedCount + fallbackRelay.pushedCount,
              pulledCount: fallbackRelay.appliedCount,
              summaryOverride: fallbackRelay.peerSummary,
              notifyToast: true,
            });
          }
          return;
        }
        const syncStartedAtMs = Date.now();
        const activeSafetyPrefs = getSyncSafetyPreferences();
        let syncUpsertedCount = 0;
        let syncRemovedCount = 0;
        let syncPreservedLocalCount = 0;
        let syncAntiWipeCount = 0;
        let lastShieldNote: string | null = null;
        const failedCollections: string[] = [];
        const fullScanFallbackCols: string[] = [];
        const authoritativeFirestoreCols = new Set<string>();
        const cloudLedgerCounts: Partial<Record<'accounts' | 'parties' | 'invoices' | 'vouchers', number>> = {};
        let missingInLocalParties: string[] = [];
        let extraLocalParties: string[] = [];
        let exchangeRateMismatch = '';
        if (remoteSettingsData && localBeforeSync.settings) {
          const localUsd = Number(localBeforeSync.settings.exchangeRates?.USD || 0);
          const remoteRatesObj = remoteSettingsData.exchangeRates as { USD?: unknown } | undefined;
          const remoteUsd = Number(remoteRatesObj?.USD || 0);
          const localHistLen = Array.isArray(localBeforeSync.settings.exchangeRateHistory)
            ? localBeforeSync.settings.exchangeRateHistory.length
            : 0;
          const remoteHistLen = Array.isArray(remoteSettingsData.exchangeRateHistory)
            ? remoteSettingsData.exchangeRateHistory.length
            : 0;
          if (localUsd > 0 && remoteUsd > 0 && Math.abs(localUsd - remoteUsd) > 0.01) {
            exchangeRateMismatch = `اختلاف سعر الدولار (محلي ${localUsd} ≠ سحابي ${remoteUsd})`;
          } else if (localHistLen !== remoteHistLen) {
            exchangeRateMismatch = `اختلاف سجل أسعار الصرف (محلي ${localHistLen} ≠ سحابي ${remoteHistLen})`;
          }
        }
        if (flushTimedOut) {
          lastShieldNote = 'تأخر رفع بعض السجلات المعلقة عن 15 ث — تمت متابعة سحب التحديثات أولاً دون تعليق';
        }
        let lastColErrorMsg = '';

        if (remoteSettingsData) {
          await mergeRemoteCollectionIntoPrimaryDb(
            uid,
            'settings',
            [{ id: uid, data: remoteSettingsData }],
            syncStartedAtMs,
            false,
            {
              antiWipeGuard: activeSafetyPrefs.antiWipeGuard,
              timestampConflictGuard: activeSafetyPrefs.timestampConflictGuard,
              deviceRole,
              pcPrimaryAuthority: activeSafetyPrefs.pcPrimaryAuthority,
            }
          );
          cloudReceivedRef.current.add('settings');
        }

        // 3. Cloud-Authoritative Reconcile: Cloud Firestore is the single source of truth for Phone & Computer
        const SYNC_RECONCILE_EPOCH = '2026-12-03-cloud-authoritative-v3';
        const CRITICAL_LEDGER_COLS = new Set<EmbeddedCollectionName>([
          'accounts',
          'parties',
          'invoices',
          'vouchers',
        ]);
        const CORE_PRIORITY_COLS: EmbeddedCollectionName[] = [
          'accounts',
          'parties',
          'vouchers',
          'invoices',
          'products',
          'imeis',
          'repairs',
          'installments',
        ];
        const SECONDARY_COLS = DELTA_SYNC_COLLECTIONS.filter(
          (c) => !CORE_PRIORITY_COLS.includes(c)
        );
        const remoteStamp = String(remoteSettingsData?.lastCloudSyncAt || '');
        const remoteDeleteStamp = extractDeleteTokenFromStamp(remoteStamp);
        if (remoteDeleteStamp && !remoteDeleteStamp.endsWith(' D')) {
          rememberDeleteToken(uid, remoteDeleteStamp);
        }
        const syncStampStorageKey = `amh_last_remote_sync_stamp_${uid}`;
        const deleteStampStorageKey = `amh_last_remote_delete_stamp_${uid}`;
        const epochStorageKey = `amh_sync_reconcile_epoch_${uid}`;
        const persistedSyncStamp =
          lastRemoteSettingsStampRef.current ||
          (typeof window !== 'undefined'
            ? window.localStorage.getItem(syncStampStorageKey) || ''
            : '');
        const persistedDeleteStamp =
          lastRemoteDeleteStampRef.current ||
          (typeof window !== 'undefined'
            ? window.localStorage.getItem(deleteStampStorageKey) || ''
            : '');
        const persistedEpoch =
          typeof window !== 'undefined'
            ? window.localStorage.getItem(epochStorageKey) || ''
            : '';
        const epochUpgraded = persistedEpoch !== SYNC_RECONCILE_EPOCH;
        const remoteDeleteChanged =
          remoteRestoreTriggered ||
          (Boolean(remoteDeleteStamp) && remoteDeleteStamp !== persistedDeleteStamp);

        const fullReconcileAtKey = `amh_last_full_reconcile_at_${uid}`;
        const lastFullReconcileMs =
          typeof window !== 'undefined'
            ? Number(window.localStorage.getItem(fullReconcileAtKey) || 0) || 0
            : 0;
        // Free Spark-tier protection: disable automatic periodic full-collection Firestore scans.
        // Live PC <-> Mobile sync runs through the compressed Relay server (/api/relay/delta);
        // Firestore full scans run only when local core data is completely empty or user triggers Deep Recovery.
        const periodicFullReconcileDue = false;
        const isSessionFirstSync = sessionInitialReconcileDoneRef.current !== uid;
        const missingAnyWatermark = DELTA_SYNC_COLLECTIONS.some(
          (col) => getDeltaWatermark(uid, col) === 0
        );
        const needsBootstrap =
          hasMissingCoreData ||
          epochUpgraded ||
          remoteRestoreTriggered ||
          localBeforeSync.products.length === 0 ||
          localBeforeSync.parties.length === 0 ||
          missingAnyWatermark ||
          (isSessionFirstSync && (!persistedSyncStamp || !remoteStamp));
        const mismatchedCols = new Set<EmbeddedCollectionName>();
        const precheckedCounts = new Map<EmbeddedCollectionName, number>();
        const maxSaverActive = isMaxSaverModeEnabled();
        const countProbeIntervalMs = deviceRole === 'pc_primary' ? 15 * 60_000 : 10 * 60_000;
        const periodicCountProbeDue =
          !maxSaverActive && Date.now() - lastCountProbeMsRef.current >= countProbeIntervalMs;
        if (
          !isFirestoreQuotaPaused() &&
          (Boolean(options?.force) || (!maxSaverActive && (isSessionFirstSync || periodicCountProbeDue)))
        ) {
          lastCountProbeMsRef.current = Date.now();
          const probeCols: EmbeddedCollectionName[] = [
            'accounts',
            'parties',
            'products',
            'invoices',
            'vouchers',
          ];
          await Promise.all(
            probeCols.map(async (c) => {
              if (isFirestoreQuotaPaused()) return;
              try {
                const countSnap = await readWithTimeout(
                  getCountFromServer(query(collection(db, c), where('ownerId', '==', uid))),
                  8_000,
                  `count:${c}`
                );
                const cloudCount = countSnap.data().count;
                recordLocalFirestoreUsage('reads', Math.max(1, Math.ceil(cloudCount / 1000)));
                precheckedCounts.set(c, cloudCount);
                if (c === 'accounts' || c === 'parties' || c === 'invoices' || c === 'vouchers') {
                  cloudLedgerCounts[c] = cloudCount;
                }
                const localList = (localBeforeSync as unknown as Record<string, unknown[]>)[c];
                const localCount = Array.isArray(localList) ? localList.length : 0;
                if (cloudCount !== localCount) {
                  mismatchedCols.add(c);
                }
              } catch (cntErr) {
                if (isQuotaExceededError(cntErr)) {
                  markFirestoreQuotaPaused();
                }
              }
            })
          );
        }

        const remoteChanged =
          Boolean(options?.force) ||
          needsBootstrap ||
          remoteDeleteChanged ||
          mismatchedCols.size > 0 ||
          !persistedSyncStamp ||
          (Boolean(remoteStamp) && remoteStamp !== persistedSyncStamp);

        const cloudRemovedPaths: string[] = [];
        const applyMergeTelemetry = (
          colLabel: EmbeddedCollectionName,
          res: {
            upserted: number;
            removed: number;
            removedPaths?: string[];
            preservedNewerLocal: number;
            antiWipeTriggered: boolean;
            conflictNotices?: string[];
          }
        ) => {
          syncUpsertedCount += res.upserted;
          syncRemovedCount += res.removed;
          if (res.removedPaths && res.removedPaths.length > 0) {
            cloudRemovedPaths.push(...res.removedPaths);
          }
          syncPreservedLocalCount += res.preservedNewerLocal;
          if (res.antiWipeTriggered) {
            syncAntiWipeCount += 1;
            lastShieldNote = `درع الحماية أوقف مسحاً مفاجئاً محتمل في (${colLabel}) وأبقى البيانات المحلية سليمة`;
          } else if (res.conflictNotices && res.conflictNotices.length > 0 && !lastShieldNote) {
            lastShieldNote = res.conflictNotices[0];
          } else if (res.preservedNewerLocal > 0 && !lastShieldNote) {
            lastShieldNote = `تمت حماية ${res.preservedNewerLocal} سجل محلي أحدث زمنياً وإعادة جدولته للرفع السحابي`;
          }
        };

        let didFullReconcileThisRun = false;
        const extractServerDocMs = (val: unknown): number => {
          if (!val) return 0;
          if (typeof val === 'number' && Number.isFinite(val)) return val;
          if (typeof val === 'object' && val !== null) {
            const obj = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
            if (typeof obj.toMillis === 'function') return obj.toMillis();
            if (typeof obj.seconds === 'number') {
              return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1e6);
            }
          }
          if (typeof val === 'string') {
            const parsed = Date.parse(val);
            if (!Number.isNaN(parsed)) return parsed;
          }
          return 0;
        };

        const syncSingleCollection = async (colName: EmbeddedCollectionName): Promise<void> => {
          if (isFirestoreQuotaPaused()) return;
          const rawWatermarkMs = getDeltaWatermark(uid, colName);
          const hasFutureSkewedWatermark = rawWatermarkMs > syncStartedAtMs + 5 * 60_000;
          if (hasFutureSkewedWatermark) {
            console.warn(
              `[DeltaSync] Future-skewed watermark detected for ${colName} (${new Date(rawWatermarkMs).toISOString()}) — resetting to full reconcile.`
            );
          }
          const watermarkMs = hasFutureSkewedWatermark ? 0 : rawWatermarkMs;
          const localColList = (localBeforeSync as unknown as Record<string, unknown[]>)[colName];
          const localColCount = Array.isArray(localColList) ? localColList.length : 0;
          const localColEmpty = localColCount === 0;
          let countMismatchFullScan = mismatchedCols.has(colName);
          // Cheap 1-read-per-1000-docs count check on critical ledgers during manual fast-sync:
          // detects missing customers/invoices/vouchers (e.g. 468 vs 471) WITHOUT burning daily read quota!
          if (
            !countMismatchFullScan &&
            !precheckedCounts.has(colName) &&
            options?.force &&
            options?.fastDelta &&
            CRITICAL_LEDGER_COLS.has(colName) &&
            !localColEmpty &&
            watermarkMs > 0
          ) {
            try {
              const countSnap = await readWithTimeout(
                getCountFromServer(query(collection(db, colName), where('ownerId', '==', uid))),
                8_000,
                `count:${colName}`
              );
              const cloudCount = countSnap.data().count;
              if (
                colName === 'accounts' ||
                colName === 'parties' ||
                colName === 'invoices' ||
                colName === 'vouchers'
              ) {
                cloudLedgerCounts[colName] = cloudCount;
              }
              if (cloudCount !== localColCount) {
                countMismatchFullScan = true;
              }
            } catch (cntErr) {
              if (isQuotaExceededError(cntErr)) {
                markFirestoreQuotaPaused();
                return;
              }
            }
          }
          const isFullReconcile =
            localColEmpty ||
            epochUpgraded ||
            remoteRestoreTriggered ||
            periodicFullReconcileDue ||
            countMismatchFullScan ||
            (Boolean(options?.force) && !options?.fastDelta && deviceRole === 'pc_primary') ||
            remoteDeleteChanged;

          try {
            let snap;
            let nextColWatermarkMs = Math.max(watermarkMs, syncStartedAtMs - 10_000);
            if (isFullReconcile) {
              didFullReconcileThisRun = true;
              snap = await readWithTimeout(
                getDocsFromServer(
                  query(collection(db, colName), where('ownerId', '==', uid))
                ),
                18_000,
                `full:${colName}`
              );
              const docs = snap.docs.map((d) => ({
                id: d.id,
                data: d.data() as Record<string, unknown>,
              }));
              if (colName === 'parties') {
                const localIds = new Set(localBeforeSync.parties.map((p) => p.id));
                const cloudIds = new Set(docs.map((d) => d.id));
                missingInLocalParties = docs
                  .filter((d) => !localIds.has(d.id))
                  .map((d) => String(d.data.name || d.id).trim())
                  .filter(Boolean)
                  .slice(0, 10);
                extraLocalParties = localBeforeSync.parties
                  .filter((p) => !cloudIds.has(p.id))
                  .map((p) => String(p.name || p.id).trim())
                  .filter(Boolean)
                  .slice(0, 10);
              }
              if (
                colName === 'accounts' ||
                colName === 'parties' ||
                colName === 'invoices' ||
                colName === 'vouchers'
              ) {
                cloudLedgerCounts[colName] = docs.length;
              }
              let maxServerMs = 0;
              for (const item of docs) {
                const ts = Math.max(
                  extractServerDocMs(item.data.updatedAt),
                  extractServerDocMs(item.data.createdAt)
                );
                if (ts > maxServerMs) maxServerMs = ts;
              }
              if (maxServerMs > 0) {
                nextColWatermarkMs = Math.min(syncStartedAtMs, maxServerMs);
              }
              const allowFullOwnerReplace =
                deviceRole === 'mobile_secondary' ||
                remoteDeleteChanged ||
                remoteRestoreTriggered ||
                epochUpgraded;
              const shouldReplaceAll =
                !flushTimedOut &&
                allowFullOwnerReplace &&
                (docs.length > 0 ||
                  Boolean(options?.force) ||
                  remoteDeleteChanged ||
                  epochUpgraded ||
                  CRITICAL_LEDGER_COLS.has(colName));
              const mergeRes = await mergeRemoteCollectionIntoPrimaryDb(
                uid,
                colName,
                docs,
                nextColWatermarkMs,
                shouldReplaceAll,
                {
                  antiWipeGuard: activeSafetyPrefs.antiWipeGuard,
                  timestampConflictGuard: activeSafetyPrefs.timestampConflictGuard,
                  allowIntentionalDelete: remoteDeleteChanged && !flushTimedOut,
                  deviceRole,
                  pcPrimaryAuthority: activeSafetyPrefs.pcPrimaryAuthority,
                  forceCloudAuthoritative: !flushTimedOut,
                  ignoreLocallyDeleted: true,
                }
              );
              authoritativeFirestoreCols.add(colName);
              applyMergeTelemetry(colName, mergeRes);
            } else {
              // True Incremental Delta Query (updatedAt > lastSyncTimestamp - 30min clock-skew & batch buffer)
              const sinceTs = Timestamp.fromMillis(Math.max(0, watermarkMs - 30 * 60 * 1000));
              try {
                snap = await readWithTimeout(
                  getDocsFromServer(
                    query(
                      collection(db, colName),
                      where('ownerId', '==', uid),
                      where('updatedAt', '>', sinceTs)
                    )
                  ),
                  15_000,
                  `delta:${colName}`
                );
                const docs = snap.docs.map((d) => ({
                  id: d.id,
                  data: d.data() as Record<string, unknown>,
                }));
                let maxServerMs = watermarkMs;
                for (const item of docs) {
                  const ts = extractServerDocMs(item.data.updatedAt);
                  if (ts > maxServerMs) maxServerMs = ts;
                }
                nextColWatermarkMs =
                  docs.length > 0 ? Math.min(syncStartedAtMs, maxServerMs) : watermarkMs;
                const mergeRes = await mergeRemoteCollectionIntoPrimaryDb(
                  uid,
                  colName,
                  docs,
                  nextColWatermarkMs,
                  false,
                  {
                    antiWipeGuard: activeSafetyPrefs.antiWipeGuard,
                    timestampConflictGuard: activeSafetyPrefs.timestampConflictGuard,
                    deviceRole,
                    pcPrimaryAuthority: activeSafetyPrefs.pcPrimaryAuthority,
                    ignoreLocallyDeleted: true,
                  }
                );
                applyMergeTelemetry(colName, mergeRes);
              } catch (deltaErr) {
                if (isQuotaExceededError(deltaErr)) {
                  markFirestoreQuotaPaused();
                  await recoverFromFirestoreLocalCache(uid);
                  failedCollections.push(colName);
                  lastColErrorMsg = 'تم بلوغ الحد اليومي المجاني لقاعدة البيانات (Quota exceeded)';
                  return;
                }
                const errMsg = deltaErr instanceof Error ? deltaErr.message : String(deltaErr ?? '');
                if (/failed-precondition|requires an index/i.test(errMsg)) {
                  missingIndexColsRef.current.add(colName);
                  fullScanFallbackCols.push(colName);
                  didFullReconcileThisRun = true;
                  const fallbackSnap = await readWithTimeout(
                    getDocsFromServer(
                      query(collection(db, colName), where('ownerId', '==', uid))
                    ),
                    18_000,
                    `fallback:${colName}`
                  );
                  const fallbackDocs = fallbackSnap.docs.map((d) => ({
                    id: d.id,
                    data: d.data() as Record<string, unknown>,
                  }));
                  let maxServerMs = 0;
                  for (const item of fallbackDocs) {
                    const ts = Math.max(
                      extractServerDocMs(item.data.updatedAt),
                      extractServerDocMs(item.data.createdAt)
                    );
                    if (ts > maxServerMs) maxServerMs = ts;
                  }
                  nextColWatermarkMs =
                    maxServerMs > 0
                      ? Math.min(syncStartedAtMs, maxServerMs)
                      : Math.max(watermarkMs, syncStartedAtMs - 10_000);
                  const mergeRes = await mergeRemoteCollectionIntoPrimaryDb(
                    uid,
                    colName,
                    fallbackDocs,
                    nextColWatermarkMs,
                    (deviceRole === 'mobile_secondary' ||
                      remoteDeleteChanged ||
                      remoteRestoreTriggered ||
                      epochUpgraded) &&
                      (fallbackDocs.length > 0 || Boolean(options?.force) || remoteDeleteChanged),
                    {
                      antiWipeGuard: activeSafetyPrefs.antiWipeGuard,
                      timestampConflictGuard: activeSafetyPrefs.timestampConflictGuard,
                      allowIntentionalDelete: remoteDeleteChanged,
                      deviceRole,
                      pcPrimaryAuthority: activeSafetyPrefs.pcPrimaryAuthority,
                      forceCloudAuthoritative: true,
                      ignoreLocallyDeleted: true,
                    }
                  );
                  authoritativeFirestoreCols.add(colName);
                  if (
                    colName === 'accounts' ||
                    colName === 'parties' ||
                    colName === 'invoices' ||
                    colName === 'vouchers'
                  ) {
                    cloudLedgerCounts[colName] = fallbackDocs.length;
                  }
                  applyMergeTelemetry(colName, mergeRes);
                } else {
                  throw deltaErr;
                }
              }
            }
            setDeltaWatermark(uid, colName, nextColWatermarkMs);
            cloudReceivedRef.current.add(colName);
          } catch (colErr) {
            if (isQuotaExceededError(colErr)) {
              markFirestoreQuotaPaused();
              await recoverFromFirestoreLocalCache(uid);
              failedCollections.push(colName);
              lastColErrorMsg = 'تم بلوغ الحد اليومي المجاني لقاعدة البيانات (Quota exceeded)';
              return;
            }
            const colMsg = colErr instanceof Error ? colErr.message : String(colErr ?? '');
            failedCollections.push(colName);
            lastColErrorMsg = colMsg.slice(0, 90) || 'خطأ في قراءة المجموعة';
            console.warn(`[DeltaSync:${colName}] skipped:`, colErr);
          }
        };

        // Mobile (mobile_secondary) treats PC Relay as its sole authoritative data stream whenever Relay has data.
        // Pulling stale Firestore collections AFTER/OVER Relay previously caused Phone balances to revert to old Firestore values!
        let preMobileRelayRes: Awaited<ReturnType<typeof runRelayPullSync>> | null = null;
        const skipFirestoreBecauseMobileRelayIsAuthoritative = await (async () => {
          if (deviceRole !== 'mobile_secondary') return false;
          preMobileRelayRes = await runRelayPullSync(uid, {
            notifyOnUpdate: false,
            forceSnapshot: Boolean(options?.force),
          });
          if (!preMobileRelayRes?.ok || !preMobileRelayRes?.peerSummary?.hasBusinessData) {
            return false;
          }
          // On explicit manual full sync, if checksum still differs from Relay AND Firestore isn't quota-paused, allow Firestore fallback check
          const remoteRelayChk = preMobileRelayRes.peerSummary?.balanceChecksum || '';
          const snapAfterRelay = readEmbeddedWorkspaceData(uid);
          const chkAfterRelay = computeBalanceChecksum(
            snapAfterRelay.accounts,
            snapAfterRelay.parties,
            snapAfterRelay.invoices,
            snapAfterRelay.vouchers,
            normalizeWorkspaceSettings(snapAfterRelay.settings || null, uid)
          );
          // Never skip Firestore if:
          // - user explicitly triggered manual sync and PC is not currently live on Relay
          // - Firestore count probe already detected missing accounts/parties/invoices/vouchers
          // - Relay checksum still differs from local checksum
          const pcLiveOnRelay = Boolean(preMobileRelayRes.peerSummary?.pcOnlineNow);
          if (
            !isFirestoreQuotaPaused() &&
            ((Boolean(options?.force) && !pcLiveOnRelay) ||
              mismatchedCols.size > 0 ||
              (remoteRelayChk && chkAfterRelay && remoteRelayChk !== chkAfterRelay))
          ) {
            return false;
          }
          return true;
        })();

        if (remoteChanged && !skipFirestoreBecauseMobileRelayIsAuthoritative) {
          beginEmbeddedDbBatch();
          try {
            // Wave 1: Pull ALL core financial collections in parallel before committing UI notify
            await Promise.allSettled(CORE_PRIORITY_COLS.map((c) => syncSingleCollection(c)));
            // Wave 2: Pull secondary logs/archives in parallel (skip if quota paused during Wave 1)
            if (!isFirestoreQuotaPaused() && SECONDARY_COLS.length > 0) {
              await Promise.allSettled(SECONDARY_COLS.map((c) => syncSingleCollection(c)));
            }
          } finally {
            endEmbeddedDbBatch(true);
          }
          if (fullScanFallbackCols.length > 0 && !lastShieldNote) {
            lastShieldNote = `فهرس التحديث التدريجي غير مفعّل في (${fullScanFallbackCols.join('، ')}) — تم إجراء مطابقة كاملة لضمان الدقة.`;
          }
          if (didFullReconcileThisRun && !isFirestoreQuotaPaused() && typeof window !== 'undefined') {
            try {
              window.localStorage.setItem(fullReconcileAtKey, String(Date.now()));
            } catch {
              // Ignore storage quota errors
            }
          }
        }

        if (cloudRemovedPaths.length > 0 && deviceRole === 'pc_primary') {
          pushPathsToRelay(
            uid,
            Array.from(new Set(cloudRemovedPaths)).map((p) => ({ path: p, type: 'delete' as const })),
            { force: true }
          );
        }

        if (deviceRole === 'pc_primary' && (syncUpsertedCount > 0 || cloudRemovedPaths.length > 0)) {
          relayCollectionSeedSigRef.current.clear();
        }

        // Run Relay pull AFTER Firestore reconcile on PC (or use already-completed Relay pull on Mobile).
        const initialRelayRes =
          skipFirestoreBecauseMobileRelayIsAuthoritative && preMobileRelayRes
            ? preMobileRelayRes
            : await runRelayPullSync(uid, {
                notifyOnUpdate: false,
                skipCollections: remoteDeleteChanged ? authoritativeFirestoreCols : undefined,
                forceSnapshot: deviceRole === 'mobile_secondary' && Boolean(options?.force),
              });

        const snapAfterSync = readEmbeddedWorkspaceData(uid);
        const latestInv = [...snapAfterSync.invoices].sort((a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) ||
          extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt)
        )[0];
        const latestVch = [...snapAfterSync.vouchers].sort((a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) ||
          extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt)
        )[0];
        setSyncLedgerStats({
          localAccounts: snapAfterSync.accounts.length,
          localParties: snapAfterSync.parties.length,
          localInvoices: snapAfterSync.invoices.length,
          localVouchers: snapAfterSync.vouchers.length,
          latestInvoiceNo: latestInv?.invoiceNo || '-',
          latestVoucherNo: latestVch?.voucherNo || '-',
          cloudAccounts: cloudLedgerCounts.accounts,
          cloudParties: cloudLedgerCounts.parties,
          cloudInvoices: cloudLedgerCounts.invoices,
          cloudVouchers: cloudLedgerCounts.vouchers,
          lastCheckedAt: formatSyncTimestamp(new Date()),
          appVersion: LATEST_APP_VERSION,
          missingInLocalParties,
          extraLocalParties,
          exchangeRateMismatch: exchangeRateMismatch || undefined,
        });

        // Run automatic conflict check immediately after sync converges
        let resolvedConflictsCount = 0;
        if (
          !isPhoneReadOnlyMode() &&
          activeSafetyPrefs.autoResolveNumberConflicts &&
          !resolvingConflictsRef.current
        ) {
          try {
            resolvingConflictsRef.current = true;
            const resolved = await resolveNumberConflictsInFirestore(
              snapAfterSync.invoices,
              snapAfterSync.vouchers,
              snapAfterSync.imeis,
              {
                accounts: snapAfterSync.accounts,
                parties: snapAfterSync.parties,
                products: snapAfterSync.products,
                ownerId: uid,
                operatorLabel,
                onMutationsCommitted: ({ uid: committedUid, hadDelete, confirmedCloud }) => {
                  if (hadDelete) markPendingDeleteStamp(committedUid);
                  if (confirmedCloud && canPushDirectToCloud()) {
                    pushCloudSyncStampNow(committedUid, hadDelete);
                  }
                },
              }
            );
            resolvedConflictsCount = resolved.length;
            if (resolved.length > 0) {
              setConflictEvents((prev) => [...resolved, ...prev].slice(0, 20));
            }
          } catch {
            // Defer quietly
          } finally {
            resolvingConflictsRef.current = false;
          }
        }

        const totalPushed =
          pushedLocalCount +
          relayFlushPushedCount +
          initialRelayRes.pushedCount;
        const totalPulled = syncUpsertedCount + initialRelayRes.appliedCount;

        if (!isFirestoreQuotaPaused()) {
          sessionInitialReconcileDoneRef.current = uid;
          const nowStamp = formatSyncTimestamp(new Date());
          const elapsedMs = Date.now() - startedWallMs;
          const hadPreviousError = Boolean(syncError);
          if (syncPreservedLocalCount > 0) {
            setProtectedDocsCount((prev) => prev + syncPreservedLocalCount);
          }
          if (syncAntiWipeCount > 0) {
            setAntiWipeBlockedCount((prev) => prev + syncAntiWipeCount);
          }
          if (lastShieldNote) {
            setLastGuardNotice(lastShieldNote);
            setLastGuardAt(nowStamp);
          }
          const remainingPendingAfter = getPendingCloudOpsCount(uid);
          const pendingFailReason = lastPendingFailureRef.current.reason;
          const hasPartialError =
            failedCollections.length > 0 ||
            flushTimedOut ||
            remainingPendingAfter > 0;
          const summaryParts: string[] = [];
          if (totalPushed > 0) summaryParts.push(`رفع ${totalPushed}`);
          if (totalPulled > 0) summaryParts.push(`تحديث ${totalPulled}`);
          if (syncRemovedCount > 0) summaryParts.push(`حذف ${syncRemovedCount}`);
          if (syncPreservedLocalCount > 0) summaryParts.push(`حماية ${syncPreservedLocalCount}`);
          if (resolvedConflictsCount > 0) summaryParts.push(`حل ${resolvedConflictsCount} تضارب`);
          if (remainingPendingAfter > 0) summaryParts.push(`معلّق ${remainingPendingAfter}`);
          if (flushTimedOut) summaryParts.push('تجاوز مهلة الرفع');
          if (failedCollections.length > 0) {
            summaryParts.push(`تعذر ${failedCollections.length} مجموعة`);
          }
          const failureDetail =
            failedCollections.length > 0
              ? `تعذر مزامنة (${failedCollections.join('، ')}): ${lastColErrorMsg}`
              : remainingPendingAfter > 0
              ? `بقي ${remainingPendingAfter} سجل معلّق لم يُؤكَّد رفعه للسحابة${
                  pendingFailReason ? `: ${pendingFailReason}` : ' — افتح «محاكي فحص المزامنة الشامل» لمعرفة السبب'
                }`
              : flushTimedOut
              ? 'انتهت مهلة رفع التعديلات المحلية (15 ثانية) قبل التأكيد — لم تكتمل المزامنة بالكامل.'
              : '';
          setLastSyncSummary(
            hasPartialError
              ? `مزامنة غير مكتملة: ${summaryParts.join(' · ')}`
              : summaryParts.length > 0
              ? `آخر فحص: ${summaryParts.join(' · ')} سجل`
              : `تطابق كامل ✓ (${nowStamp.slice(11, 19)})`
          );

          try {
            window.localStorage.setItem(getLastSyncRunStorageKey(uid), String(Date.now()));
          } catch {
            // Ignore storage errors
          }

          if (hasPartialError) {
            setSyncError(failureDetail || `تعذرت مزامنة ${failedCollections.length} مجموعة`);
          } else {
            recordSyncSuccess(elapsedMs, {
              notify: false,
              pushedCount: totalPushed,
            });
          }
          if (
            options?.force ||
            totalPushed > 0 ||
            hasPartialError ||
            elapsedMs >= 4000 ||
            hadPreviousError
          ) {
            emitComputerSyncOutcome({
              ok: !hasPartialError,
              errorReason: hasPartialError ? failureDetail : undefined,
              pushedCount: totalPushed,
              pulledCount: totalPulled,
              conflictsResolved: resolvedConflictsCount,
              summaryOverride: initialRelayRes.peerSummary,
              notifyToast: Boolean(options?.force || hasPartialError || hadPreviousError || resolvedConflictsCount > 0),
            });
          }
          broadcastCrossTabSyncSignal(uid, 'sync_complete');
          // CRITICAL: never advance persisted sync stamps when any collection failed or timed out,
          // otherwise the next sync assumes Mobile/PC is already up-to-date and permanently misses records!
          if (failedCollections.length === 0 && !flushTimedOut) {
            const nextSyncStamp = remoteStamp || nowStamp;
            lastRemoteSettingsStampRef.current = nextSyncStamp;
            try {
              window.localStorage.setItem(syncStampStorageKey, nextSyncStamp);
              window.localStorage.setItem(epochStorageKey, SYNC_RECONCILE_EPOCH);
            } catch {
              // Ignore storage quota errors
            }
            if (remoteDeleteStamp) {
              lastRemoteDeleteStampRef.current = remoteDeleteStamp;
              try {
                window.localStorage.setItem(deleteStampStorageKey, remoteDeleteStamp);
              } catch {
                // Ignore storage quota errors
              }
            }
          }
          // If we pushed local offline edits or deletions, bump lastCloudSyncAt so other devices wake up instantaneously
          const pendingDelStamp = hasPendingDeleteStamp(uid);
          if (pushedLocalCount > 0 || pendingDelStamp) {
            const pushedStamp = makePreciseCloudStamp(pendingDelStamp, uid);
            lastSelfCloudStampByUid.set(uid, pushedStamp);
            const stamped = await writeSettingsCloudStampSafe(uid, pushedStamp);
            if (stamped) {
              lastRemoteSettingsStampRef.current = pushedStamp;
              const pushedDelTok = extractDeleteTokenFromStamp(pushedStamp);
              if (pushedDelTok) {
                lastRemoteDeleteStampRef.current = pushedDelTok;
              }
              try {
                window.localStorage.setItem(syncStampStorageKey, pushedStamp);
                if (pushedDelTok) {
                  window.localStorage.setItem(deleteStampStorageKey, pushedDelTok);
                }
              } catch {
                // Ignore
              }
            }
          }
        } else {
          setRelayConnected(initialRelayRes.ok);
          if (initialRelayRes.ok) {
            recordSyncSuccess(Date.now() - startedWallMs, {
              notify: false,
              pushedCount: totalPushed,
            });
            setSyncError(null);
            setLastSyncSummary(
              'تمت المزامنة عبر الخادم المباشر ⚡ — Firestore متوقف مؤقتاً بسبب الحصة اليومية'
            );
          }
          if (options?.force) {
            const quotaMsg =
              'تم إيقاف المزامنة السحابية مؤقتاً بسبب بلوغ الحد اليومي (Firestore Quota) وتعذر الوصول للخادم المباشر.';
            emitComputerSyncOutcome({
              ok: initialRelayRes.ok,
              errorReason: initialRelayRes.ok
                ? undefined
                : initialRelayRes.error
                ? `${quotaMsg} (${initialRelayRes.error})`
                : quotaMsg,
              pushedCount: totalPushed,
              pulledCount: totalPulled,
              conflictsResolved: resolvedConflictsCount,
              summaryOverride: initialRelayRes.peerSummary,
              notifyToast: true,
            });
          }
        }
      } catch (err) {
        if (isQuotaExceededError(err)) {
          markFirestoreQuotaPaused();
          await recoverFromFirestoreLocalCache(uid);
          const relayRes = await runRelayPullSync(uid, { notifyOnUpdate: false });
          setRelayConnected(relayRes.ok);
          if (relayRes.ok) {
            recordSyncSuccess(Date.now() - startedWallMs, {
              notify: false,
              pushedCount: relayRes.pushedCount,
            });
          }
          if (options?.force) {
            emitComputerSyncOutcome({
              ok: relayRes.ok,
              errorReason: relayRes.error,
              pushedCount: relayRes.pushedCount,
              pulledCount: relayRes.appliedCount,
              summaryOverride: relayRes.peerSummary,
              notifyToast: true,
            });
          }
        } else {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          const relayRes = await runRelayPullSync(uid, { notifyOnUpdate: false });
          if (deviceRole === 'mobile_secondary' && relayRes.ok) {
            setSyncError(null);
            recordSyncSuccess(relayRes.appliedCount);
            if (options?.force) {
              emitComputerSyncOutcome({
                ok: true,
                pushedCount: relayRes.pushedCount,
                pulledCount: relayRes.appliedCount,
                summaryOverride: relayRes.peerSummary,
                notifyToast: true,
              });
            }
          } else if (relayRes.ok && options?.force) {
            emitComputerSyncOutcome({
              ok: false,
              errorReason: `تعذر إتمام مزامنة Firestore (${msg.slice(0, 75) || 'انقطاع مؤقت'}) — تم استخدام قناة الترحيل المؤقتة فقط وقد لا تظهر جميع الفواتير والسندات.`,
              pushedCount: relayRes.pushedCount,
              pulledCount: relayRes.appliedCount,
              summaryOverride: relayRes.peerSummary,
              notifyToast: true,
            });
          } else {
            recordSyncFailure(
              `تعذر إتمام المزامنة السحابية (${msg.slice(0, 75) || 'انقطاع مؤقت في الاتصال'}). بياناتك محفوظة محلياً وسيتم إعادة المحاولة تلقائياً.`
            );
          }
        }
      } finally {
        deltaSyncRunningRef.current = false;
        manualSyncInFlight = false;
        setSyncingNow(false);
        setSyncStartedAt(null);
        setLoading(false);
        const remainingPending = getPendingCloudOpsCount(uid);
        setPendingSyncCount(remainingPending);
        setHasPendingWrites(remainingPending > 0);
        if (remainingPending === 0) {
          pendingRetryAttemptRef.current = 0;
        }
        if (pendingResyncRef.current.requested) {
          const queuedForce = pendingResyncRef.current.force;
          pendingResyncRef.current = { requested: false, force: false };
          window.setTimeout(() => {
            void runDeltaSync({ force: queuedForce, allowQuotaRetry: false });
          }, 160);
        }
      }
    },
    [
      uid,
      isCloudAuthenticated,
      deviceRole,
      safetyPrefs.autoResolveNumberConflicts,
      flushPendingLocalQueueToCloud,
      recoverFromFirestoreLocalCache,
      runRelayPullSync,
      recordSyncSuccess,
      recordSyncFailure,
      emitComputerSyncOutcome,
      syncError,
    ]
  );

  // Manual Sync Only: automatic startup sync disabled — sync runs strictly when pressing the Sync button.
  useEffect(() => {
    // intentionally no-op to prevent automatic background sync on launch
  }, [uid, isCloudAuthenticated, deviceRole]);

  // Cloud-Only Mode: removed heavy secondary AMH_Local_UI_Mirror_v1 serialization to eliminate UI lag.

  const activeSettings: WorkspaceSettings = settings ?? {
    ownerId: uid ?? '',
    ...DEFAULT_SETTINGS,
  };

  // Sync global pinned transaction date whenever settings loads from Firestore / Desktop DB
  useEffect(() => {
    if (!settings) return;
    if (
      typeof settings.pinnedDateEnabled === 'boolean' ||
      (typeof settings.pinnedDate === 'string' && settings.pinnedDate.length > 0)
    ) {
      savePinnedTransactionDateState({
        enabled: Boolean(settings.pinnedDateEnabled),
        date:
          typeof settings.pinnedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(settings.pinnedDate)
            ? settings.pinnedDate
            : realTodayISO(),
      });
    }
  }, [settings]);

  // Helper to find an account by code
  const findAccountByCode = useCallback(
    (code: string) => accounts.find((a) => a.code === code),
    [accounts]
  );

  // Auto-ensure standard cashboxes (1101 الصندوق + 1104..1109 wallets/exchanges) exist for existing workspaces
  const cashboxMigrationUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (isPhoneReadOnlyMode() || deviceRole !== 'pc_primary') return;
    if (!uid || !isCloudAuthenticated || accounts.length === 0) return;
    const cloudOrLocalReady =
      cloudReceivedRef.current.has('accounts') || isFirestoreQuotaPaused() || isEmbeddedLocalModeActive();
    if (!cloudOrLocalReady) return;
    if (cashboxMigrationUidRef.current === uid) return;

    const existingByCode = new Map(accounts.map((a) => [a.code, a]));
    const batch = writeBatch(db);
    const now = serverTimestamp();
    let hasWrites = false;

    const acc1101 = existingByCode.get('1101');
    if (acc1101 && acc1101.name === 'الصندوق الرئيسي') {
      batch.update(doc(db, 'accounts', acc1101.id), {
        name: 'الصندوق',
        updatedAt: now,
      });
      hasWrites = true;
    }

    const acc1102 = existingByCode.get('1102');
    if (acc1102) {
      if (acc1101 && Math.abs(Number(acc1102.balance) || 0) > 0.001) {
        batch.update(doc(db, 'accounts', acc1101.id), {
          name: 'الصندوق',
          balance: Number(((Number(acc1101.balance) || 0) + (Number(acc1102.balance) || 0)).toFixed(2)),
          updatedAt: now,
        });
      }
      batch.delete(doc(db, 'accounts', acc1102.id));
      hasWrites = true;
    }

    const acc1103 = existingByCode.get('1103');
    if (acc1103 && isLegacyBankAccountName(acc1103.name)) {
      batch.update(doc(db, 'accounts', acc1103.id), {
        name: 'الذيب للصرافة',
        updatedAt: now,
      });
      hasWrites = true;
    }

    const acc1105 = existingByCode.get('1105');
    if (acc1105 && acc1105.name === 'جوالي') {
      batch.update(doc(db, 'accounts', acc1105.id), {
        name: 'تاجر جوالي',
        updatedAt: now,
      });
      hasWrites = true;
    }

    const { missing } = computeMissingChartAccounts({
      existingAccounts: accounts,
      vouchers,
      parties,
      settings: activeSettings,
    });

    for (const spec of missing) {
      if (spec.code === '1102') continue;
      const id = `acc_${uid.slice(0, 6)}_${spec.code}`;
      batch.set(doc(db, 'accounts', id), {
        ownerId: uid,
        code: spec.code,
        name: spec.name,
        parentCode: spec.parentCode,
        type: spec.type,
        isGroup: spec.isGroup,
        currency: spec.currency,
        balance: spec.initialBalance,
        createdAt: now,
        updatedAt: now,
      });
      hasWrites = true;
    }

    cashboxMigrationUidRef.current = uid;
    if (hasWrites) {
      void batch.commit().catch((err) => {
        console.warn('[Cashboxes] Auto-provision skipped:', err);
      });
    }
  }, [uid, isCloudAuthenticated, accounts, vouchers, parties, activeSettings]);

  // Idempotent auto-repair: move any misposted credit return OR pure-credit (paid=0) invoice cashbox lines
  // back out of cashboxes (1101..1110) into Receivables (1201/1202) or Payables (2101), and restore
  // credit return paidAmount=0 / remainingAmount=total + exact cashbox/party balance deltas.
  const repairedCreditDocsOwnerRef = useRef<string | null>(null);
  const repairedCreditDocsIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (isPhoneReadOnlyMode() || deviceRole !== 'pc_primary') return;
    if (!uid || !isCloudAuthenticated) return;
    if (repairedCreditDocsOwnerRef.current !== uid) {
      repairedCreditDocsOwnerRef.current = uid;
      repairedCreditDocsIdsRef.current.clear();
    }
    if (invoices.length === 0 || vouchers.length === 0 || accounts.length === 0) return;
    const ready =
      (cloudReceivedRef.current.has('invoices') &&
        cloudReceivedRef.current.has('vouchers') &&
        cloudReceivedRef.current.has('accounts')) ||
      isFirestoreQuotaPaused() ||
      isEmbeddedLocalModeActive();
    if (!ready) return;

    try {
      const nonCashCreditInvoices = invoices.filter(
        (inv) =>
          (isCreditReturnInvoice(inv) || isPureCreditInvoiceZeroPaid(inv)) &&
          !repairedCreditDocsIdsRef.current.has(inv.id)
      );
      if (nonCashCreditInvoices.length === 0) return;

      const accountByCode = new Map<string, Account>();
      for (const a of accounts) {
        if (a.code) accountByCode.set(a.code, a);
      }
      const partyById = new Map<string, Party>();
      for (const p of parties) {
        if (p.id) partyById.set(p.id, p);
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const accountDeltas = new Map<string, number>();
      const partyDeltas = new Map<string, number>();
      let hasRepairs = false;

      const addAccDelta = (code: string, delta: number) => {
        if (!code || Math.abs(delta) < 0.005) return;
        accountDeltas.set(code, Number(((accountDeltas.get(code) || 0) + delta).toFixed(2)));
      };
      const addPartyDelta = (partyId: string, delta: number) => {
        if (!partyId || Math.abs(delta) < 0.005) return;
        partyDeltas.set(partyId, Number(((partyDeltas.get(partyId) || 0) + delta).toFixed(2)));
      };

      const touchedVoucherIds = new Set<string>();

      for (const inv of nonCashCreditInvoices) {
        repairedCreditDocsIdsRef.current.add(inv.id);
        const total = Math.max(0, Number(inv.total) || 0);
        const oldPaid = Math.max(0, Number(inv.paidAmount) || 0);
        const oldRem =
          inv.remainingAmount !== undefined
            ? Math.max(0, Number(inv.remainingAmount) || 0)
            : Math.max(0, Number((total - oldPaid).toFixed(2)));
        const fx = inv.exchangeRate && inv.exchangeRate > 0 ? inv.exchangeRate : 1;

        const isCreditRet = isCreditReturnInvoice(inv);
        const needsInvFix = isCreditRet && (oldPaid > 0.005 || Math.abs(oldRem - total) > 0.005);
        if (needsInvFix) {
          batch.update(doc(db, 'invoices', inv.id), {
            paidAmount: 0,
            remainingAmount: Number(total.toFixed(2)),
            updatedAt: now,
          });
          if (inv.partyId && partyById.has(inv.partyId)) {
            const oldRemBase = convertToBase(oldRem, fx);
            const newRemBase = convertToBase(total, fx);
            const diffRemBase = Number((newRemBase - oldRemBase).toFixed(2));
            if (Math.abs(diffRemBase) >= 0.005) {
              addPartyDelta(
                inv.partyId,
                inv.invoiceType === 'sale_return' ? -diffRemBase : diffRemBase
              );
            }
          }
          hasRepairs = true;
        }

        const refSet = new Set(
          [inv.id, inv.invoiceNo, inv.originalNo]
            .map((s) => String(s || '').trim())
            .filter(Boolean)
        );
        const isSaleSide = inv.invoiceType === 'sale' || inv.invoiceType === 'sale_return';
        const targetCode = isSaleSide
          ? inv.paymentMethod === 'installment'
            ? '1202'
            : '1201'
          : '2101';
        const targetName =
          targetCode === '1202'
            ? 'ذمم عقود التقسيط'
            : targetCode === '1201'
            ? 'ذمم العملاء (المدينون)'
            : 'ذمم الموردين (الدائنون)';
        const targetIsDebitNormal = targetCode !== '2101';

        for (const v of vouchers) {
          if (!v || v.status === 'reversed' || v.sourceModule !== 'invoice') continue;
          if (touchedVoucherIds.has(v.id)) continue;
          if (!refSet.has(String(v.sourceRef || '').trim())) continue;
          const lines = Array.isArray(v.lines) ? v.lines.filter(Boolean) : [];
          let changedVoucher = false;

          const nextLines = lines.map((line) => {
            const cleanCode = String(line.accountCode || '').trim();
            if (!isAnyCashboxAccountCode(cleanCode)) {
              return sanitizePlainValueForCloud(line) as VoucherLine;
            }
            const d = Number(line.debit) || 0;
            const c = Number(line.credit) || 0;
            if (d === 0 && c === 0) {
              return sanitizePlainValueForCloud(line) as VoucherLine;
            }

            changedVoucher = true;
            const cashDelta = -(d - c);
            const mappedCashCode =
              cleanCode === '1102' && !accountByCode.has('1102') ? '1101' : cleanCode;
            addAccDelta(mappedCashCode, cashDelta);

            const targetDelta = targetIsDebitNormal ? d - c : c - d;
            addAccDelta(targetCode, targetDelta);

            const cleanedLine: VoucherLine = {
              accountCode: targetCode,
              accountName: accountByCode.get(targetCode)?.name || targetName,
              debit: d,
              credit: c,
              memo:
                inv.invoiceType === 'sale_return'
                  ? `تخفيض مديونية مرتجع ${inv.partyName || inv.invoiceNo}`
                  : inv.invoiceType === 'sale'
                  ? `رصيد آجل ${inv.partyName || inv.invoiceNo}`
                  : inv.invoiceType === 'purchase'
                  ? `مستحق للمورد ${inv.partyName || inv.invoiceNo}`
                  : `مرتجع مشتريات ${inv.invoiceNo}`,
            };
            return cleanedLine;
          });

          if (changedVoucher) {
            touchedVoucherIds.add(v.id);
            batch.update(doc(db, 'vouchers', v.id), {
              lines: nextLines,
              updatedAt: now,
            });
            hasRepairs = true;
          }
        }
      }

      if (!hasRepairs) return;

      for (const [code, delta] of accountDeltas.entries()) {
        const acc = accountByCode.get(code);
        if (acc && Math.abs(delta) >= 0.005) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }
      for (const [pId, delta] of partyDeltas.entries()) {
        const p = partyById.get(pId);
        if (p && Math.abs(delta) >= 0.005) {
          batch.update(doc(db, 'parties', p.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      void batch.commit().catch((err) => {
        console.warn('[CreditReturns] Auto-repair skipped:', err);
      });
    } catch (err) {
      console.warn('[CreditReturns] Auto-repair guarded error:', err);
    }
  }, [uid, isCloudAuthenticated, invoices, vouchers, accounts, parties]);

  // One-time setup: configure Manager PIN (7744) + Employee Omar (1234, all permissions except delete, profits, settings)
  const staffOmarSetupUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (isPhoneReadOnlyMode() || deviceRole !== 'pc_primary') return;
    if (!uid || !isCloudAuthenticated || !settings) return;
    if (!cloudReceivedRef.current.has('settings')) return;
    if (isFirestoreQuotaPaused()) return;
    if (staffOmarSetupUidRef.current === uid) return;

    const migrationKey = `amh_staff_omar_setup_v1_${uid}`;
    const alreadyMigrated =
      typeof window !== 'undefined' && window.localStorage.getItem(migrationKey) === '1';
    const existingList = normalizeStaffAccounts(settings.staffAccounts);
    const hasOmarWithPin = existingList.some(
      (a) =>
        a.role === 'employee' &&
        (a.id === 'staff_emp_omar' || String(a?.name || '').trim() === 'عمر') &&
        Boolean(a.passwordHash)
    );
    const mgrHasPin = existingList.some((a) => a.role === 'manager' && Boolean(a.passwordHash));

    staffOmarSetupUidRef.current = uid;
    if (alreadyMigrated && hasOmarWithPin && mgrHasPin) return;

    void buildConfiguredManagerAndOmarAccounts(settings.staffAccounts).then((configured) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(migrationKey, '1');
        } catch {
          // Ignore storage error
        }
      }
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              staffLoginEnabled: true,
              staffAccounts: configured,
            }
          : prev
      );
      void setDoc(
        doc(db, 'settings', uid),
        {
          ownerId: uid,
          staffLoginEnabled: true,
          staffAccounts: configured,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch((err) => {
        console.warn('[StaffSetup] Omar/Manager PIN setup deferred:', err);
      });
    });
  }, [uid, isCloudAuthenticated, settings]);

  // Fire-and-forget Audit Log writer for accountability & security monitoring
  const recordAuditLog = useCallback(
    (
      action: AuditActionType,
      moduleName: string,
      summary: string,
      docRef = ''
    ) => {
      if (!uid) return;
      const logId = makeId('aud');
      const nowDate = new Date();
      const timeStr = `${String(nowDate.getHours()).padStart(2, '0')}:${String(
        nowDate.getMinutes()
      ).padStart(2, '0')}:${String(nowDate.getSeconds()).padStart(2, '0')}`;
      const now = serverTimestamp();
      void setDoc(doc(db, 'auditLogs', logId), {
        ownerId: uid,
        action,
        module: clampStr(moduleName, 80),
        docRef: clampStr(docRef, 80),
        summary: clampStr(summary, 350),
        actorName: action === 'update' && isPhoneOperator ? editOperatorLabel : operatorLabel,
        actorRole: activeOperatorRole,
        date: todayISO(),
        time: timeStr,
        createdAt: now,
        updatedAt: now,
      }).catch(() => {
        // Non-blocking audit log write
      });
    },
    [uid, operatorLabel, editOperatorLabel, isPhoneOperator, activeOperatorRole]
  );

  // Reusable: Manager-only COMPLETE transfer of all invoices, vouchers, repairs, installments, quotations & balances from source party to target Party
  const transferInvoicesToParty = useCallback(
    async (params: {
      sourcePartyId?: string;
      sourcePartyName?: string;
      targetPartyId: string;
      deleteSourceAfter?: boolean;
    }): Promise<{
      ok: boolean;
      movedCount: number;
      movedCounts?: {
        invoices: number;
        vouchers: number;
        repairs: number;
        installments: number;
        quotations: number;
      };
      sourceDeleted?: boolean;
      message: string;
    }> => {
      if (!uid) {
        return { ok: false, movedCount: 0, message: 'يرجى تسجيل الدخول أولاً.' };
      }
      if (activeOperatorRole !== 'manager') {
        return {
          ok: false,
          movedCount: 0,
          message: 'عذراً — نقل الفواتير والأسناد بين الحسابات صلاحية حصرية للمدير فقط.',
        };
      }
      const targetParty = parties.find((p) => p.id === params.targetPartyId);
      if (!targetParty) {
        return { ok: false, movedCount: 0, message: 'الحساب الهدف غير موجود.' };
      }
      const normalizeArabicPartyName = (raw?: string): string =>
        String(raw || '')
          .trim()
          .toLowerCase()
          .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/ى/g, 'ي')
          .replace(/\s+/g, ' ');

      const srcId = String(params.sourcePartyId || '').trim();
      const normSrcName = normalizeArabicPartyName(params.sourcePartyName);
      const normTargetName = normalizeArabicPartyName(targetParty.name);
      if (!srcId && !normSrcName) {
        return { ok: false, movedCount: 0, message: 'يرجى تحديد الحساب أو الاسم المنقول منه.' };
      }
      if (srcId && srcId === targetParty.id) {
        return { ok: false, movedCount: 0, message: 'لا يمكن النقل من الحساب إلى نفسه.' };
      }

      const sourceParties = parties.filter((p) => {
        if (!p || p.id === targetParty.id) return false;
        if (srcId && p.id === srcId) return true;
        if (normSrcName && normalizeArabicPartyName(p.name) === normSrcName) return true;
        return false;
      });
      const sourcePartyIdsSet = new Set<string>(sourceParties.map((p) => p.id));
      if (srcId && srcId !== targetParty.id) {
        sourcePartyIdsSet.add(srcId);
      }
      const sourcePartyObj =
        (srcId ? sourceParties.find((p) => p.id === srcId) : undefined) || sourceParties[0];
      const sourcePhones = new Set(
        sourceParties
          .map((p) => String(p.phone || '').replace(/\D/g, ''))
          .filter((ph) => ph.length >= 6)
      );
      const sourceNames = new Set(
        [normSrcName, ...sourceParties.map((p) => normalizeArabicPartyName(p.name))].filter(Boolean)
      );
      const matchesSourceIdentity = (pid?: string, name?: string, phone?: string): boolean => {
        const cleanPid = String(pid || '').trim();
        if (cleanPid === targetParty.id) return false;
        if (cleanPid && sourcePartyIdsSet.has(cleanPid)) return true;
        const cleanName = normalizeArabicPartyName(name);
        if (cleanName && sourceNames.has(cleanName)) return true;
        const cleanPh = String(phone || '').replace(/\D/g, '');
        if (cleanPh.length >= 6 && sourcePhones.has(cleanPh)) return true;
        return false;
      };

      const matchingInvoices = invoices.filter((inv) => {
        if (!inv) return false;
        const invPid = String(inv.partyId || '').trim();
        const invNormName = normalizeArabicPartyName(inv.partyName);
        if (invPid === targetParty.id && invNormName === normTargetName) return false;
        if (invPid && invPid === targetParty.id) return false;
        return matchesSourceIdentity(inv.partyId, inv.partyName, inv.partyPhone);
      });

      const movedRefs = new Set<string>();
      for (const inv of matchingInvoices) {
        if (inv.id) movedRefs.add(String(inv.id).trim());
        if (inv.invoiceNo) movedRefs.add(String(inv.invoiceNo).trim());
        if (inv.originalNo) movedRefs.add(String(inv.originalNo).trim());
      }

      // Match ALL linked vouchers: auto invoice vouchers + manual receipt/payment/journal vouchers
      const matchingVouchers = vouchers.filter((v) => {
        if (!v) return false;
        if (v.sourceModule === 'invoice') {
          const ref = String(v.sourceRef || '').trim();
          if (ref && movedRefs.has(ref)) return true;
        }
        const vRec = v as unknown as { partyId?: string };
        if (matchesSourceIdentity(vRec.partyId, v.partyName, v.partyPhone)) return true;
        if (
          Array.isArray(v.lines) &&
          v.lines.some((l) => l && matchesSourceIdentity(l.partyId, l.partyName))
        ) {
          return true;
        }
        return false;
      });

      const matchingRepairs = repairs.filter(
        (r) => r && matchesSourceIdentity(r.customerId, r.customerName, r.customerPhone)
      );
      const matchingInstallments = installments.filter(
        (c) => c && matchesSourceIdentity(c.customerId, c.customerName, c.customerPhone)
      );
      const matchingQuotations = quotations.filter(
        (q) => q && matchesSourceIdentity(q.partyId, q.partyName, q.partyPhone)
      );

      const totalSourceRecords =
        matchingInvoices.length +
        matchingVouchers.length +
        matchingRepairs.length +
        matchingInstallments.length +
        matchingQuotations.length;
      const hasSourceBalance = sourceParties.some(
        (p) =>
          Math.abs(Number(p.balance) || 0) >= 0.005 ||
          Math.abs(Number(p.openingBalances?.YER) || 0) >= 0.005 ||
          Math.abs(Number(p.openingBalances?.SAR) || 0) >= 0.005 ||
          Math.abs(Number(p.openingBalances?.USD) || 0) >= 0.005
      );

      if (totalSourceRecords === 0 && !hasSourceBalance && !(params.deleteSourceAfter && sourceParties.length > 0)) {
        return {
          ok: true,
          movedCount: 0,
          movedCounts: { invoices: 0, vouchers: 0, repairs: 0, installments: 0, quotations: 0 },
          sourceDeleted: false,
          message: `لا توجد حركات أو فواتير أو أسناد باسم «${params.sourcePartyName || srcId}» لنقلها.`,
        };
      }

      const computeInvNetPartyDelta = (inv: Invoice): number => {
        if (inv.status === 'cancelled') return 0;
        const fx = inv.exchangeRate && inv.exchangeRate > 0 ? inv.exchangeRate : 1;
        const totalBase = convertToBase(Number(inv.total) || 0, fx);
        const paidBase = convertToBase(Number(inv.paidAmount) || 0, fx);
        if (inv.invoiceType === 'sale') return Number((totalBase - paidBase).toFixed(2));
        if (inv.invoiceType === 'sale_return') {
          return Number((-totalBase + (isCreditReturnInvoice(inv) ? 0 : paidBase)).toFixed(2));
        }
        if (inv.invoiceType === 'purchase') return Number((-totalBase + paidBase).toFixed(2));
        if (inv.invoiceType === 'purchase_return') {
          return Number((totalBase - (isCreditReturnInvoice(inv) ? 0 : paidBase)).toFixed(2));
        }
        return 0;
      };

      const computeManualVoucherDelta = (v: Voucher): number => {
        if (v.sourceModule === 'invoice') return 0;
        const linesWithParty = (v.lines || []).filter((l) =>
          matchesSourceIdentity(l?.partyId, l?.partyName)
        );
        if (linesWithParty.length > 0) {
          return Number(
            linesWithParty
              .reduce((s, l) => s + ((Number(l.debit) || 0) - (Number(l.credit) || 0)), 0)
              .toFixed(2)
          );
        }
        if (v.voucherType === 'receipt' || v.voucherType === 'payment') {
          const totalDebitBase = Number(
            (v.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
          );
          return v.voucherType === 'receipt' ? -totalDebitBase : totalDebitBase;
        }
        return 0;
      };

      const ops: Array<(batch: ReturnType<typeof rawWriteBatch>) => void> = [];
      const now = serverTimestamp();
      const targetNameClean = clampStr(targetParty.name, 120);
      const targetPhoneClean = clampStr(targetParty.phone || '', 40);

      // 1) Move all invoices
      const partyDeltaById = new Map<string, number>();
      let orphanTransferDelta = 0;
      for (const inv of matchingInvoices) {
        const oldPid = String(inv.partyId || '').trim();
        const coveredBySourceDoc = oldPid ? sourcePartyIdsSet.has(oldPid) : sourceParties.length > 0;
        if (!coveredBySourceDoc) {
          const delta = computeInvNetPartyDelta(inv);
          orphanTransferDelta += delta;
          if (oldPid && oldPid !== targetParty.id && Math.abs(delta) >= 0.005) {
            partyDeltaById.set(oldPid, (partyDeltaById.get(oldPid) || 0) - delta);
          }
        }
        const nextPhone = clampStr(targetParty.phone || inv.partyPhone || '', 40);
        ops.push((b) =>
          b.update(doc(db, 'invoices', inv.id), {
            partyId: targetParty.id,
            partyName: targetNameClean,
            ...(nextPhone ? { partyPhone: nextPhone } : {}),
            updatedAt: now,
          })
        );
      }

      // 2) Move ALL linked vouchers (auto + manual) and rewrite matching voucher lines
      for (const v of matchingVouchers) {
        const vRec = v as unknown as { partyId?: string };
        const oldVpid = String(vRec.partyId || '').trim();
        const coveredBySourceDoc = oldVpid ? sourcePartyIdsSet.has(oldVpid) : sourceParties.length > 0;
        if (!coveredBySourceDoc) {
          orphanTransferDelta += computeManualVoucherDelta(v);
        }
        const nextVchLines = Array.isArray(v.lines)
          ? v.lines.map((l) => {
              const cleanLine = sanitizePlainValueForCloud(l) as VoucherLine;
              const lineMatchesSource =
                (v.sourceModule === 'invoice' &&
                  (cleanLine.partyId ||
                    cleanLine.partyName ||
                    cleanLine.accountCode === '1201' ||
                    cleanLine.accountCode === '2101')) ||
                matchesSourceIdentity(cleanLine.partyId, cleanLine.partyName);
              if (lineMatchesSource) {
                return {
                  ...cleanLine,
                  partyId: targetParty.id,
                  partyName: targetNameClean,
                };
              }
              return cleanLine;
            })
          : [];
        const topMatches =
          v.sourceModule === 'invoice' || matchesSourceIdentity(vRec.partyId, v.partyName, v.partyPhone);
        const vPatch: Record<string, unknown> = {
          lines: nextVchLines,
          updatedAt: now,
        };
        if (topMatches) {
          vPatch.partyId = targetParty.id;
          vPatch.partyName = targetNameClean;
          if (targetPhoneClean) vPatch.partyPhone = targetPhoneClean;
        }
        ops.push((b) => b.update(doc(db, 'vouchers', v.id), vPatch));
      }

      // 3) Move repair cards
      for (const r of matchingRepairs) {
        const nextPhone = clampStr(targetParty.phone || r.customerPhone || '', 40);
        ops.push((b) =>
          b.update(doc(db, 'repairs', r.id), {
            customerId: targetParty.id,
            customerName: targetNameClean,
            ...(nextPhone ? { customerPhone: nextPhone } : {}),
            updatedAt: now,
          })
        );
      }

      // 4) Move installment contracts
      for (const c of matchingInstallments) {
        const nextPhone = clampStr(targetParty.phone || c.customerPhone || '', 40);
        ops.push((b) =>
          b.update(doc(db, 'installments', c.id), {
            customerId: targetParty.id,
            customerName: targetNameClean,
            ...(nextPhone ? { customerPhone: nextPhone } : {}),
            updatedAt: now,
          })
        );
      }

      // 5) Move quotations
      for (const q of matchingQuotations) {
        const nextPhone = clampStr(targetParty.phone || q.partyPhone || '', 40);
        ops.push((b) =>
          b.update(doc(db, 'quotations', q.id), {
            partyId: targetParty.id,
            partyName: targetNameClean,
            ...(nextPhone ? { partyPhone: nextPhone } : {}),
            updatedAt: now,
          })
        );
      }

      // 6) Exact balance & multi-currency openingBalances conservation
      let sourceBalanceSum = 0;
      const mergedOpening = {
        YER: Number(targetParty.openingBalances?.YER) || 0,
        SAR: Number(targetParty.openingBalances?.SAR) || 0,
        USD: Number(targetParty.openingBalances?.USD) || 0,
      };
      let openingChanged = false;
      for (const sp of sourceParties) {
        sourceBalanceSum += Number(sp.balance) || 0;
        const spOpen = sp.openingBalances;
        if (spOpen) {
          if (Number(spOpen.YER)) {
            mergedOpening.YER = Number((mergedOpening.YER + Number(spOpen.YER)).toFixed(2));
            openingChanged = true;
          }
          if (Number(spOpen.SAR)) {
            mergedOpening.SAR = Number((mergedOpening.SAR + Number(spOpen.SAR)).toFixed(2));
            openingChanged = true;
          }
          if (Number(spOpen.USD)) {
            mergedOpening.USD = Number((mergedOpening.USD + Number(spOpen.USD)).toFixed(2));
            openingChanged = true;
          }
        }
        ops.push((b) =>
          b.update(doc(db, 'parties', sp.id), {
            balance: 0,
            openingBalances: { YER: 0, SAR: 0, USD: 0 },
            updatedAt: now,
          })
        );
      }

      for (const [oldPid, delta] of partyDeltaById.entries()) {
        if (!sourcePartyIdsSet.has(oldPid) && Math.abs(delta) >= 0.005 && parties.some((p) => p.id === oldPid)) {
          ops.push((b) =>
            b.update(doc(db, 'parties', oldPid), {
              balance: atomicIncrement(delta),
              updatedAt: now,
            })
          );
        }
      }

      const totalMovedDeltaToTarget = Number((sourceBalanceSum + orphanTransferDelta).toFixed(2));
      const targetPartyPatch: Record<string, unknown> = { updatedAt: now };
      if (Math.abs(totalMovedDeltaToTarget) >= 0.005) {
        targetPartyPatch.balance = atomicIncrement(totalMovedDeltaToTarget);
      }
      if (openingChanged) {
        targetPartyPatch.openingBalances = mergedOpening;
      }
      if (Math.abs(totalMovedDeltaToTarget) >= 0.005 || openingChanged) {
        ops.push((b) => b.update(doc(db, 'parties', targetParty.id), targetPartyPatch));
      }

      const movedCounts = {
        invoices: matchingInvoices.length,
        vouchers: matchingVouchers.length,
        repairs: matchingRepairs.length,
        installments: matchingInstallments.length,
        quotations: matchingQuotations.length,
      };
      const totalMoved =
        movedCounts.invoices +
        movedCounts.vouchers +
        movedCounts.repairs +
        movedCounts.installments +
        movedCounts.quotations;

      try {
        for (let i = 0; i < ops.length; i += 350) {
          const b = writeBatch(db);
          ops.slice(i, i + 350).forEach((apply) => apply(b));
          await b.commit();
        }

        let sourceDeleted = false;
        if (params.deleteSourceAfter && sourceParties.length > 0) {
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString().slice(0, 19).replace('T', ' ');
          const delBatch = writeBatch(db);
          for (const sp of sourceParties) {
            const trashId = `tr_party_${sp.id}`.slice(0, 120);
            const cleanedPayload = stripUndefinedDeep(sp as unknown as Record<string, unknown>) as Record<string, unknown>;
            delete cleanedPayload.createdAt;
            delete cleanedPayload.updatedAt;
            delBatch.set(doc(db, 'trashItems', trashId), {
              ownerId: uid,
              entityType: 'party',
              originalId: clampStr(sp.id, 120),
              title: clampStr(`${sp.partyType === 'supplier' ? 'مورد' : 'عميل'}: ${sp.name}`, 200),
              subtitle: clampStr(`حُذف بعد نقل كامل الحساب إلى «${targetParty.name}»`, 240),
              amountSummary: formatMoney(0, activeSettings.baseCurrency),
              deletedBy: operatorLabel,
              deletedAt: nowIso,
              expiresAtMs: nowMs + 30 * 86400 * 1000,
              payload: cleanedPayload,
              createdAt: now,
              updatedAt: now,
            });
            delBatch.delete(doc(db, 'parties', sp.id));
          }
          await delBatch.commit();
          sourceDeleted = true;
        }

        await flushEmbeddedDbPersist();

        const summaryParts: string[] = [];
        if (movedCounts.invoices > 0) summaryParts.push(`${movedCounts.invoices} فاتورة`);
        if (movedCounts.vouchers > 0) summaryParts.push(`${movedCounts.vouchers} سند`);
        if (movedCounts.repairs > 0) summaryParts.push(`${movedCounts.repairs} صيانة`);
        if (movedCounts.installments > 0) summaryParts.push(`${movedCounts.installments} تقسيط`);
        if (movedCounts.quotations > 0) summaryParts.push(`${movedCounts.quotations} عرض سعر`);
        if (sourceDeleted) summaryParts.push('وحُذف الحساب القديم');

        const summaryText = summaryParts.length > 0 ? summaryParts.join('، ') : 'الأرصدة';
        const srcBalBefore = sourceParties.reduce((s, p) => s + (Number(p.balance) || 0), 0);
        const tgtBalBefore = Number(targetParty.balance) || 0;
        const tgtBalAfter = Number((tgtBalBefore + totalMovedDeltaToTarget).toFixed(2));
        recordAuditLog(
          'update',
          'نقل الحسابات',
          formatAuditDiffSummary(
            `نقل كامل (${summaryText}) من «${params.sourcePartyName || sourcePartyObj?.name || srcId}» إلى «${targetParty.name}»`,
            [
              {
                field: 'رصيد المصدر',
                before: formatMoney(srcBalBefore, activeSettings.baseCurrency),
                after: formatMoney(0, activeSettings.baseCurrency),
              },
              {
                field: 'رصيد الهدف',
                before: formatMoney(tgtBalBefore, activeSettings.baseCurrency),
                after: formatMoney(tgtBalAfter, activeSettings.baseCurrency),
              },
              ...(sourceDeleted
                ? [{ field: 'حالة المصدر', before: 'نشط', after: 'محذوف للسلة' }]
                : []),
            ]
          ),
          targetParty.name
        );
        return {
          ok: true,
          movedCount: totalMoved,
          movedCounts,
          sourceDeleted,
          message: `تم النقل الكامل (${summaryText}) بنجاح إلى حساب «${targetParty.name}» مع الحفاظ على توازن الأرصدة.`,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `parties/${targetParty.id}/transfer_invoices`);
        return {
          ok: false,
          movedCount: 0,
          message: 'تعذر إتمام نقل الحساب — تأكد من الاتصال بالإنترنت ثم أعد المحاولة.',
        };
      }
    },
    [
      uid,
      activeOperatorRole,
      operatorLabel,
      activeSettings.baseCurrency,
      parties,
      invoices,
      vouchers,
      repairs,
      installments,
      quotations,
      recordAuditLog,
    ]
  );

  // Requested one-time automatic transfer: all invoices for "عبدالقادر الاقرعي" -> "عبدالقادر الاقرعي جديد 2026"
  const abdulqaderTransferStartedRef = useRef<string | null>(null);
  useEffect(() => {
    if (isPhoneReadOnlyMode() || deviceRole !== 'pc_primary') return;
    if (!uid || !isCloudAuthenticated || isFirestoreQuotaPaused()) return;
    if (!cloudReceivedRef.current.has('parties') || !cloudReceivedRef.current.has('invoices')) {
      return;
    }
    const migrationKey = `amh_abdulqader_2026_inv_transfer_v1_${uid}`;
    const alreadyDone =
      typeof window !== 'undefined' && window.localStorage.getItem(migrationKey) === '1';
    if (alreadyDone) return;

    const normAr = (raw?: string) =>
      String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/\s+/g, ' ');

    const targetParty =
      parties.find((p) => normAr(p.name) === normAr('عبدالقادر الاقرعي جديد 2026')) ||
      parties.find((p) => {
        const n = normAr(p.name);
        return n.includes('عبدالقادر') && n.includes('الاقرعي') && n.includes('جديد') && n.includes('2026');
      });
    if (!targetParty) return;

    const sourceParty = parties.find(
      (p) => p.id !== targetParty.id && normAr(p.name) === normAr('عبدالقادر الاقرعي')
    );

    const hasRemainingToMove = invoices.some((inv) => {
      if (!inv || inv.partyId === targetParty.id) return false;
      const invNorm = normAr(inv.partyName);
      if (invNorm === normAr(targetParty.name)) return false;
      if (sourceParty && inv.partyId === sourceParty.id) return true;
      return invNorm === normAr('عبدالقادر الاقرعي');
    });

    if (!hasRemainingToMove) {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(migrationKey, '1');
        } catch {
          // Ignore storage error
        }
      }
      return;
    }

    if (abdulqaderTransferStartedRef.current === uid) return;
    abdulqaderTransferStartedRef.current = uid;

    void transferInvoicesToParty({
      sourcePartyId: sourceParty?.id,
      sourcePartyName: sourceParty?.name || 'عبدالقادر الاقرعي',
      targetPartyId: targetParty.id,
    }).then((res) => {
      if (res.ok && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(migrationKey, '1');
        } catch {
          // Ignore storage error
        }
      } else {
        abdulqaderTransferStartedRef.current = null;
      }
    });
  }, [uid, isCloudAuthenticated, parties, invoices, transferInvoicesToParty]);

  // Soft-Delete Trash Snapshot Helper (30-Day Retention)
  const saveTrashSnapshot = useCallback(
    async (input: {
      entityType: TrashEntityType;
      originalId: string;
      title: string;
      subtitle?: string;
      amountSummary?: string;
      payload: Record<string, unknown>;
    }): Promise<void> => {
      if (!uid || !input.originalId) return;
      const trashId = `tr_${input.entityType}_${input.originalId}`.slice(0, 120);
      const nowMs = Date.now();
      const expiresAtMs = nowMs + 30 * 86400 * 1000;
      const nowIso = new Date(nowMs).toISOString().slice(0, 19).replace('T', ' ');
      const cleanedPayload = stripUndefinedDeep(input.payload) as Record<string, unknown>;
      delete cleanedPayload.createdAt;
      delete cleanedPayload.updatedAt;
      const nowStamp = serverTimestamp();
      try {
        await setDoc(doc(db, 'trashItems', trashId), {
          ownerId: uid,
          entityType: input.entityType,
          originalId: clampStr(input.originalId, 120),
          title: clampStr(input.title, 200),
          subtitle: clampStr(input.subtitle || '', 240),
          amountSummary: clampStr(input.amountSummary || '', 120),
          deletedBy: operatorLabel,
          deletedAt: nowIso,
          expiresAtMs,
          payload: cleanedPayload,
          createdAt: nowStamp,
          updatedAt: nowStamp,
        });
      } catch {
        // Non-blocking soft-delete snapshot
      }
    },
    [uid, operatorLabel, activeOperatorRole]
  );

  // Auto-prune expired Trash Bin items older than 30 days
  useEffect(() => {
    if (!uid || trashItems.length === 0) return;
    const nowMs = Date.now();
    const expired = trashItems.filter((t) => t.expiresAtMs > 0 && t.expiresAtMs < nowMs);
    if (expired.length === 0) return;
    for (const item of expired) {
      void deleteDoc(doc(db, 'trashItems', item.id)).catch(() => {
        // ignore
      });
    }
  }, [uid, trashItems]);

  // ---------------------------------------------------------------------------
  // Workspace Seeding
  // ---------------------------------------------------------------------------
  const runSeedDemo = useCallback(async () => {
    if (!uid) return;
    if (isPhoneReadOnlyMode()) {
      notifyPhoneReadOnlyBlocked();
      return;
    }
    setSeeding(true);
    try {
      await seedFullDemoWorkspace(uid, activeSettings.baseCurrency);
    } finally {
      setSeeding(false);
    }
  }, [uid, activeSettings.baseCurrency]);

  const runSeedAccountsOnly = useCallback(async () => {
    if (!uid) return;
    if (isPhoneReadOnlyMode()) {
      notifyPhoneReadOnlyBlocked();
      return;
    }
    setSeeding(true);
    try {
      await seedStandardAccounts(uid, activeSettings.baseCurrency);
    } finally {
      setSeeding(false);
    }
  }, [uid, activeSettings.baseCurrency]);

  // ---------------------------------------------------------------------------
  // Products & Inventory CRUD
  // ---------------------------------------------------------------------------
  const createProduct = useCallback(
    async (
      input: Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
    ): Promise<Product | null> => {
      if (!uid) return null;
      if (!activeLocalFirstUid) {
        activeLocalFirstUid = uid;
      }
      const id = makeId('prd');
      const nowTs = { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 };
      const payload = {
        ownerId: uid,
        sku: clampStr(input.sku || `SKU-${Date.now().toString().slice(-5)}`, 64),
        barcode: clampStr(input.barcode, 64),
        name: clampStr(toUpperEnglishProductName(input.name), 160),
        category: input.category || 'accessory',
        brand: clampStr(input.brand, 80),
        warehouse: normalizeWarehouseCode(input.warehouse),
        unit: clampStr(input.unit || 'قطعة', 32),
        supplierId: clampStr(input.supplierId, 128),
        supplierName: clampStr(input.supplierName, 120),
        requiresImei: Boolean(input.requiresImei),
        costPrice: roundExact(Math.max(0, Number(input.costPrice) || 0), 6),
        retailPrice: Math.max(0, Number(input.retailPrice) || 0),
        semiWholesalePrice: Math.max(0, Number(input.semiWholesalePrice) || 0),
        wholesalePrice: Math.max(0, Number(input.wholesalePrice) || 0),
        stockQty: Number(input.stockQty) || 0,
        minStock: Math.max(0, Number(input.minStock) || 0),
        warrantyMonths: Math.max(0, Number(input.warrantyMonths) || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'products', id), payload);
        const createdProd = {
          id,
          ...payload,
          createdAt: nowTs,
          updatedAt: nowTs,
        } as Product;
        latestProductsRef.current = [
          ...latestProductsRef.current.filter((p) => p.id !== id),
          createdProd,
        ];
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'إضافة صنف جديد',
          docRef: createdProd.sku || id,
          amount: createdProd.retailPrice,
          currency: activeSettings.baseCurrency,
          details: `الصنف: ${createdProd.name} | الكمية: ${createdProd.stockQty}`,
          recordedBy: operatorLabel,
        });
        return createdProd;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `products/${id}`);
        return null;
      }
    },
    [uid, activeSettings, operatorLabel]
  );

  const updateProduct = useCallback(
    async (id: string, patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt'>>) => {
      if (!uid) return;
      const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
      const localPatch: Partial<Product> = {};
      if (patch.sku !== undefined) {
        clean.sku = clampStr(patch.sku, 64);
        localPatch.sku = clean.sku as string;
      }
      if (patch.barcode !== undefined) {
        clean.barcode = clampStr(patch.barcode, 64);
        localPatch.barcode = clean.barcode as string;
      }
      if (patch.name !== undefined) {
        clean.name = clampStr(toUpperEnglishProductName(patch.name), 160);
        localPatch.name = clean.name as string;
      }
      if (patch.category !== undefined) {
        clean.category = patch.category;
        localPatch.category = patch.category;
      }
      if (patch.brand !== undefined) {
        clean.brand = clampStr(patch.brand, 80);
        localPatch.brand = clean.brand as string;
      }
      if (patch.warehouse !== undefined) {
        const normWh = normalizeWarehouseCode(patch.warehouse);
        clean.warehouse = normWh;
        localPatch.warehouse = normWh;
      }
      if (patch.unit !== undefined) {
        clean.unit = clampStr(patch.unit, 32);
        localPatch.unit = clean.unit as string;
      }
      if (patch.supplierId !== undefined) {
        clean.supplierId = clampStr(patch.supplierId, 128);
        localPatch.supplierId = clean.supplierId as string;
      }
      if (patch.supplierName !== undefined) {
        clean.supplierName = clampStr(patch.supplierName, 120);
        localPatch.supplierName = clean.supplierName as string;
      }
      if (patch.requiresImei !== undefined) {
        clean.requiresImei = Boolean(patch.requiresImei);
        localPatch.requiresImei = Boolean(patch.requiresImei);
      }
      if (patch.costPrice !== undefined) {
        clean.costPrice = roundExact(Math.max(0, Number(patch.costPrice) || 0), 6);
        localPatch.costPrice = clean.costPrice as number;
      }
      if (patch.retailPrice !== undefined) {
        clean.retailPrice = Math.max(0, Number(patch.retailPrice) || 0);
        localPatch.retailPrice = clean.retailPrice as number;
      }
      if (patch.semiWholesalePrice !== undefined) {
        clean.semiWholesalePrice = Math.max(0, Number(patch.semiWholesalePrice) || 0);
        localPatch.semiWholesalePrice = clean.semiWholesalePrice as number;
      }
      if (patch.wholesalePrice !== undefined) {
        clean.wholesalePrice = Math.max(0, Number(patch.wholesalePrice) || 0);
        localPatch.wholesalePrice = clean.wholesalePrice as number;
      }
      if (patch.stockQty !== undefined) {
        clean.stockQty = Number(patch.stockQty) || 0;
        localPatch.stockQty = clean.stockQty as number;
      }
      if (patch.minStock !== undefined) {
        clean.minStock = Math.max(0, Number(patch.minStock) || 0);
        localPatch.minStock = clean.minStock as number;
      }
      if (patch.warrantyMonths !== undefined) {
        clean.warrantyMonths = Math.max(0, Number(patch.warrantyMonths) || 0);
        localPatch.warrantyMonths = clean.warrantyMonths as number;
      }

      try {
        const existingProd =
          latestProductsRef.current.find((p) => p.id === id) ||
          products.find((p) => p.id === id);
        latestProductsRef.current = latestProductsRef.current.map((p) =>
          p.id === id ? { ...p, ...localPatch } : p
        );
        await updateDoc(doc(db, 'products', id), clean);
        const prodDiffs: Array<{ field: string; before: string; after: string }> = [];
        if (existingProd) {
          if (localPatch.retailPrice !== undefined && localPatch.retailPrice !== existingProd.retailPrice) {
            prodDiffs.push({
              field: 'سعر البيع',
              before: String(existingProd.retailPrice ?? 0),
              after: String(localPatch.retailPrice),
            });
          }
          if (localPatch.wholesalePrice !== undefined && localPatch.wholesalePrice !== existingProd.wholesalePrice) {
            prodDiffs.push({
              field: 'سعر الجملة',
              before: String(existingProd.wholesalePrice ?? 0),
              after: String(localPatch.wholesalePrice),
            });
          }
          if (localPatch.costPrice !== undefined && localPatch.costPrice !== existingProd.costPrice) {
            prodDiffs.push({
              field: 'سعر الشراء',
              before: String(existingProd.costPrice ?? 0),
              after: String(localPatch.costPrice),
            });
          }
          if (localPatch.stockQty !== undefined && localPatch.stockQty !== existingProd.stockQty) {
            prodDiffs.push({
              field: 'الكمية',
              before: String(existingProd.stockQty ?? 0),
              after: String(localPatch.stockQty),
            });
          }
        }
        if (prodDiffs.length > 0) {
          recordAuditLog(
            'update',
            'الأسعار والمخزون',
            formatAuditDiffSummary(
              `تعديل صنف «${localPatch.name || existingProd?.name || id}»`,
              prodDiffs
            ),
            (localPatch.sku || existingProd?.sku || id) as string
          );
        }
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'update',
          operationLabel: 'تعديل صنف',
          docRef: (localPatch.sku || existingProd?.sku || id) as string,
          amount: (localPatch.retailPrice ?? existingProd?.retailPrice) as number | undefined,
          currency: activeSettings.baseCurrency,
          details: `تعديل الصنف «${localPatch.name || existingProd?.name || id}»`,
          recordedBy: operatorLabel,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `products/${id}`);
      }
    },
    [uid, products, activeSettings, operatorLabel]
  );

  const deleteProduct = useCallback(
    async (id: string) => {
      try {
        const target =
          latestProductsRef.current.find((p) => p.id === id) ||
          products.find((p) => p.id === id);
        if (target) {
          await saveTrashSnapshot({
            entityType: 'product',
            originalId: target.id,
            title: `صنف: ${target.name}`,
            subtitle: `SKU: ${target.sku} · كمية المخزون: ${target.stockQty}`,
            amountSummary: formatMoney(target.retailPrice, activeSettings.baseCurrency),
            payload: target as unknown as Record<string, unknown>,
          });
          dispatchSupervisorWhatsAppAlert({
            settings: activeSettings,
            kind: 'delete',
            title: `حذف صنف من المخزون (${target.name})`,
            actorName: operatorLabel,
            actorRole: activeOperatorRole,
            docRef: target.sku || target.id,
            details: [
              `الصنف: ${target.name}`,
              `الكود: ${target.sku}`,
              `الكمية وقت الحذف: ${target.stockQty}`,
              `سعر التكلفة: ${target.costPrice}`,
              `سعر البيع: ${target.retailPrice}`,
            ],
          });
          mirrorOperationToSystemGroup(activeSettings, {
            action: 'delete',
            operationLabel: 'حذف صنف',
            docRef: target.sku || target.id,
            amount: target.retailPrice,
            currency: activeSettings.baseCurrency,
            details: `تم حذف الصنف «${target.name}» (الكمية: ${target.stockQty}) ونقله إلى سلة المحذوفات`,
            recordedBy: operatorLabel,
          });
        }
        latestProductsRef.current = latestProductsRef.current.filter((p) => p.id !== id);
        await deleteDoc(doc(db, 'products', id));
        await flushEmbeddedDbPersist();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `products/${id}`);
      }
    },
    [products, activeSettings, operatorLabel, activeOperatorRole, saveTrashSnapshot]
  );

  // ---------------------------------------------------------------------------
  // IMEI Records CRUD
  // ---------------------------------------------------------------------------
  const addImeiRecord = useCallback(
    async (input: {
      imei: string;
      imei2?: string;
      productId: string;
      productName: string;
      brand?: string;
      color?: string;
      storage?: string;
      supplierName?: string;
      purchaseInvoiceNo?: string;
      purchasePrice: number;
      notes?: string;
    }) => {
      if (!uid) return;
      const id = makeId('imei');
      try {
        await setDoc(doc(db, 'imeis', id), {
          ownerId: uid,
          imei: clampStr(input.imei, 40),
          imei2: clampStr(input.imei2, 40),
          productId: clampStr(input.productId, 128),
          productName: clampStr(input.productName, 160),
          brand: clampStr(input.brand, 80),
          color: clampStr(input.color, 40),
          storage: clampStr(input.storage, 40),
          status: 'in_stock',
          supplierName: clampStr(input.supplierName, 120),
          purchaseInvoiceNo: clampStr(input.purchaseInvoiceNo, 40),
          purchaseDate: todayISO(),
          purchasePrice: Math.max(0, Number(input.purchasePrice) || 0),
          customerName: '',
          saleInvoiceNo: '',
          saleDate: '',
          salePrice: 0,
          warrantyExpiry: '',
          notes: clampStr(input.notes, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `imeis/${id}`);
      }
    },
    [uid]
  );

  const updateImeiStatus = useCallback(
    async (id: string, patch: Partial<ImeiRecord>) => {
      const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (patch.status !== undefined) clean.status = patch.status;
      if (patch.notes !== undefined) clean.notes = clampStr(patch.notes, 400);
      if (patch.warrantyExpiry !== undefined) clean.warrantyExpiry = clampStr(patch.warrantyExpiry, 32);
      try {
        await updateDoc(doc(db, 'imeis', id), clean);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `imeis/${id}`);
      }
    },
    []
  );

  // ---------------------------------------------------------------------------
  // Automated Invoice Creation with Auto-Posting (Stock + IMEI + Accounting)
  // ---------------------------------------------------------------------------
  const createInvoiceWithPosting = useCallback(
    async (input: {
      invoiceType: InvoiceType;
      paymentMethod: PaymentMethod;
      partyId?: string;
      partyName: string;
      partyPhone?: string;
      partyEmail?: string;
      warehouse: WarehouseCode;
      cashbox?: CashboxType;
      paymentAccountCode?: string;
      currency?: CurrencyCode;
      exchangeRate?: number;
      items: InvoiceItem[];
      discount: number;
      taxRate: number;
      paidAmount: number;
      templateStyle?: InvoiceTemplateStyle;
      notes?: string;
      date?: string;
    }): Promise<Invoice | null> => {
      if (!uid || input.items.length === 0) return null;

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const date = normalizeIsoDate(input.date, todayISO());
      const invId = makeId('inv');
      const prefix =
        input.invoiceType === 'sale'
          ? 'INV'
          : input.invoiceType === 'purchase'
          ? 'PUR'
          : input.invoiceType === 'sale_return'
          ? 'SRT'
          : 'PRT';
      // Combine React state + live IndexedDB invoices only (skip reading other collections)
      const liveInvoices = readEmbeddedWorkspaceData(
        uid,
        new Set<EmbeddedCollectionName>(['invoices'])
      ).invoices;
      const mergedInvoices = liveInvoices.length >= invoices.length ? liveInvoices : [...invoices, ...liveInvoices];
      const invoiceNo = getNextUniqueInvoiceNo(mergedInvoices, prefix);

      const invoiceCurrency: CurrencyCode = input.currency || activeSettings.baseCurrency;
      const { rates: effectiveRates } = getEffectiveRatesForDate(activeSettings, date);
      const rawRate =
        invoiceCurrency === activeSettings.baseCurrency
          ? 1
          : Number(input.exchangeRate) > 0
          ? Number(input.exchangeRate)
          : effectiveRates[invoiceCurrency] || 1;
      const exchangeRate = Number(rawRate.toFixed(4));

      const currentProducts = latestProductsRef.current.length > 0 ? latestProductsRef.current : products;

      const MAX_INVOICE_ITEMS = 150;
      const cappedInputItems = input.items.slice(0, MAX_INVOICE_ITEMS);
      const resolveLineQty = (it: InvoiceItem): number => {
        if (it.imei && String(it.imei).trim().length >= 4) return 1;
        const n = Number(it.qty);
        return Number.isFinite(n) && n > 0 ? roundExact(Math.max(0.001, n), 4) : 1;
      };

      const subtotal = Number(
        cappedInputItems
          .reduce(
            (sum, it) =>
              sum + resolveLineQty(it) * Math.max(0, Number(it.unitPrice) || 0),
            0
          )
          .toFixed(2)
      );
      const discount = Math.min(subtotal, Math.max(0, Number(input.discount) || 0));
      const taxable = Math.max(0, Number((subtotal - discount).toFixed(2)));
      const taxRate = Math.max(0, Number(input.taxRate) || 0);
      const tax = Number(((taxable * taxRate) / 100).toFixed(2));
      const total = Number((taxable + tax).toFixed(2));
      const trimmedPartyName = String(input.partyName || '').trim().replace(/\s+/g, ' ');
      const isCashWalkInParty =
        trimmedPartyName === 'عميل نقدي' ||
        trimmedPartyName === 'مورد نقدي' ||
        (!String(input.partyId || '').trim() && !trimmedPartyName);
      const effectivePaymentMethod: PaymentMethod =
        isCashWalkInParty &&
        (input.paymentMethod === 'credit' || input.paymentMethod === 'installment')
          ? 'cash'
          : input.paymentMethod;
      const rawPaid = Math.min(total, Math.max(0, Number(input.paidAmount) || 0));
      const isReturnInv =
        input.invoiceType === 'sale_return' || input.invoiceType === 'purchase_return';
      const paidAmount =
        isCashWalkInParty &&
        (input.paymentMethod === 'credit' || input.paymentMethod === 'installment')
          ? total
          : !isCashWalkInParty &&
            (effectivePaymentMethod === 'credit' || effectivePaymentMethod === 'installment') &&
            isReturnInv
          ? 0
          : !isCashWalkInParty && effectivePaymentMethod === 'credit'
          ? rawPaid >= total
            ? 0
            : rawPaid
          : rawPaid;
      const remainingAmount = Number(Math.max(0, total - paidAmount).toFixed(2));

      // Convert invoice figures to workspace baseCurrency for balanced accounting & party ledger
      const baseTax = tax > 0 ? convertToBase(tax, exchangeRate) : 0;
      const baseTotal = convertToBase(total, exchangeRate);
      const baseTaxable = Number(Math.max(0, baseTotal - baseTax).toFixed(2));
      const basePaid = convertToBase(paidAmount, exchangeRate);
      const baseRemaining = Number(Math.max(0, baseTotal - basePaid).toFixed(2));

      const cleanItems = cappedInputItems.map((it) => {
        const safeQty = resolveLineQty(it);
        const safeUnitPrice = Math.max(0, Number(it.unitPrice) || 0);
        const prod = currentProducts.find((p) => p.id === it.productId);
        const rawCost = Math.max(0, Number(it.costPrice) || 0);
        const resolvedCostPrice = roundExact(
          rawCost > 0
            ? rawCost
            : input.invoiceType === 'sale' || input.invoiceType === 'sale_return'
            ? Math.max(0, Number(prod?.costPrice) || 0)
            : 0,
          6
        );
        return {
          productId: clampStr(it.productId, 128),
          name: clampStr(it.name, 160),
          sku: clampStr(it.sku, 64),
          qty: safeQty,
          unitPrice: safeUnitPrice,
          costPrice: resolvedCostPrice,
          imei: clampStr(it.imei, 40),
          ...(it.imeiId ? { imeiId: clampStr(it.imeiId, 128) } : {}),
          note: clampStr(it.note, 250),
          total: Number((safeQty * safeUnitPrice).toFixed(2)),
        };
      });

      const totalCostBase = Number(
        cleanItems.reduce((sum, it) => sum + Number(it.qty) * Number(it.costPrice), 0).toFixed(2)
      );

      const resolvedCashbox: CashboxType =
        input.cashbox || (effectivePaymentMethod === 'card' ? 'bank' : 'main');

      const invoicePayload = {
        ownerId: uid,
        invoiceNo,
        invoiceType: input.invoiceType,
        paymentMethod: effectivePaymentMethod,
        partyId: clampStr(input.partyId, 128),
        partyName: clampStr(input.partyName || 'عميل نقدي', 120),
        partyPhone: clampStr(input.partyPhone, 40),
        partyEmail: clampStr(input.partyEmail, 120),
        warehouse: 'main' as WarehouseCode,
        cashbox: resolvedCashbox,
        currency: invoiceCurrency,
        exchangeRate,
        exchangeRateAtTime: exchangeRate,
        exchangeRatesSnapshot: getEffectiveRates(activeSettings),
        isDeleted: false,
        items: cleanItems,
        subtotal,
        discount,
        taxRate,
        tax,
        total,
        paidAmount,
        remainingAmount,
        templateStyle: input.templateStyle || activeSettings.invoiceTemplate,
        emailSentAt: '',
        whatsappSentAt: '',
        status: 'posted' as const,
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        notes: clampStr(input.notes, 500),
        date,
        createdAt: now,
        updatedAt: now,
      };

      batch.set(doc(db, 'invoices', invId), invoicePayload);

      // 1. Update Stock Quantities (aggregated atomically via Firestore increment), Weighted Average Cost, & IMEIs
      const invoiceStockDeltaMap = new Map<string, number>();
      const invoicePurchaseAggMap = new Map<string, { qty: number; totalInInvCurrency: number }>();
      const netPurchaseFactor = subtotal > 0 ? taxable / subtotal : 1;
      for (const item of cleanItems) {
        const prod = currentProducts.find((p) => p.id === item.productId);
        if (prod) {
          const delta =
            input.invoiceType === 'sale' || input.invoiceType === 'purchase_return'
              ? -item.qty
              : item.qty;
          invoiceStockDeltaMap.set(
            prod.id,
            roundExact((invoiceStockDeltaMap.get(prod.id) || 0) + delta, 4)
          );
          if (input.invoiceType === 'purchase' && item.qty > 0) {
            const prevAgg = invoicePurchaseAggMap.get(prod.id) || {
              qty: 0,
              totalInInvCurrency: 0,
            };
            invoicePurchaseAggMap.set(prod.id, {
              qty: Number((prevAgg.qty + Number(item.qty)).toFixed(4)),
              totalInInvCurrency:
                prevAgg.totalInInvCurrency +
                Number(item.qty) * Math.max(0, Number(item.unitPrice) || 0) * netPurchaseFactor,
            });
          }
        }

        if (item.imei && item.imei.trim().length >= 4) {
          const imeiClean = item.imei.trim();
          const existingImei = imeis.find(
            (r) =>
              (r as { isDeleted?: boolean }).isDeleted !== true &&
              (r.imei === imeiClean || (item.imeiId && r.id === item.imeiId))
          );
          if (input.invoiceType === 'sale' && existingImei && existingImei.status !== 'sold') {
            const warrantyMonths = prod?.warrantyMonths ?? 12;
            batch.update(doc(db, 'imeis', existingImei.id), {
              status: 'sold',
              customerName: clampStr(input.partyName, 120),
              saleInvoiceNo: invoiceNo,
              saleDate: date,
              salePrice: convertToBase(item.unitPrice, exchangeRate),
              warrantyExpiry: addMonthsISO(date, warrantyMonths),
              updatedAt: now,
            });
          } else if (input.invoiceType === 'sale_return' && existingImei) {
            batch.update(doc(db, 'imeis', existingImei.id), {
              status: 'returned',
              notes: `مرتجع فاتورة ${invoiceNo}`,
              updatedAt: now,
            });
          } else if (
            input.invoiceType === 'purchase_return' &&
            existingImei &&
            existingImei.status === 'in_stock'
          ) {
            batch.update(doc(db, 'imeis', existingImei.id), {
              status: 'returned',
              notes: `مرتجع مشتريات ${invoiceNo}`,
              updatedAt: now,
            });
          } else if (input.invoiceType === 'purchase') {
            if (!existingImei) {
              const newImeiId = makeId('imei');
              batch.set(doc(db, 'imeis', newImeiId), {
                ownerId: uid,
                imei: clampStr(imeiClean, 40),
                imei2: '',
                productId: item.productId,
                productName: clampStr(item.name, 160),
                brand: clampStr(prod?.brand, 80),
                color: '',
                storage: '',
                status: 'in_stock',
                supplierName: clampStr(input.partyName, 120),
                purchaseInvoiceNo: invoiceNo,
                purchaseDate: date,
                purchasePrice: convertToBase(item.unitPrice * netPurchaseFactor, exchangeRate),
                customerName: '',
                saleInvoiceNo: '',
                saleDate: '',
                salePrice: 0,
                warrantyExpiry: '',
                notes: `مسجل آلياً عبر فاتورة شراء ${invoiceNo}`,
                createdAt: now,
                updatedAt: now,
              });
            } else if (existingImei.status === 'returned') {
              batch.update(doc(db, 'imeis', existingImei.id), {
                status: 'in_stock',
                supplierName: clampStr(input.partyName, 120),
                purchaseInvoiceNo: invoiceNo,
                purchaseDate: date,
                purchasePrice: convertToBase(item.unitPrice * netPurchaseFactor, exchangeRate),
                customerName: '',
                saleInvoiceNo: '',
                saleDate: '',
                salePrice: 0,
                notes: `إعادة توريد عبر فاتورة شراء ${invoiceNo}`,
                updatedAt: now,
              });
            }
          }
        }
      }

      const latestSellingPriceUpdates = new Map<
        string,
        { field: 'retailPrice' | 'semiWholesalePrice' | 'wholesalePrice'; value: number }
      >();
      if (input.invoiceType === 'sale') {
        const saleParty = input.partyId ? parties.find((p) => p.id === input.partyId) : undefined;
        const targetPriceField: 'retailPrice' | 'semiWholesalePrice' | 'wholesalePrice' =
          saleParty?.priceTier === 'wholesale'
            ? 'wholesalePrice'
            : saleParty?.priceTier === 'semi_wholesale'
            ? 'semiWholesalePrice'
            : 'retailPrice';
        for (const item of cleanItems) {
          if (!item.productId || !(Number(item.unitPrice) > 0)) continue;
          const soldUnitBase =
            invoiceCurrency === activeSettings.baseCurrency
              ? roundExact(Number(item.unitPrice), 2)
              : roundExact(convertToBaseExact(Number(item.unitPrice), exchangeRate, 4), 2);
          if (soldUnitBase > 0) {
            latestSellingPriceUpdates.set(item.productId, {
              field: targetPriceField,
              value: soldUnitBase,
            });
          }
        }
      }

      const productLocalCostMap = new Map<string, number>();
      const productLocalPriceMap = new Map<
        string,
        { field: 'retailPrice' | 'semiWholesalePrice' | 'wholesalePrice'; value: number }
      >();
      const allTouchedProdIds = new Set<string>([
        ...invoiceStockDeltaMap.keys(),
        ...latestSellingPriceUpdates.keys(),
      ]);
      for (const prodId of allTouchedProdIds) {
        const totalDelta = invoiceStockDeltaMap.get(prodId) || 0;
        const prod = currentProducts.find((p) => p.id === prodId);
        const purchaseAgg = invoicePurchaseAggMap.get(prodId);
        const totalAddedBase =
          purchaseAgg && purchaseAgg.qty > 0
            ? convertToBaseExact(purchaseAgg.totalInInvCurrency, exchangeRate, 6)
            : 0;
        const weightedAvgCost =
          purchaseAgg && prod && purchaseAgg.qty > 0 && totalAddedBase > 0
            ? computeWeightedAverageCost(
                prod.stockQty,
                prod.costPrice,
                purchaseAgg.qty,
                totalAddedBase,
                6
              )
            : undefined;
        if (weightedAvgCost !== undefined) {
          productLocalCostMap.set(prodId, weightedAvgCost);
        }
        const priceUpdate = latestSellingPriceUpdates.get(prodId);
        const existingPriceVal = prod ? Number(prod[priceUpdate?.field || 'retailPrice'] || 0) : 0;
        const hasSellingPriceChange =
          Boolean(priceUpdate && prod) &&
          Math.abs((priceUpdate?.value || 0) - existingPriceVal) >= 0.005;
        if (hasSellingPriceChange && priceUpdate) {
          productLocalPriceMap.set(prodId, priceUpdate);
        }
        if (totalDelta === 0 && weightedAvgCost === undefined && !hasSellingPriceChange) continue;
        batch.update(doc(db, 'products', prodId), {
          ...(totalDelta !== 0 ? { stockQty: atomicIncrement(totalDelta) } : {}),
          ...(weightedAvgCost !== undefined ? { costPrice: weightedAvgCost } : {}),
          ...(hasSellingPriceChange && priceUpdate
            ? { [priceUpdate.field]: priceUpdate.value }
            : {}),
          updatedAt: now,
        });
      }

      // 2. Update Party Balance & Loyalty Points (Atomic Firestore increment in Base Currency)
      if (input.partyId) {
        const party = parties.find((p) => p.id === input.partyId);
        if (party) {
          let balanceDelta = 0;
          let loyaltyDelta = 0;
          if (input.invoiceType === 'sale') {
            balanceDelta = baseRemaining;
            loyaltyDelta = Math.floor(baseTotal / 10);
          } else if (input.invoiceType === 'purchase') {
            balanceDelta = -baseRemaining;
          } else if (input.invoiceType === 'sale_return') {
            balanceDelta = -baseRemaining;
          } else if (input.invoiceType === 'purchase_return') {
            balanceDelta = baseRemaining;
          }
          if (Math.abs(balanceDelta) >= 0.005 || loyaltyDelta > 0) {
            batch.update(doc(db, 'parties', party.id), {
              ...(Math.abs(balanceDelta) >= 0.005
                ? { balance: atomicIncrement(balanceDelta) }
                : {}),
              ...(loyaltyDelta > 0 ? { loyaltyPoints: atomicIncrement(loyaltyDelta) } : {}),
              updatedAt: now,
            });
          }
        }
      }

      // 3. Auto-Post Double-Entry Accounting Voucher (Normalized to Base Currency)
      const cashbox: CashboxType = resolvedCashbox;
      const customPurchaseAccCode =
        (input.invoiceType === 'purchase' || input.invoiceType === 'purchase_return') &&
        input.paymentAccountCode
          ? String(input.paymentAccountCode).trim()
          : '';
      const customPurchaseAcc = customPurchaseAccCode
        ? findAccountByCode(customPurchaseAccCode)
        : undefined;
      const cashAccCode = customPurchaseAccCode || getCashboxAccountCode(cashbox);
      const cashAccName =
        customPurchaseAcc?.name ||
        findAccountByCode(cashAccCode)?.name ||
        (customPurchaseAccCode === '5210'
          ? 'تكاليف الصيانة'
          : customPurchaseAccCode === '5102'
          ? 'تكلفة قطع غيار الصيانة'
          : CASHBOX_LABELS[cashbox]);
      const cashAccIsDebitNormal = customPurchaseAcc
        ? customPurchaseAcc.type === 'asset' || customPurchaseAcc.type === 'expense'
        : true;
      const invCode = '1301';
      const invName = 'مخزون الهواتف والإلكترونيات';
      const lines: VoucherLine[] = [];
      const accountDeltas: Record<string, number> = {};

      const addDelta = (code: string, delta: number, precision = 2) => {
        accountDeltas[code] = roundExact((accountDeltas[code] || 0) + delta, precision);
      };

      const mainCashPaidYer = toYerAmountFromBase(
        basePaid,
        activeSettings.baseCurrency || 'YER',
        getEffectiveRatesForDate(activeSettings, date).rates
      );

      if (input.invoiceType === 'sale') {
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          lines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: basePaid,
            credit: 0,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYer }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: `تحصيل فاتورة ${invoiceNo}`,
          });
          addDelta(cashAccCode, basePaid);
        }
        if (baseRemaining > 0) {
          const recCode = effectivePaymentMethod === 'installment' ? '1202' : '1201';
          lines.push({
            accountCode: recCode,
            accountName: recCode === '1202' ? 'ذمم عقود التقسيط' : 'ذمم العملاء (المدينون)',
            debit: baseRemaining,
            credit: 0,
            memo: `رصيد آجل ${input.partyName}`,
          });
          addDelta(recCode, baseRemaining);
        }
        lines.push({
          accountCode: '4101',
          accountName: 'مبيعات الهواتف والإلكترونيات',
          debit: 0,
          credit: baseTaxable,
          memo: `صافي مبيعات ${invoiceNo}`,
        });
        addDelta('4101', baseTaxable);
        if (baseTax > 0) {
          lines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: 0,
            credit: baseTax,
            memo: `ضريبة ${taxRate}%`,
          });
          addDelta('2102', baseTax);
        }
        if (totalCostBase > 0) {
          lines.push({
            accountCode: '5101',
            accountName: 'تكلفة البضاعة المباعة',
            debit: totalCostBase,
            credit: 0,
            memo: `ت.ب.م ${invoiceNo}`,
          });
          lines.push({
            accountCode: invCode,
            accountName: invName,
            debit: 0,
            credit: totalCostBase,
            memo: `صرف مخزني ${invoiceNo}`,
          });
          addDelta('5101', totalCostBase);
          addDelta(invCode, -totalCostBase);
        }
      } else if (input.invoiceType === 'purchase') {
        lines.push({
          accountCode: invCode,
          accountName: invName,
          debit: baseTaxable,
          credit: 0,
          memo: `توريد فاتورة ${invoiceNo}`,
        });
        addDelta(invCode, baseTaxable);
        if (baseTax > 0) {
          lines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: baseTax,
            credit: 0,
            memo: `ضريبة مشتريات ${taxRate}%`,
          });
          addDelta('2102', -baseTax);
        }
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          const exactBasePaid = roundExact(basePaid, 4);
          lines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: 0,
            credit: exactBasePaid,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYer }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: customPurchaseAccCode
              ? `شراء من حساب ${cashAccName} — ${input.partyName}`
              : `سداد للمورد ${input.partyName}`,
          });
          addDelta(
            cashAccCode,
            cashAccIsDebitNormal ? -exactBasePaid : exactBasePaid,
            customPurchaseAccCode ? 4 : 2
          );
        }
        if (baseRemaining > 0) {
          lines.push({
            accountCode: '2101',
            accountName: 'ذمم الموردين (الدائنون)',
            debit: 0,
            credit: baseRemaining,
            memo: `مستحق للمورد ${input.partyName}`,
          });
          addDelta('2101', baseRemaining);
        }
      } else if (input.invoiceType === 'sale_return') {
        lines.push({
          accountCode: '4101',
          accountName: 'مبيعات الهواتف والإلكترونيات',
          debit: baseTaxable,
          credit: 0,
          memo: `مرتجع مبيعات ${invoiceNo}`,
        });
        addDelta('4101', -baseTaxable);
        if (baseTax > 0) {
          lines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: baseTax,
            credit: 0,
            memo: `عكس ضريبة مرتجع ${invoiceNo}`,
          });
          addDelta('2102', -baseTax);
        }
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          lines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: 0,
            credit: basePaid,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYer }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: `رد نقدي لمرتجع ${invoiceNo}`,
          });
          addDelta(cashAccCode, -basePaid);
        }
        if (baseRemaining > 0) {
          const recCode = effectivePaymentMethod === 'installment' ? '1202' : '1201';
          lines.push({
            accountCode: recCode,
            accountName: recCode === '1202' ? 'ذمم عقود التقسيط' : 'ذمم العملاء (المدينون)',
            debit: 0,
            credit: baseRemaining,
            memo: `تخفيض مديونية مرتجع ${input.partyName}`,
          });
          addDelta(recCode, -baseRemaining);
        }
        if (totalCostBase > 0) {
          lines.push({
            accountCode: invCode,
            accountName: invName,
            debit: totalCostBase,
            credit: 0,
            memo: `إرجاع مخزني ${invoiceNo}`,
          });
          lines.push({
            accountCode: '5101',
            accountName: 'تكلفة البضاعة المباعة',
            debit: 0,
            credit: totalCostBase,
            memo: `عكس ت.ب.م ${invoiceNo}`,
          });
          addDelta(invCode, totalCostBase);
          addDelta('5101', -totalCostBase);
        }
      } else {
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          const exactBasePaid = roundExact(basePaid, 4);
          lines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: exactBasePaid,
            credit: 0,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYer }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: customPurchaseAccCode
              ? `استرداد لمرتجع مشتريات إلى ${cashAccName} — ${invoiceNo}`
              : `استرداد نقدي لمرتجع مشتريات ${invoiceNo}`,
          });
          addDelta(
            cashAccCode,
            cashAccIsDebitNormal ? exactBasePaid : -exactBasePaid,
            customPurchaseAccCode ? 4 : 2
          );
        }
        if (baseRemaining > 0) {
          lines.push({
            accountCode: '2101',
            accountName: 'ذمم الموردين (الدائنون)',
            debit: baseRemaining,
            credit: 0,
            memo: `مرتجع مشتريات ${invoiceNo}`,
          });
          addDelta('2101', -baseRemaining);
        }
        lines.push({
          accountCode: invCode,
          accountName: invName,
          debit: 0,
          credit: baseTaxable,
          memo: `إخراج مرتجع ${invoiceNo}`,
        });
        addDelta(invCode, -baseTaxable);
        if (baseTax > 0) {
          lines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: 0,
            credit: baseTax,
            memo: `عكس ضريبة مرتجع مشتريات ${invoiceNo}`,
          });
          addDelta('2102', baseTax);
        }
      }

      const fxTag =
        invoiceCurrency !== activeSettings.baseCurrency
          ? ` — ${formatMoney(total, invoiceCurrency)} @ ${exchangeRate}`
          : '';

      const vchId = makeId('vch');
      const liveVouchersForInv = readEmbeddedWorkspaceData(
        uid,
        new Set<EmbeddedCollectionName>(['vouchers'])
      ).vouchers;
      const voucherNo = getNextUniqueVoucherNo(
        liveVouchersForInv.length >= vouchers.length
          ? liveVouchersForInv
          : [...vouchers, ...liveVouchersForInv]
      );
      batch.set(doc(db, 'vouchers', vchId), {
        ownerId: uid,
        voucherNo,
        voucherType: 'journal',
        sourceModule: 'invoice',
        sourceRef: invoiceNo,
        date,
        currency: activeSettings.baseCurrency,
        totalAmount: baseTotal,
        description: clampStr(
          `ترحيل آلي — ${invoiceNo} (${clampStr(input.partyName || 'عميل نقدي', 70)})${fxTag}`,
          400
        ),
        cashbox,
        partyName: clampStr(input.partyName, 120),
        lines: lines.slice(0, 20),
        status: 'posted',
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      });

      for (const [code, delta] of Object.entries(accountDeltas)) {
        const acc = findAccountByCode(code);
        if (acc && Math.abs(delta) >= 0.005) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        if (
          invoiceStockDeltaMap.size > 0 ||
          productLocalCostMap.size > 0 ||
          productLocalPriceMap.size > 0
        ) {
          const updatedAtLocal = new Date().toISOString();
          const applyProdPatch = (list: Product[]): Product[] =>
            list.map((p) => {
              const stockDelta = invoiceStockDeltaMap.get(p.id) || 0;
              const nextCost = productLocalCostMap.get(p.id);
              const nextPrice = productLocalPriceMap.get(p.id);
              if (stockDelta === 0 && nextCost === undefined && !nextPrice) return p;
              return {
                ...p,
                stockQty: roundExact(Number(p.stockQty || 0) + stockDelta, 4),
                ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
                ...(nextPrice ? { [nextPrice.field]: nextPrice.value, updatedAt: updatedAtLocal } : {}),
              };
            });
          latestProductsRef.current = applyProdPatch(latestProductsRef.current);
          setProducts((prev) => applyProdPatch(prev));
        }
        const createdInvoice = { id: invId, ...invoicePayload } as Invoice;
        checkAndNotifyInvoiceSupervisorAlerts({
          invoice: createdInvoice,
          products: latestProductsRef.current.length > 0 ? latestProductsRef.current : products,
          settings: activeSettings,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          isUpdate: false,
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: INVOICE_TYPE_LABELS[createdInvoice.invoiceType] || 'فاتورة',
          docRef: createdInvoice.invoiceNo,
          date: createdInvoice.date,
          partyName: createdInvoice.partyName,
          partyPhone: createdInvoice.partyPhone,
          amount: createdInvoice.total,
          currency: createdInvoice.currency,
          paidAmount: createdInvoice.paidAmount,
          remainingAmount: createdInvoice.remainingAmount,
          cashbox: createdInvoice.cashbox,
          details: (createdInvoice.items || [])
            .slice(0, 3)
            .map((it) => `${it.name} ×${it.qty}`)
            .join(' ، '),
          recordedBy: operatorLabel,
          sentToParty: Boolean(activeSettings.whatsappAutoSendInvoices && createdInvoice.partyPhone),
        });
        return createdInvoice;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `invoices/${invId}`);
      }
    },
    [
      uid,
      invoices,
      vouchers,
      products,
      imeis,
      parties,
      activeSettings,
      findAccountByCode,
      currentDevice.platform,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  const updateInvoiceWithPosting = useCallback(
    async (
      existingInvoice: Invoice,
      input: {
        invoiceType: InvoiceType;
        paymentMethod: PaymentMethod;
        partyId?: string;
        partyName: string;
        partyPhone?: string;
        partyEmail?: string;
        warehouse: WarehouseCode;
        cashbox?: CashboxType;
        paymentAccountCode?: string;
        currency?: CurrencyCode;
        exchangeRate?: number;
        items: InvoiceItem[];
        discount: number;
        taxRate: number;
        paidAmount: number;
        templateStyle?: InvoiceTemplateStyle;
        notes?: string;
        date?: string;
      }
    ): Promise<Invoice | null> => {
      if (!uid || input.items.length === 0) return null;

      const extractStampMs = (ts: unknown): number => {
        if (!ts || typeof ts !== 'object') return 0;
        const rec = ts as { seconds?: unknown; toMillis?: () => number };
        if (typeof rec.toMillis === 'function') {
          try {
            return rec.toMillis();
          } catch {
            // fallback
          }
        }
        return typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)
          ? rec.seconds * 1000
          : 0;
      };
      const latestInState = invoices.find((i) => i.id === existingInvoice.id);
      const baseMs = extractStampMs(existingInvoice.updatedAt);
      const latestMs = extractStampMs(latestInState?.updatedAt);
      const buildInvCoreSig = (inv: Invoice): string =>
        JSON.stringify({
          t: inv.invoiceType,
          pm: inv.paymentMethod,
          pid: String(inv.partyId || '').trim(),
          pn: String(inv.partyName || '').trim(),
          d: String(inv.date || '').trim(),
          cur: inv.currency,
          tot: Math.round((Number(inv.total) || 0) * 100),
          paid: Math.round((Number(inv.paidAmount) || 0) * 100),
          notes: String(inv.notes || '').trim(),
          items: (inv.items || []).map((it) => ({
            id: String(it.productId || '').trim(),
            qty: Number(it.qty) || 0,
            up: Math.round((Number(it.unitPrice) || 0) * 100),
            imei: String(it.imei || '').trim(),
          })),
        });
      const editedBySameDevice =
        Boolean(latestInState?.lastEditedByDeviceId) &&
        latestInState?.lastEditedByDeviceId === currentDevice.deviceId;
      const coreDataChangedRemotely =
        Boolean(latestInState) &&
        buildInvCoreSig(existingInvoice) !== buildInvCoreSig(latestInState!);
      if (
        latestInState &&
        !editedBySameDevice &&
        coreDataChangedRemotely &&
        baseMs > 0 &&
        latestMs > baseMs + 2000 &&
        forceIgnoreConflictIdRef.current !== existingInvoice.id
      ) {
        pendingConflictContinuationRef.current = async () => {
          await updateInvoiceWithPosting(latestInState, input);
        };
        setPendingEditConflict({
          id: `conf_${existingInvoice.id}_${Date.now()}`,
          collection: 'invoices',
          docId: existingInvoice.id,
          recordLabel: `فاتورة ${INVOICE_TYPE_LABELS[existingInvoice.invoiceType]} رقم ${existingInvoice.invoiceNo}`,
          localEditedAtMs: baseMs,
          remoteUpdatedAtMs: latestMs,
          summary: `تم تعديل هذه الفاتورة في السحابة (${latestInState.recordedBy || 'جهاز آخر'}) بإجمالي ${formatMoney(latestInState.total, latestInState.currency)} بعد فتحك لها.`,
        });
        return null;
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const date = input.date || existingInvoice.date || todayISO();

      const invoiceCurrency: CurrencyCode =
        input.currency || existingInvoice.currency || activeSettings.baseCurrency;
      const { rates: effectiveRates } = getEffectiveRatesForDate(activeSettings, date);
      const rawRate =
        invoiceCurrency === activeSettings.baseCurrency
          ? 1
          : Number(input.exchangeRate) > 0
          ? Number(input.exchangeRate)
          : effectiveRates[invoiceCurrency] || 1;
      const exchangeRate = Number(rawRate.toFixed(4));

      const currentProducts = latestProductsRef.current.length > 0 ? latestProductsRef.current : products;

      const MAX_INVOICE_ITEMS = 150;
      const cappedEditItems = input.items.slice(0, MAX_INVOICE_ITEMS);
      const resolveEditLineQty = (it: InvoiceItem): number => {
        if (it.imei && String(it.imei).trim().length >= 4) return 1;
        const n = Number(it.qty);
        return Number.isFinite(n) && n > 0 ? roundExact(Math.max(0.001, n), 4) : 1;
      };

      const subtotal = Number(
        cappedEditItems
          .reduce(
            (sum, it) =>
              sum + resolveEditLineQty(it) * Math.max(0, Number(it.unitPrice) || 0),
            0
          )
          .toFixed(2)
      );
      const discount = Math.min(subtotal, Math.max(0, Number(input.discount) || 0));
      const taxable = Math.max(0, Number((subtotal - discount).toFixed(2)));
      const taxRate = Math.max(0, Number(input.taxRate) || 0);
      const tax = Number(((taxable * taxRate) / 100).toFixed(2));
      const total = Number((taxable + tax).toFixed(2));
      const trimmedPartyName = String(input.partyName || '').trim().replace(/\s+/g, ' ');
      const isCashWalkInParty =
        trimmedPartyName === 'عميل نقدي' ||
        trimmedPartyName === 'مورد نقدي' ||
        (!String(input.partyId || '').trim() && !trimmedPartyName);
      const effectivePaymentMethod: PaymentMethod =
        isCashWalkInParty &&
        (input.paymentMethod === 'credit' || input.paymentMethod === 'installment')
          ? 'cash'
          : input.paymentMethod;
      const rawPaidEdit = Math.min(total, Math.max(0, Number(input.paidAmount) || 0));
      const isReturnEdit =
        input.invoiceType === 'sale_return' || input.invoiceType === 'purchase_return';
      const paidAmount =
        isCashWalkInParty &&
        (input.paymentMethod === 'credit' || input.paymentMethod === 'installment')
          ? total
          : !isCashWalkInParty &&
            (effectivePaymentMethod === 'credit' || effectivePaymentMethod === 'installment') &&
            isReturnEdit
          ? 0
          : !isCashWalkInParty && effectivePaymentMethod === 'credit'
          ? rawPaidEdit >= total
            ? 0
            : rawPaidEdit
          : rawPaidEdit;
      const remainingAmount = Number(Math.max(0, total - paidAmount).toFixed(2));

      const cleanItems = cappedEditItems.map((it) => {
        const safeQty = resolveEditLineQty(it);
        const safeUnitPrice = Math.max(0, Number(it.unitPrice) || 0);
        const prod = currentProducts.find((p) => p.id === it.productId);
        const rawCost = Math.max(0, Number(it.costPrice) || 0);
        const resolvedCostPrice = roundExact(
          rawCost > 0
            ? rawCost
            : input.invoiceType === 'sale' || input.invoiceType === 'sale_return'
            ? Math.max(0, Number(prod?.costPrice) || 0)
            : 0,
          6
        );
        return {
          productId: clampStr(it.productId, 128),
          name: clampStr(it.name, 160),
          sku: clampStr(it.sku, 64),
          qty: safeQty,
          unitPrice: safeUnitPrice,
          costPrice: resolvedCostPrice,
          imei: clampStr(it.imei, 40),
          ...(it.imeiId ? { imeiId: clampStr(it.imeiId, 128) } : {}),
          note: clampStr(it.note, 250),
          total: Number((safeQty * safeUnitPrice).toFixed(2)),
        };
      });

      const resolvedCashbox: CashboxType =
        input.cashbox ||
        existingInvoice.cashbox ||
        (effectivePaymentMethod === 'card' ? 'bank' : 'main');

      const updatePatch = {
        invoiceType: input.invoiceType,
        paymentMethod: effectivePaymentMethod,
        partyId: clampStr(input.partyId, 128),
        partyName: clampStr(input.partyName || 'عميل نقدي', 120),
        partyPhone: clampStr(input.partyPhone, 40),
        partyEmail: clampStr(input.partyEmail, 120),
        warehouse: 'main' as WarehouseCode,
        cashbox: resolvedCashbox,
        currency: invoiceCurrency,
        exchangeRate,
        exchangeRateAtTime: exchangeRate,
        exchangeRatesSnapshot: getEffectiveRates(activeSettings),
        items: cleanItems,
        subtotal,
        discount,
        taxRate,
        tax,
        total,
        paidAmount,
        remainingAmount,
        templateStyle: input.templateStyle || existingInvoice.templateStyle || activeSettings.invoiceTemplate,
        status: existingInvoice.status || ('posted' as const),
        sourcePlatform: currentDevice.platform,
        lastEditedByDeviceId: clampStr(currentDevice.deviceId, 80),
        ...(isPhoneOperator ? { recordedBy: editOperatorLabel } : {}),
        notes: clampStr(input.notes, 500),
        date,
        updatedAt: now,
      };

      batch.update(doc(db, 'invoices', existingInvoice.id), updatePatch);

      // 1. Reconcile net Stock Quantities & Weighted Average Cost (reverse old items, apply new items)
      const stockDeltaMap = new Map<string, number>();
      const affectedProductIds = new Set<string>();
      const oldSign =
        existingInvoice.invoiceType === 'sale' || existingInvoice.invoiceType === 'purchase_return'
          ? -1
          : 1;
      for (const oldItem of existingInvoice.items) {
        if (!oldItem.productId) continue;
        affectedProductIds.add(oldItem.productId);
        // Reversing old item subtracts (oldSign * oldItem.qty)
        stockDeltaMap.set(
          oldItem.productId,
          roundExact((stockDeltaMap.get(oldItem.productId) || 0) - oldSign * Number(oldItem.qty || 0), 4)
        );
      }
      const newSign =
        input.invoiceType === 'sale' || input.invoiceType === 'purchase_return' ? -1 : 1;
      for (const newItem of cleanItems) {
        if (!newItem.productId) continue;
        affectedProductIds.add(newItem.productId);
        stockDeltaMap.set(
          newItem.productId,
          roundExact((stockDeltaMap.get(newItem.productId) || 0) + newSign * Number(newItem.qty || 0), 4)
        );
      }

      // 1b. Reconcile IMEI status transitions across old vs new invoice items
      const findActiveImeiRecord = (imeiStr: string, imeiId?: string) =>
        imeis.find(
          (r) =>
            (r as { isDeleted?: boolean }).isDeleted !== true &&
            (r.imei === imeiStr || (imeiId && r.id === imeiId))
        );
      const oldImeiMap = new Map<string, InvoiceItem>();
      for (const oldIt of existingInvoice.items || []) {
        const key = String(oldIt.imei || '').trim().toLowerCase();
        if (key.length >= 4) oldImeiMap.set(key, oldIt);
      }
      const newImeiMap = new Map<string, InvoiceItem>();
      for (const newIt of cleanItems) {
        const key = String(newIt.imei || '').trim().toLowerCase();
        if (key.length >= 4) newImeiMap.set(key, newIt);
      }
      for (const [imeiKey, oldIt] of oldImeiMap.entries()) {
        if (newImeiMap.has(imeiKey) && existingInvoice.invoiceType === input.invoiceType) continue;
        const existingImei = findActiveImeiRecord(String(oldIt.imei || '').trim(), oldIt.imeiId);
        if (!existingImei) continue;
        if (existingInvoice.invoiceType === 'sale' && existingImei.status === 'sold') {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'in_stock',
            customerName: '',
            saleInvoiceNo: '',
            saleDate: '',
            salePrice: 0,
            warrantyExpiry: '',
            updatedAt: now,
          });
        } else if (existingInvoice.invoiceType === 'sale_return' && existingImei.status === 'returned') {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'sold',
            notes: '',
            updatedAt: now,
          });
        } else if (existingInvoice.invoiceType === 'purchase_return' && existingImei.status === 'returned') {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'in_stock',
            notes: '',
            updatedAt: now,
          });
        } else if (
          existingInvoice.invoiceType === 'purchase' &&
          (existingImei.purchaseInvoiceNo === existingInvoice.invoiceNo ||
            (existingInvoice.originalNo && existingImei.purchaseInvoiceNo === existingInvoice.originalNo)) &&
          existingImei.status === 'in_stock'
        ) {
          batch.delete(doc(db, 'imeis', existingImei.id));
        }
      }
      const editNetPurchaseFactor = subtotal > 0 ? taxable / subtotal : 1;
      for (const [imeiKey, newIt] of newImeiMap.entries()) {
        const imeiClean = String(newIt.imei || '').trim();
        const existingImei = findActiveImeiRecord(imeiClean, newIt.imeiId);
        const prod = currentProducts.find((p) => p.id === newIt.productId);
        const wasSameInOld = oldImeiMap.has(imeiKey) && existingInvoice.invoiceType === input.invoiceType;
        if (input.invoiceType === 'sale' && existingImei) {
          if (!wasSameInOld && existingImei.status === 'sold') continue;
          const warrantyMonths = prod?.warrantyMonths ?? 12;
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'sold',
            customerName: clampStr(input.partyName, 120),
            saleInvoiceNo: existingInvoice.invoiceNo,
            saleDate: date,
            salePrice: convertToBase(newIt.unitPrice, exchangeRate),
            warrantyExpiry: addMonthsISO(date, warrantyMonths),
            updatedAt: now,
          });
        } else if (input.invoiceType === 'sale_return' && existingImei && !wasSameInOld) {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'returned',
            notes: `مرتجع فاتورة ${existingInvoice.invoiceNo}`,
            updatedAt: now,
          });
        } else if (
          input.invoiceType === 'purchase_return' &&
          existingImei &&
          !wasSameInOld &&
          existingImei.status === 'in_stock'
        ) {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'returned',
            notes: `مرتجع مشتريات ${existingInvoice.invoiceNo}`,
            updatedAt: now,
          });
        } else if (input.invoiceType === 'purchase' && !existingImei && !wasSameInOld) {
          const newImeiId = makeId('imei');
          batch.set(doc(db, 'imeis', newImeiId), {
            ownerId: uid,
            imei: clampStr(imeiClean, 40),
            imei2: '',
            productId: newIt.productId,
            productName: clampStr(newIt.name, 160),
            brand: clampStr(prod?.brand, 80),
            color: '',
            storage: '',
            status: 'in_stock',
            supplierName: clampStr(input.partyName, 120),
            purchaseInvoiceNo: existingInvoice.invoiceNo,
            purchaseDate: date,
            purchasePrice: convertToBase(newIt.unitPrice * editNetPurchaseFactor, exchangeRate),
            customerName: '',
            saleInvoiceNo: '',
            saleDate: '',
            salePrice: 0,
            warrantyExpiry: '',
            notes: `مسجل آلياً عبر تعديل فاتورة شراء ${existingInvoice.invoiceNo}`,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      const involvesPurchaseCost =
        existingInvoice.invoiceType === 'purchase' || input.invoiceType === 'purchase';
      const postEditInvoices: Invoice[] = involvesPurchaseCost
        ? invoices.map((inv) =>
            inv.id === existingInvoice.id
              ? ({
                  ...existingInvoice,
                  invoiceType: input.invoiceType,
                  currency: invoiceCurrency,
                  exchangeRate,
                  items: cleanItems,
                  subtotal,
                  discount,
                  taxRate,
                  tax,
                  total,
                  date,
                } as Invoice)
              : inv
          )
        : invoices;

      const latestSalePriceUpdatesOnEdit = new Map<
        string,
        { field: 'retailPrice' | 'semiWholesalePrice' | 'wholesalePrice'; value: number }
      >();
      if (input.invoiceType === 'sale') {
        const saleParty = input.partyId ? parties.find((p) => p.id === input.partyId) : undefined;
        const targetPriceField: 'retailPrice' | 'semiWholesalePrice' | 'wholesalePrice' =
          saleParty?.priceTier === 'wholesale'
            ? 'wholesalePrice'
            : saleParty?.priceTier === 'semi_wholesale'
            ? 'semiWholesalePrice'
            : 'retailPrice';
        for (const newItem of cleanItems) {
          if (!newItem.productId || !(Number(newItem.unitPrice) > 0)) continue;
          const soldUnitBase =
            invoiceCurrency === activeSettings.baseCurrency
              ? roundExact(Number(newItem.unitPrice), 2)
              : roundExact(convertToBaseExact(Number(newItem.unitPrice), exchangeRate, 4), 2);
          if (soldUnitBase > 0) {
            latestSalePriceUpdatesOnEdit.set(newItem.productId, {
              field: targetPriceField,
              value: soldUnitBase,
            });
          }
        }
      }

      const updatedLocalCostMap = new Map<string, number>();
      const updatedLocalPriceMap = new Map<
        string,
        { field: 'retailPrice' | 'semiWholesalePrice' | 'wholesalePrice'; value: number }
      >();
      for (const productId of affectedProductIds) {
        const netDelta = stockDeltaMap.get(productId) || 0;
        const prod = currentProducts.find((p) => p.id === productId);
        if (!prod) continue;
        let recomputedCost: number | undefined;
        if (involvesPurchaseCost) {
          const simulatedProd: Product = {
            ...prod,
            stockQty: roundExact(Number(prod.stockQty || 0) + netDelta, 4),
          };
          const replay = computeProductWeightedAverageFromHistory(
            simulatedProd,
            postEditInvoices,
            activeSettings
          );
          if (replay.hasPurchaseHistory && replay.costPrice > 0) {
            recomputedCost = replay.costPrice;
            updatedLocalCostMap.set(prod.id, recomputedCost);
          }
        }
        const priceUpdate = latestSalePriceUpdatesOnEdit.get(prod.id);
        const existingPriceVal = priceUpdate ? Number(prod[priceUpdate.field] || 0) : 0;
        const hasPriceChange =
          Boolean(priceUpdate) && Math.abs((priceUpdate?.value || 0) - existingPriceVal) >= 0.005;
        if (hasPriceChange && priceUpdate) {
          updatedLocalPriceMap.set(prod.id, priceUpdate);
        }
        if (netDelta === 0 && recomputedCost === undefined && !hasPriceChange) continue;
        batch.update(doc(db, 'products', prod.id), {
          ...(netDelta !== 0 ? { stockQty: atomicIncrement(netDelta) } : {}),
          ...(recomputedCost !== undefined ? { costPrice: recomputedCost } : {}),
          ...(hasPriceChange && priceUpdate ? { [priceUpdate.field]: priceUpdate.value } : {}),
          updatedAt: now,
        });
      }

      // 2. Reconcile net Party Balance (handles cash <-> credit edits, amount edits, and party switches)
      const partyBalanceDelta = new Map<string, number>();
      const computePartyEffect = (type: InvoiceType, remBase: number): number => {
        if (type === 'sale') return remBase;
        if (type === 'purchase') return -remBase;
        if (type === 'sale_return') return -remBase;
        return remBase; // purchase_return
      };

      if (existingInvoice.partyId) {
        const oldFx =
          existingInvoice.exchangeRate && existingInvoice.exchangeRate > 0
            ? existingInvoice.exchangeRate
            : 1;
        const oldBaseTot = convertToBase(existingInvoice.total, oldFx);
        const oldBasePaid = convertToBase(existingInvoice.paidAmount || 0, oldFx);
        const oldBaseRem =
          existingInvoice.remainingAmount !== undefined
            ? convertToBase(existingInvoice.remainingAmount, oldFx)
            : Number(Math.max(0, oldBaseTot - oldBasePaid).toFixed(2));
        const oldEffect = computePartyEffect(existingInvoice.invoiceType, oldBaseRem);
        partyBalanceDelta.set(
          existingInvoice.partyId,
          (partyBalanceDelta.get(existingInvoice.partyId) || 0) - oldEffect
        );
      }

      if (input.partyId) {
        const newBaseTot = convertToBase(total, exchangeRate);
        const newBasePaid = convertToBase(paidAmount, exchangeRate);
        const newBaseRem = Number(Math.max(0, newBaseTot - newBasePaid).toFixed(2));
        const newEffect = computePartyEffect(input.invoiceType, newBaseRem);
        partyBalanceDelta.set(
          input.partyId,
          (partyBalanceDelta.get(input.partyId) || 0) + newEffect
        );
      }

      for (const [pId, netBalDelta] of partyBalanceDelta.entries()) {
        if (Math.abs(netBalDelta) < 0.005) continue;
        const party = parties.find((p) => p.id === pId);
        if (party) {
          batch.update(doc(db, 'parties', party.id), {
            balance: atomicIncrement(netBalDelta),
            updatedAt: now,
          });
        }
      }

      // 3. Reconcile linked auto-posted invoice voucher(s) & cashbox/ledger account balances
      const invRefSet = new Set(
        [existingInvoice.id, existingInvoice.invoiceNo, existingInvoice.originalNo]
          .map((s) => String(s || '').trim())
          .filter(Boolean)
      );
      const linkedVouchers = vouchers.filter(
        (v) =>
          v.status !== 'reversed' &&
          v.sourceModule === 'invoice' &&
          invRefSet.has(String(v.sourceRef || '').trim())
      );
      const primaryLinkedVoucher = linkedVouchers[0];

      const baseTax = tax > 0 ? convertToBase(tax, exchangeRate) : 0;
      const baseTotal = convertToBase(total, exchangeRate);
      const baseTaxable = Number(Math.max(0, baseTotal - baseTax).toFixed(2));
      const basePaid = convertToBase(paidAmount, exchangeRate);
      const baseRemaining = Number(Math.max(0, baseTotal - basePaid).toFixed(2));
      const mainCashPaidYerEdit = toYerAmountFromBase(
        basePaid,
        activeSettings.baseCurrency || 'YER',
        getEffectiveRatesForDate(activeSettings, date).rates
      );
      const totalCostBase = Number(
        cleanItems.reduce((sum, it) => sum + Number(it.qty) * Number(it.costPrice), 0).toFixed(2)
      );

      const customPurchaseAccCode =
        (input.invoiceType === 'purchase' || input.invoiceType === 'purchase_return') &&
        input.paymentAccountCode
          ? String(input.paymentAccountCode).trim()
          : '';
      const customPurchaseAcc = customPurchaseAccCode
        ? findAccountByCode(customPurchaseAccCode)
        : undefined;
      const cashAccCode = customPurchaseAccCode || getCashboxAccountCode(resolvedCashbox);
      const cashAccName =
        customPurchaseAcc?.name ||
        findAccountByCode(cashAccCode)?.name ||
        (customPurchaseAccCode === '5210'
          ? 'تكاليف الصيانة'
          : customPurchaseAccCode === '5102'
          ? 'تكلفة قطع غيار الصيانة'
          : CASHBOX_LABELS[resolvedCashbox]);
      const invCode = '1301';
      const invName = 'مخزون الهواتف والإلكترونيات';
      const newLines: VoucherLine[] = [];

      if (input.invoiceType === 'sale') {
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          newLines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: basePaid,
            credit: 0,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYerEdit }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: `تحصيل فاتورة ${existingInvoice.invoiceNo}`,
          });
        }
        if (baseRemaining > 0) {
          const recCode = effectivePaymentMethod === 'installment' ? '1202' : '1201';
          newLines.push({
            accountCode: recCode,
            accountName: recCode === '1202' ? 'ذمم عقود التقسيط' : 'ذمم العملاء (المدينون)',
            debit: baseRemaining,
            credit: 0,
            memo: `رصيد آجل ${updatePatch.partyName}`,
          });
        }
        newLines.push({
          accountCode: '4101',
          accountName: 'مبيعات الهواتف والإلكترونيات',
          debit: 0,
          credit: baseTaxable,
          memo: `صافي مبيعات ${existingInvoice.invoiceNo}`,
        });
        if (baseTax > 0) {
          newLines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: 0,
            credit: baseTax,
            memo: `ضريبة ${taxRate}%`,
          });
        }
        if (totalCostBase > 0) {
          newLines.push({
            accountCode: '5101',
            accountName: 'تكلفة البضاعة المباعة',
            debit: totalCostBase,
            credit: 0,
            memo: `ت.ب.م ${existingInvoice.invoiceNo}`,
          });
          newLines.push({
            accountCode: invCode,
            accountName: invName,
            debit: 0,
            credit: totalCostBase,
            memo: `صرف مخزني ${existingInvoice.invoiceNo}`,
          });
        }
      } else if (input.invoiceType === 'purchase') {
        newLines.push({
          accountCode: invCode,
          accountName: invName,
          debit: baseTaxable,
          credit: 0,
          memo: `توريد فاتورة ${existingInvoice.invoiceNo}`,
        });
        if (baseTax > 0) {
          newLines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: baseTax,
            credit: 0,
            memo: `ضريبة مشتريات ${taxRate}%`,
          });
        }
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          const exactBasePaid = roundExact(basePaid, 4);
          newLines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: 0,
            credit: exactBasePaid,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYerEdit }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: customPurchaseAccCode
              ? `شراء من حساب ${cashAccName} — ${updatePatch.partyName}`
              : `سداد للمورد ${updatePatch.partyName}`,
          });
        }
        if (baseRemaining > 0) {
          newLines.push({
            accountCode: '2101',
            accountName: 'ذمم الموردين (الدائنون)',
            debit: 0,
            credit: baseRemaining,
            memo: `مستحق للمورد ${updatePatch.partyName}`,
          });
        }
      } else if (input.invoiceType === 'sale_return') {
        newLines.push({
          accountCode: '4101',
          accountName: 'مبيعات الهواتف والإلكترونيات',
          debit: baseTaxable,
          credit: 0,
          memo: `مرتجع مبيعات ${existingInvoice.invoiceNo}`,
        });
        if (baseTax > 0) {
          newLines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: baseTax,
            credit: 0,
            memo: `عكس ضريبة مرتجع ${existingInvoice.invoiceNo}`,
          });
        }
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          newLines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: 0,
            credit: basePaid,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYerEdit }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: `رد نقدي لمرتجع ${existingInvoice.invoiceNo}`,
          });
        }
        if (baseRemaining > 0) {
          const recCode = effectivePaymentMethod === 'installment' ? '1202' : '1201';
          newLines.push({
            accountCode: recCode,
            accountName: recCode === '1202' ? 'ذمم عقود التقسيط' : 'ذمم العملاء (المدينون)',
            debit: 0,
            credit: baseRemaining,
            memo: `تخفيض مديونية مرتجع ${updatePatch.partyName}`,
          });
        }
        if (totalCostBase > 0) {
          newLines.push({
            accountCode: invCode,
            accountName: invName,
            debit: totalCostBase,
            credit: 0,
            memo: `إرجاع مخزني ${existingInvoice.invoiceNo}`,
          });
          newLines.push({
            accountCode: '5101',
            accountName: 'تكلفة البضاعة المباعة',
            debit: 0,
            credit: totalCostBase,
            memo: `عكس ت.ب.م ${existingInvoice.invoiceNo}`,
          });
        }
      } else {
        if (basePaid > 0) {
          const isMainCash = cashAccCode === '1101' || cashAccCode === '1102';
          const exactBasePaid = roundExact(basePaid, 4);
          newLines.push({
            accountCode: cashAccCode,
            accountName: cashAccName,
            debit: exactBasePaid,
            credit: 0,
            ...(isMainCash
              ? { currency: 'YER' as CurrencyCode, nativeAmount: mainCashPaidYerEdit }
              : { currency: invoiceCurrency, nativeAmount: paidAmount }),
            memo: customPurchaseAccCode
              ? `استرداد لمرتجع مشتريات إلى ${cashAccName} — ${existingInvoice.invoiceNo}`
              : `استرداد نقدي لمرتجع مشتريات ${existingInvoice.invoiceNo}`,
          });
        }
        if (baseRemaining > 0) {
          newLines.push({
            accountCode: '2101',
            accountName: 'ذمم الموردين (الدائنون)',
            debit: baseRemaining,
            credit: 0,
            memo: `مرتجع مشتريات ${existingInvoice.invoiceNo}`,
          });
        }
        newLines.push({
          accountCode: invCode,
          accountName: invName,
          debit: 0,
          credit: baseTaxable,
          memo: `إخراج مرتجع ${existingInvoice.invoiceNo}`,
        });
        if (baseTax > 0) {
          newLines.push({
            accountCode: '2102',
            accountName: 'ضريبة القيمة المضافة المستحقة',
            debit: 0,
            credit: baseTax,
            memo: `عكس ضريبة مرتجع مشتريات ${existingInvoice.invoiceNo}`,
          });
        }
      }

      if (newLines.length > 0) {
        const fxTag =
          invoiceCurrency !== activeSettings.baseCurrency
            ? ` — ${formatMoney(total, invoiceCurrency)} @ ${exchangeRate}`
            : '';

        if (primaryLinkedVoucher) {
          batch.update(doc(db, 'vouchers', primaryLinkedVoucher.id), {
            date,
            currency: activeSettings.baseCurrency,
            totalAmount: baseTotal,
            description: clampStr(
              `قيد آلي — فاتورة ${existingInvoice.invoiceNo} (${updatePatch.partyName})${fxTag}`,
              400
            ),
            cashbox: resolvedCashbox,
            partyName: updatePatch.partyName,
            partyPhone: updatePatch.partyPhone,
            lines: newLines,
            updatedAt: now,
          });
          for (const extraVch of linkedVouchers.slice(1)) {
            batch.delete(doc(db, 'vouchers', extraVch.id));
          }
        } else {
          const newVchId = makeId('vch');
          batch.set(doc(db, 'vouchers', newVchId), {
            ownerId: uid,
            voucherNo: getNextUniqueVoucherNo(vouchers),
            voucherType: 'journal',
            sourceModule: 'invoice',
            sourceRef: existingInvoice.invoiceNo,
            date,
            currency: activeSettings.baseCurrency,
            totalAmount: baseTotal,
            description: clampStr(
              `قيد آلي — فاتورة ${existingInvoice.invoiceNo} (${updatePatch.partyName})${fxTag}`,
              400
            ),
            cashbox: resolvedCashbox,
            partyName: updatePatch.partyName,
            partyPhone: updatePatch.partyPhone,
            lines: newLines.slice(0, 20),
            status: 'posted',
            sourcePlatform: currentDevice.platform,
            recordedBy: editOperatorLabel,
            createdAt: now,
            updatedAt: now,
          });
        }

        // Reconcile net accounting deltas: -allOldLinkedLines + newLines
        const netAccDeltas: Record<string, number> = {};
        const accumLine = (line: VoucherLine, sign: 1 | -1) => {
          const normalizedCode = line.accountCode === '1102' ? '1101' : line.accountCode;
          const acc = findAccountByCode(normalizedCode);
          if (!acc) return;
          const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
          const effect = isDebitNormal
            ? Number(line.debit || 0) - Number(line.credit || 0)
            : Number(line.credit || 0) - Number(line.debit || 0);
          netAccDeltas[normalizedCode] = Number(
            ((netAccDeltas[normalizedCode] || 0) + sign * effect).toFixed(2)
          );
        };
        for (const lv of linkedVouchers) {
          for (const oldL of lv.lines || []) accumLine(oldL, -1);
        }
        for (const newL of newLines) accumLine(newL, 1);

        for (const [code, delta] of Object.entries(netAccDeltas)) {
          if (Math.abs(delta) < 0.005) continue;
          const acc = findAccountByCode(code);
          if (acc) {
            batch.update(doc(db, 'accounts', acc.id), {
              balance: atomicIncrement(delta),
              updatedAt: now,
            });
          }
        }
      }

      try {
        await batch.commit();
        if (
          stockDeltaMap.size > 0 ||
          updatedLocalCostMap.size > 0 ||
          updatedLocalPriceMap.size > 0
        ) {
          const updatedAtLocal = new Date().toISOString();
          const applyProdPatch = (list: Product[]): Product[] =>
            list.map((p) => {
              const delta = stockDeltaMap.get(p.id) || 0;
              const nextCost = updatedLocalCostMap.get(p.id);
              const nextPrice = updatedLocalPriceMap.get(p.id);
              if (delta === 0 && nextCost === undefined && !nextPrice) return p;
              return {
                ...p,
                stockQty: roundExact(Number(p.stockQty || 0) + delta, 4),
                ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
                ...(nextPrice ? { [nextPrice.field]: nextPrice.value, updatedAt: updatedAtLocal } : {}),
              };
            });
          latestProductsRef.current = applyProdPatch(latestProductsRef.current);
          setProducts((prev) => applyProdPatch(prev));
        }
        const updatedInvoice = {
          ...existingInvoice,
          ...updatePatch,
        } as Invoice;
        checkAndNotifyInvoiceSupervisorAlerts({
          invoice: updatedInvoice,
          products: latestProductsRef.current.length > 0 ? latestProductsRef.current : products,
          settings: activeSettings,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          isUpdate: true,
        });
        const invDiffs: Array<{ field: string; before: string; after: string }> = [];
        if (Math.abs((Number(existingInvoice.total) || 0) - (Number(updatedInvoice.total) || 0)) >= 0.01) {
          invDiffs.push({
            field: 'الإجمالي',
            before: formatMoney(existingInvoice.total || 0, existingInvoice.currency || activeSettings.baseCurrency),
            after: formatMoney(updatedInvoice.total || 0, updatedInvoice.currency || activeSettings.baseCurrency),
          });
        }
        if (Math.abs((Number(existingInvoice.paidAmount) || 0) - (Number(updatedInvoice.paidAmount) || 0)) >= 0.01) {
          invDiffs.push({
            field: 'المدفوع',
            before: formatMoney(existingInvoice.paidAmount || 0, existingInvoice.currency || activeSettings.baseCurrency),
            after: formatMoney(updatedInvoice.paidAmount || 0, updatedInvoice.currency || activeSettings.baseCurrency),
          });
        }
        if (String(existingInvoice.partyName || '') !== String(updatedInvoice.partyName || '')) {
          invDiffs.push({
            field: 'الطرف',
            before: existingInvoice.partyName || '—',
            after: updatedInvoice.partyName || '—',
          });
        }
        if (existingInvoice.paymentMethod !== updatedInvoice.paymentMethod) {
          invDiffs.push({
            field: 'الدفع',
            before: existingInvoice.paymentMethod === 'credit' ? 'آجل' : 'نقد',
            after: updatedInvoice.paymentMethod === 'credit' ? 'آجل' : 'نقد',
          });
        }
        recordAuditLog(
          'update',
          'الفواتير',
          formatAuditDiffSummary(
            `تعديل ${INVOICE_TYPE_LABELS[updatedInvoice.invoiceType] || 'فاتورة'} ${updatedInvoice.invoiceNo}`,
            invDiffs
          ),
          updatedInvoice.invoiceNo
        );
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'update',
          operationLabel: INVOICE_TYPE_LABELS[updatedInvoice.invoiceType] || 'فاتورة',
          docRef: updatedInvoice.invoiceNo,
          date: updatedInvoice.date,
          partyName: updatedInvoice.partyName,
          partyPhone: updatedInvoice.partyPhone,
          amount: updatedInvoice.total,
          currency: updatedInvoice.currency,
          paidAmount: updatedInvoice.paidAmount,
          remainingAmount: updatedInvoice.remainingAmount,
          cashbox: updatedInvoice.cashbox,
          details: (updatedInvoice.items || [])
            .slice(0, 3)
            .map((it) => `${it.name} ×${it.qty}`)
            .join(' ، '),
          recordedBy: operatorLabel,
        });
        return updatedInvoice;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `invoices/${existingInvoice.id}`);
      }
    },
    [
      uid,
      invoices,
      products,
      imeis,
      parties,
      vouchers,
      activeSettings,
      findAccountByCode,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  const deleteInvoiceWithReversal = useCallback(
    async (invoice: Invoice): Promise<void> => {
      if (!uid) {
        throw new Error('انتهت جلسة تسجيل الدخول — يرجى إعادة فتح النظام ثم المحاولة.');
      }
      const safeNum = (v: unknown, fallback = 0): number => {
        const n = typeof v === 'number' ? v : Number(v);
        return Number.isFinite(n) ? n : fallback;
      };
      const batch = writeBatch(db);
      const now = serverTimestamp();

      // 1. Delete the invoice document
      batch.delete(doc(db, 'invoices', invoice.id));

      // 2. Reverse stock quantities & recalculate weighted average cost for affected products
      const origSign =
        invoice.invoiceType === 'sale' || invoice.invoiceType === 'purchase_return' ? -1 : 1;
      const stockReverseMap = new Map<string, number>();
      for (const item of invoice.items || []) {
        if (!item.productId) continue;
        const itemQty = safeNum(item.qty, 0);
        if (itemQty === 0) continue;
        stockReverseMap.set(
          item.productId,
          (stockReverseMap.get(item.productId) || 0) - origSign * itemQty
        );
      }
      const currentProducts = latestProductsRef.current.length > 0 ? latestProductsRef.current : products;
      const postDeleteInvoices =
        invoice.invoiceType === 'purchase'
          ? invoices.filter((inv) => inv.id !== invoice.id)
          : invoices;
      const reversedLocalCostMap = new Map<string, number>();
      const reversedLocalStockDeltaMap = new Map<string, number>();
      for (const [productId, deltaRaw] of stockReverseMap.entries()) {
        const prod = currentProducts.find((p) => p.id === productId);
        if (!prod) continue;
        const delta = Number.isFinite(deltaRaw) ? Number(deltaRaw.toFixed(4)) : 0;
        let recomputedCost: number | undefined;
        if (invoice.invoiceType === 'purchase') {
          const simulatedProd: Product = {
            ...prod,
            stockQty: roundExact(safeNum(prod.stockQty, 0) + delta, 4),
          };
          const replay = computeProductWeightedAverageFromHistory(
            simulatedProd,
            postDeleteInvoices,
            activeSettings
          );
          if (
            replay.hasPurchaseHistory &&
            typeof replay.costPrice === 'number' &&
            Number.isFinite(replay.costPrice) &&
            replay.costPrice > 0
          ) {
            recomputedCost = roundExact(replay.costPrice, 6);
            reversedLocalCostMap.set(prod.id, recomputedCost);
          }
        }
        const hasStockDelta = Math.abs(delta) > 0.0001;
        if (hasStockDelta) {
          reversedLocalStockDeltaMap.set(prod.id, delta);
        }
        if (!hasStockDelta && recomputedCost === undefined) continue;
        batch.update(doc(db, 'products', prod.id), {
          ...(hasStockDelta ? { stockQty: atomicIncrement(delta) } : {}),
          ...(recomputedCost !== undefined ? { costPrice: recomputedCost } : {}),
          updatedAt: now,
        });
      }

      // 3. Reverse IMEI status changes caused by this invoice
      for (const item of invoice.items || []) {
        if (!item.imei || item.imei.trim().length < 4) continue;
        const imeiClean = item.imei.trim();
        const existingImei = imeis.find(
          (r) => r.imei === imeiClean || (item.imeiId && r.id === item.imeiId)
        );
        if (!existingImei) continue;

        if (
          invoice.invoiceType === 'sale' &&
          (existingImei.saleInvoiceNo === invoice.invoiceNo ||
            (invoice.originalNo && existingImei.saleInvoiceNo === invoice.originalNo) ||
            existingImei.status === 'sold')
        ) {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'in_stock',
            customerName: '',
            saleInvoiceNo: '',
            saleDate: '',
            salePrice: 0,
            warrantyExpiry: '',
            updatedAt: now,
          });
        } else if (invoice.invoiceType === 'sale_return' && existingImei.status === 'returned') {
          batch.update(doc(db, 'imeis', existingImei.id), {
            status: 'sold',
            notes: '',
            updatedAt: now,
          });
        } else if (
          invoice.invoiceType === 'purchase' &&
          (existingImei.purchaseInvoiceNo === invoice.invoiceNo ||
            (invoice.originalNo && existingImei.purchaseInvoiceNo === invoice.originalNo)) &&
          existingImei.status === 'in_stock'
        ) {
          batch.delete(doc(db, 'imeis', existingImei.id));
        }
      }

      // 4. Reverse Party balance & loyalty points
      if (invoice.partyId) {
        const party = parties.find((p) => p.id === invoice.partyId);
        if (party) {
          const rawFx = safeNum(invoice.exchangeRate, 1);
          const fx = rawFx > 0 ? rawFx : 1;
          const invTotal = safeNum(invoice.total, 0);
          const invPaid = safeNum(invoice.paidAmount, 0);
          const baseTotal = safeNum(convertToBase(invTotal, fx), 0);
          const basePaid = safeNum(convertToBase(invPaid, fx), 0);
          const invRemaining = safeNum(invoice.remainingAmount, Math.max(0, invTotal - invPaid));
          const baseRemaining =
            invoice.remainingAmount !== undefined
              ? safeNum(convertToBase(invRemaining, fx), 0)
              : Number(Math.max(0, baseTotal - basePaid).toFixed(2));
          let balanceDelta = 0;
          let loyaltyDelta = 0;
          if (invoice.invoiceType === 'sale') {
            balanceDelta = -baseRemaining;
            loyaltyDelta = -Math.floor(baseTotal / 10);
          } else if (invoice.invoiceType === 'purchase') {
            balanceDelta = baseRemaining;
          } else if (invoice.invoiceType === 'sale_return') {
            balanceDelta = baseRemaining;
          } else if (invoice.invoiceType === 'purchase_return') {
            balanceDelta = -baseRemaining;
          }
          const safeBalanceDelta = Number.isFinite(balanceDelta)
            ? Number(balanceDelta.toFixed(2))
            : 0;
          const currentLoyalty = safeNum(party.loyaltyPoints, 0);
          const nextLoyalty = Math.max(0, Math.round(currentLoyalty + loyaltyDelta));
          batch.update(doc(db, 'parties', party.id), {
            ...(Math.abs(safeBalanceDelta) >= 0.005
              ? { balance: atomicIncrement(safeBalanceDelta) }
              : {}),
            loyaltyPoints: nextLoyalty,
            updatedAt: now,
          });
        }
      }

      // 5. Reverse account balances from linked auto-posted voucher(s) and remove them
      // When duplicate invoices temporarily share the same invoiceNo (e.g. offline sync duplicates),
      // only delete/reverse at most ONE matching voucher so remaining duplicates keep their ledger vouchers.
      const invNoTrim = String(invoice.invoiceNo || '').trim();
      const origNoTrim = String(invoice.originalNo || '').trim();
      const hasSiblingWithSameNo = Boolean(
        invNoTrim &&
          invoices.some(
            (other) =>
              other.id !== invoice.id &&
              other.status !== 'cancelled' &&
              String(other.invoiceNo || '').trim() === invNoTrim
          )
      );
      const byInvoiceId = vouchers.filter(
        (v) => v.sourceModule === 'invoice' && String(v.sourceRef || '').trim() === invoice.id
      );
      let linkedVouchers = byInvoiceId;
      if (linkedVouchers.length === 0) {
        const refSet = new Set([invNoTrim, origNoTrim].filter(Boolean));
        const byNoMatches = vouchers.filter(
          (v) => v.sourceModule === 'invoice' && refSet.has(String(v.sourceRef || '').trim())
        );
        if (hasSiblingWithSameNo && byNoMatches.length > 1) {
          const bestMatch =
            byNoMatches.find(
              (v) =>
                v.date === invoice.date &&
                String(v.partyName || '').trim() === String(invoice.partyName || '').trim()
            ) || byNoMatches[0];
          linkedVouchers = bestMatch ? [bestMatch] : [];
        } else {
          linkedVouchers = byNoMatches;
        }
      }

      const accountReverseDeltas: Record<string, number> = {};
      for (const lv of linkedVouchers) {
        batch.delete(doc(db, 'vouchers', lv.id));
        for (const line of lv.lines || []) {
          const normalizedCode = line.accountCode === '1102' ? '1101' : line.accountCode;
          const acc = findAccountByCode(normalizedCode);
          if (!acc) continue;
          const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
          const lineDebit = safeNum(line.debit, 0);
          const lineCredit = safeNum(line.credit, 0);
          const postedEffect = isDebitNormal ? lineDebit - lineCredit : lineCredit - lineDebit;
          accountReverseDeltas[normalizedCode] = Number(
            ((accountReverseDeltas[normalizedCode] || 0) - postedEffect).toFixed(2)
          );
        }
      }
      for (const [code, delta] of Object.entries(accountReverseDeltas)) {
        if (!Number.isFinite(delta) || Math.abs(delta) < 0.005) continue;
        const acc = findAccountByCode(code);
        if (acc) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        if (reversedLocalStockDeltaMap.size > 0 || reversedLocalCostMap.size > 0) {
          latestProductsRef.current = latestProductsRef.current.map((p) => {
            const delta = reversedLocalStockDeltaMap.get(p.id) || 0;
            const nextCost = reversedLocalCostMap.get(p.id);
            if (delta === 0 && nextCost === undefined) return p;
            return {
              ...p,
              stockQty: Number((Number(p.stockQty || 0) + delta).toFixed(2)),
              ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
            };
          });
        }

        // Guarantee cloud deletion of the invoice & linked voucher(s) if the multi-doc batch timed out or
        // deferred due to an unrelated subsidiary update (e.g. a missing/deleted product or party doc).
        const invoiceDocPath = `invoices/${invoice.id}`;
        const pendingPaths = new Set(getPendingCloudOps(uid).map((op) => op.path));
        if (canPushDirectToCloud() && pendingPaths.has(invoiceDocPath)) {
          const confirmedDeletes: string[] = [];
          const isAbsentOnServer = async (colName: string, docId: string): Promise<boolean> => {
            try {
              const docSnap = await getDocFromServer(doc(db, colName, docId));
              return !docSnap.exists();
            } catch {
              return false;
            }
          };
          const invDelOutcome = await runCloudWriteWithTimeout(
            rawDeleteDoc(doc(db, 'invoices', invoice.id)),
            4500
          );
          if (
            invDelOutcome === 'synced' ||
            (invDelOutcome === 'error' && (await isAbsentOnServer('invoices', invoice.id)))
          ) {
            confirmedDeletes.push(invoiceDocPath);
          }
          for (const lv of linkedVouchers) {
            const vPath = `vouchers/${lv.id}`;
            if (pendingPaths.has(vPath)) {
              const vOutcome = await runCloudWriteWithTimeout(
                rawDeleteDoc(doc(db, 'vouchers', lv.id)),
                3500
              );
              if (
                vOutcome === 'synced' ||
                (vOutcome === 'error' && (await isAbsentOnServer('vouchers', lv.id)))
              ) {
                confirmedDeletes.push(vPath);
              }
            }
          }
          if (confirmedDeletes.length > 0) {
            clearPendingCloudOps(uid, confirmedDeletes);
            scheduleCloudSyncStampBump(uid, confirmedDeletes, true);
          }
        }

        await saveTrashSnapshot({
          entityType: 'invoice',
          originalId: invoice.id,
          title: `فاتورة ${INVOICE_TYPE_LABELS[invoice.invoiceType]} رقم ${invoice.invoiceNo}`,
          subtitle: `الطرف: ${invoice.partyName} · التاريخ: ${invoice.date}`,
          amountSummary: formatMoney(safeNum(invoice.total, 0), invoice.currency),
          payload: invoice as unknown as Record<string, unknown>,
        });
        await flushEmbeddedDbPersist();
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'delete',
          title: `حذف فاتورة ${INVOICE_TYPE_LABELS[invoice.invoiceType]} (${invoice.invoiceNo})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: invoice.invoiceNo,
          details: [
            `رقم الفاتورة: ${invoice.invoiceNo}`,
            `الطرف: ${invoice.partyName}`,
            `المبلغ الإجمالي: ${formatMoney(safeNum(invoice.total, 0), invoice.currency)}`,
            `المدفوع: ${formatMoney(safeNum(invoice.paidAmount, 0), invoice.currency)}`,
            `عدد الأصناف: ${(invoice.items || []).length}`,
          ],
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'delete',
          operationLabel: INVOICE_TYPE_LABELS[invoice.invoiceType] || 'فاتورة',
          docRef: invoice.invoiceNo,
          date: invoice.date,
          partyName: invoice.partyName,
          partyPhone: invoice.partyPhone,
          amount: safeNum(invoice.total, 0),
          currency: invoice.currency,
          cashbox: invoice.cashbox,
          details: `تم حذف الفاتورة وعكس قيودها (${(invoice.items || []).length} صنف)`,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'delete',
          'الفواتير',
          `حذف الفاتورة ${invoice.invoiceNo} (${invoice.partyName}) بمبلغ ${formatMoney(safeNum(invoice.total, 0), invoice.currency)}`,
          invoice.invoiceNo
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `invoices/${invoice.id}`);
      }
    },
    [
      uid,
      invoices,
      products,
      imeis,
      parties,
      vouchers,
      activeSettings,
      findAccountByCode,
      recordAuditLog,
      saveTrashSnapshot,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  const markInvoiceEmailed = useCallback(
    async (invoiceId: string, partyEmail: string, templateStyle?: InvoiceTemplateStyle) => {
      try {
        await updateDoc(doc(db, 'invoices', invoiceId), {
          partyEmail: clampStr(partyEmail, 120),
          emailSentAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
          ...(templateStyle ? { templateStyle } : {}),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoiceId}`);
      }
    },
    []
  );

  const markInvoiceWhatsappSent = useCallback(async (invoiceId: string, partyPhone: string) => {
    try {
      await updateDoc(doc(db, 'invoices', invoiceId), {
        partyPhone: clampStr(partyPhone, 40),
        whatsappSentAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoiceId}`);
    }
  }, []);

  const markVoucherWhatsappSent = useCallback(async (voucherId: string, partyPhone: string) => {
    try {
      await updateDoc(doc(db, 'vouchers', voucherId), {
        partyPhone: clampStr(partyPhone, 40),
        whatsappSentAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `vouchers/${voucherId}`);
    }
  }, []);

  const markRepairWhatsappSent = useCallback(async (repairId: string, customerPhone: string) => {
    try {
      await updateDoc(doc(db, 'repairs', repairId), {
        ...(customerPhone.trim() ? { customerPhone: clampStr(customerPhone, 40) } : {}),
        smsNotified: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `repairs/${repairId}`);
    }
  }, []);

  // ---------------------------------------------------------------------------
  // Maintenance Workshop CRUD (Crystal Maintenance Cards + Spare Parts Deduction)
  // ---------------------------------------------------------------------------
  const createRepairCard = useCallback(
    async (input: {
      cardType: 'device' | 'part' | 'warranty_return';
      customerId?: string;
      customerName: string;
      customerPhone?: string;
      deviceBrand?: string;
      deviceModel: string;
      imei?: string;
      passcode?: string;
      accessoriesReceived?: string;
      reportedFault: string;
      technicalDiagnosis?: string;
      technicianName?: string;
      estimatedCost: number;
      laborCost: number;
      advancePaid: number;
      warrantyDays: number;
      partsUsed: RepairPart[];
      expectedDeliveryDate?: string;
      parentTicketNo?: string;
      notes?: string;
      currency?: CurrencyCode;
      exchangeRate?: number;
      deliveredToCustomer?: boolean;
      deliveryPaymentMode?: 'cash' | 'credit';
    }) => {
      if (!uid) return;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const id = makeId('rep');
      const ticketNo = `MNT-${new Date().getFullYear()}-${String(repairs.length + 401)}`;

      const baseCur = activeSettings.baseCurrency || 'YER';
      const repairCurrency: CurrencyCode =
        input.currency === 'YER' || input.currency === 'SAR' || input.currency === 'USD'
          ? input.currency
          : baseCur;
      const todayDate = todayISO();
      const { rates: effectiveRates } = getEffectiveRatesForDate(activeSettings, todayDate);
      const rawRate =
        repairCurrency === baseCur
          ? 1
          : normalizeExchangeRateValue(
              input.exchangeRate ?? effectiveRates[repairCurrency],
              repairCurrency,
              baseCur
            );
      const exchangeRate = Number(rawRate.toFixed(4));

      const partsCost = Number(
        input.partsUsed.reduce((s, p) => s + p.qty * p.price, 0).toFixed(2)
      );
      const laborCost = Math.max(0, Number(input.laborCost) || 0);
      const totalCost =
        partsCost + laborCost > 0
          ? Number((partsCost + laborCost).toFixed(2))
          : Math.max(0, Number(input.estimatedCost) || 0);
      const isDeliveredNow = Boolean(input.deliveredToCustomer);
      const advancePaid = Math.min(totalCost, Math.max(0, Number(input.advancePaid) || 0));
      const remainingAmount = Number(Math.max(0, totalCost - advancePaid).toFixed(2));
      const baseTotal = convertToBase(totalCost, exchangeRate);
      const baseAdvance = convertToBase(advancePaid, exchangeRate);
      const baseDeferred = isDeliveredNow
        ? Number(Math.max(0, baseTotal - baseAdvance).toFixed(2))
        : 0;
      const fxRevenue = isDeliveredNow
        ? Number((baseAdvance + baseDeferred).toFixed(2))
        : baseAdvance;
      const cleanCustomerName = clampStr(input.customerName, 120);
      const cleanCustomerPhone = clampStr(input.customerPhone, 40);

      // If marked "تم تسليم الجهاز" on creation with a deferred/credit amount, resolve or create Party (Customer or Supplier)
      let resolvedCustomerId = clampStr(input.customerId, 128);
      let resolvedPartyMatch = resolvedCustomerId
        ? parties.find((p) => p.id === resolvedCustomerId)
        : undefined;
      if (isDeliveredNow && remainingAmount > 0) {
        const normalizedPhone = cleanCustomerPhone.replace(/\s+/g, '');
        const normalizedName = cleanCustomerName.toLowerCase();
        const matchedParty =
          resolvedPartyMatch ||
          (normalizedPhone
            ? parties.find(
                (p) => (p.phone || '').replace(/\s+/g, '') === normalizedPhone
              )
            : undefined) ||
          parties.find(
            (p) => String(p?.name || '').trim().toLowerCase() === normalizedName
          );

        if (matchedParty) {
          resolvedPartyMatch = matchedParty;
          resolvedCustomerId = matchedParty.id;
          batch.update(doc(db, 'parties', matchedParty.id), {
            balance: atomicIncrement(baseDeferred),
            updatedAt: now,
          });
        } else {
          const newPartyId = makeId('pty');
          resolvedCustomerId = newPartyId;
          batch.set(doc(db, 'parties', newPartyId), {
            ownerId: uid,
            partyType: 'customer',
            name: cleanCustomerName || 'عميل صيانة',
            phone: cleanCustomerPhone,
            email: '',
            address: '',
            priceTier: 'retail',
            category: 'عام',
            creditLimit: 0,
            loyaltyPoints: 0,
            balance: baseDeferred,
            openingBalances: { YER: 0, SAR: 0, USD: 0 },
            accountCode: '1201',
            debtReminderEnabled: false,
            debtReminderFrequency: 'none',
            debtReminderChannel: 'whatsapp',
            debtNotifyStaff: false,
            nextReminderDate: '',
            lastReminderSentAt: '',
            debtReminderNote: '',
            notes: `تم فتح الحساب تلقائياً عند تسليم بطاقة الصيانة ${ticketNo} بالآجل`,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      const isSupplierParty = resolvedPartyMatch?.partyType === 'supplier';
      const rawNotes = clampStr(input.notes, 500);
      const finalNotes =
        isDeliveredNow && remainingAmount > 0
          ? clampStr(
              `${rawNotes ? `${rawNotes} | ` : ''}تم التسليم ${
                isSupplierParty ? 'للمورد' : 'للزبون'
              } آجل — متبقي ${formatMoney(remainingAmount, repairCurrency)}`,
              500
            )
          : rawNotes;

      const repairPayload = {
        ownerId: uid,
        ticketNo,
        cardType: input.cardType,
        customerId: resolvedCustomerId,
        customerName: cleanCustomerName,
        customerPhone: cleanCustomerPhone,
        deviceBrand: clampStr(input.deviceBrand, 80),
        deviceModel: clampStr(input.deviceModel, 120),
        imei: clampStr(input.imei, 40),
        passcode: clampStr(input.passcode, 40),
        accessoriesReceived: clampStr(input.accessoriesReceived, 200),
        reportedFault: clampStr(input.reportedFault, 500),
        technicalDiagnosis: clampStr(input.technicalDiagnosis, 500),
        technicianName: clampStr(input.technicianName || activeSettings.technicians[0] || '', 80),
        status: (isDeliveredNow ? 'delivered' : 'received') as RepairStatus,
        estimatedCost: Math.max(0, Number(input.estimatedCost) || totalCost),
        partsCost,
        laborCost,
        totalCost,
        advancePaid,
        remainingAmount,
        currency: repairCurrency,
        exchangeRate,
        warrantyDays: Math.max(0, Number(input.warrantyDays) || 30),
        partsUsed: input.partsUsed.slice(0, 20),
        expectedDeliveryDate: clampStr(input.expectedDeliveryDate || todayDate, 32),
        deliveredAt: isDeliveredNow ? todayDate : '',
        parentTicketNo: clampStr(input.parentTicketNo, 40),
        smsNotified: false,
        recordedBy: operatorLabel,
        notes: finalNotes,
        createdAt: now,
        updatedAt: now,
      };
      batch.set(doc(db, 'repairs', id), repairPayload);

      // Deduct spare parts from any warehouse atomically via Firestore increment (allows negative stockQty)
      const currentRepairProducts =
        latestProductsRef.current.length > 0 ? latestProductsRef.current : products;
      const repairPartsDeltaMap = new Map<string, number>();
      for (const part of input.partsUsed) {
        if (!part.productId || !part.qty) continue;
        repairPartsDeltaMap.set(
          part.productId,
          Number(((repairPartsDeltaMap.get(part.productId) || 0) - part.qty).toFixed(2))
        );
      }
      for (const [prodId, qtyDelta] of repairPartsDeltaMap.entries()) {
        if (qtyDelta === 0) continue;
        const prod = currentRepairProducts.find((p) => p.id === prodId);
        if (prod) {
          batch.update(doc(db, 'products', prod.id), {
            stockQty: atomicIncrement(qtyDelta),
            updatedAt: now,
          });
        }
      }

      // If IMEI exists in tracker, mark as in_repair (unless already delivered)
      if (!isDeliveredNow && input.imei && input.imei.trim().length >= 4) {
        const imeiRec = imeis.find((r) => r.imei === input.imei?.trim());
        if (imeiRec) {
          batch.update(doc(db, 'imeis', imeiRec.id), {
            status: 'in_repair',
            notes: `بطاقة صيانة ${ticketNo}`,
            updatedAt: now,
          });
        }
      }

      const fxTag =
        repairCurrency !== baseCur
          ? ` — ${formatMoney(totalCost, repairCurrency)} @ ${exchangeRate}`
          : '';

      if (isDeliveredNow) {
        // Post complete delivery entry (cash collected + deferred AR 1201 / AP 2101 + revenue 4102 + parts COGS)
        const rawPartsCost = Number(input.partsUsed.reduce((s, p) => s + p.qty * p.cost, 0).toFixed(2));
        const cashCode = '1101';
        const cashName = 'الصندوق';
        const defaultCtrlCode = isSupplierParty ? '2101' : '1201';
        const preferredCtrlCode = resolvedPartyMatch?.accountCode?.trim() || defaultCtrlCode;
        const partyCtrlAcc =
          findAccountByCode(preferredCtrlCode) || findAccountByCode(defaultCtrlCode);
        const resolvedCtrlCode = partyCtrlAcc?.code || defaultCtrlCode;
        const resolvedCtrlName =
          partyCtrlAcc?.name ||
          (resolvedCtrlCode === '2101'
            ? 'ذمم الموردين (الدائنون)'
            : 'ذمم العملاء (المدينون)');

        const lines: VoucherLine[] = [];
        if (baseAdvance > 0) {
          lines.push({
            accountCode: cashCode,
            accountName: cashName,
            debit: baseAdvance,
            credit: 0,
            ...(repairCurrency !== baseCur
              ? { currency: repairCurrency, nativeAmount: advancePaid }
              : {}),
            memo: `تحصيل نقدي عند التسليم ${ticketNo}`,
          });
        }
        if (baseDeferred > 0) {
          lines.push({
            accountCode: resolvedCtrlCode,
            accountName: resolvedCtrlName,
            debit: baseDeferred,
            credit: 0,
            ...(repairCurrency !== baseCur
              ? { currency: repairCurrency, nativeAmount: remainingAmount }
              : {}),
            ...(resolvedCustomerId ? { partyId: resolvedCustomerId } : {}),
            partyName: cleanCustomerName,
            memo: isSupplierParty
              ? `عمل صيانة آجل على حساب المورد ${ticketNo} — ${cleanCustomerName}`
              : `آجل خدمة صيانة ${ticketNo} — ${cleanCustomerName}`,
          });
        }
        if (fxRevenue > 0) {
          lines.push({
            accountCode: '4102',
            accountName: 'إيرادات ورشة الصيانة',
            debit: 0,
            credit: fxRevenue,
            ...(repairCurrency !== baseCur
              ? { currency: repairCurrency, nativeAmount: totalCost }
              : {}),
            memo: `صيانة ${clampStr(input.deviceModel, 80)}`,
          });
        }
        if (rawPartsCost > 0) {
          lines.push({
            accountCode: '5102',
            accountName: 'تكلفة قطع غيار الصيانة',
            debit: rawPartsCost,
            credit: 0,
            memo: `قطع مستبدلة ${ticketNo}`,
          });
          lines.push({
            accountCode: '1302',
            accountName: 'مخزون قطع غيار الصيانة',
            debit: 0,
            credit: rawPartsCost,
            memo: `صرف قطع ${ticketNo}`,
          });
        }

        if (lines.length > 0) {
          const vchId = makeId('vch');
          batch.set(doc(db, 'vouchers', vchId), {
            ownerId: uid,
            voucherNo: getNextUniqueVoucherNo(vouchers),
            voucherType: baseAdvance > 0 ? 'receipt' : 'journal',
            sourceModule: 'repair',
            sourceRef: ticketNo,
            date: todayDate,
            currency: repairCurrency,
            totalAmount: Number((fxRevenue + rawPartsCost).toFixed(2)),
            ...(repairCurrency !== baseCur ? { nativeAmount: totalCost } : {}),
            description: clampStr(
              remainingAmount > 0
                ? `تسليم صيانة آجل ${ticketNo} — ${
                    isSupplierParty ? 'المورد ' : ''
                  }${cleanCustomerName}${fxTag}`
                : `تسليم وتحصيل صيانة ${ticketNo} — ${
                    isSupplierParty ? 'المورد ' : ''
                  }${cleanCustomerName}${fxTag}`,
              400
            ),
            cashbox: 'main',
            ...(resolvedCustomerId ? { partyId: resolvedCustomerId } : {}),
            partyName: cleanCustomerName,
            partyPhone: cleanCustomerPhone,
            lines,
            status: 'posted',
            sourcePlatform: currentDevice.platform,
            recordedBy: operatorLabel,
            createdAt: now,
            updatedAt: now,
          });
        }

        const cashAcc = findAccountByCode(cashCode);
        const revAcc = findAccountByCode('4102');
        const cogsAcc = findAccountByCode('5102');
        const stockAcc = findAccountByCode('1302');
        if (cashAcc && baseAdvance > 0) {
          batch.update(doc(db, 'accounts', cashAcc.id), {
            balance: atomicIncrement(baseAdvance),
            updatedAt: now,
          });
        }
        if (partyCtrlAcc && baseDeferred > 0) {
          const isDebitNormal =
            partyCtrlAcc.type === 'asset' || partyCtrlAcc.type === 'expense';
          batch.update(doc(db, 'accounts', partyCtrlAcc.id), {
            balance: atomicIncrement(isDebitNormal ? baseDeferred : -baseDeferred),
            updatedAt: now,
          });
        }
        if (revAcc && fxRevenue > 0) {
          batch.update(doc(db, 'accounts', revAcc.id), {
            balance: atomicIncrement(fxRevenue),
            updatedAt: now,
          });
        }
        if (cogsAcc && rawPartsCost > 0) {
          batch.update(doc(db, 'accounts', cogsAcc.id), {
            balance: atomicIncrement(rawPartsCost),
            updatedAt: now,
          });
        }
        if (stockAcc && rawPartsCost > 0) {
          batch.update(doc(db, 'accounts', stockAcc.id), {
            balance: atomicIncrement(-rawPartsCost),
            updatedAt: now,
          });
        }
      } else if (baseAdvance > 0) {
        // Not delivered yet: post advance payment receipt voucher if > 0
        const cashCode = '1101';
        const cashName = 'الصندوق';
        const vchId = makeId('vch');
        batch.set(doc(db, 'vouchers', vchId), {
          ownerId: uid,
          voucherNo: getNextUniqueVoucherNo(vouchers),
          voucherType: 'receipt',
          sourceModule: 'repair',
          sourceRef: ticketNo,
          date: todayDate,
          currency: repairCurrency,
          totalAmount: baseAdvance,
          ...(repairCurrency !== baseCur ? { nativeAmount: advancePaid } : {}),
          description: clampStr(
            `عربون بطاقة صيانة ${ticketNo} — ${cleanCustomerName}${
              repairCurrency !== baseCur
                ? ` (${formatMoney(advancePaid, repairCurrency)} @ ${exchangeRate})`
                : ''
            }`,
            400
          ),
          cashbox: 'main',
          partyName: cleanCustomerName,
          lines: [
            {
              accountCode: cashCode,
              accountName: cashName,
              debit: baseAdvance,
              credit: 0,
              ...(repairCurrency !== baseCur
                ? { currency: repairCurrency, nativeAmount: advancePaid }
                : {}),
              memo: 'دفعة مقدمة صيانة',
            },
            {
              accountCode: '4102',
              accountName: 'إيرادات ورشة الصيانة',
              debit: 0,
              credit: baseAdvance,
              ...(repairCurrency !== baseCur
                ? { currency: repairCurrency, nativeAmount: advancePaid }
                : {}),
              memo: ticketNo,
            },
          ],
          status: 'posted',
          sourcePlatform: currentDevice.platform,
          recordedBy: operatorLabel,
          createdAt: now,
          updatedAt: now,
        });
        const cashAcc = findAccountByCode(cashCode);
        const revAcc = findAccountByCode('4102');
        if (cashAcc) {
          batch.update(doc(db, 'accounts', cashAcc.id), {
            balance: atomicIncrement(baseAdvance),
            updatedAt: now,
          });
        }
        if (revAcc) {
          batch.update(doc(db, 'accounts', revAcc.id), {
            balance: atomicIncrement(baseAdvance),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        if (repairPartsDeltaMap.size > 0) {
          const applyRepairStockPatch = (list: Product[]): Product[] =>
            list.map((p) => {
              const delta = repairPartsDeltaMap.get(p.id) || 0;
              if (delta === 0) return p;
              return {
                ...p,
                stockQty: Number((Number(p.stockQty || 0) + delta).toFixed(2)),
              };
            });
          latestProductsRef.current = applyRepairStockPatch(latestProductsRef.current);
          setProducts((prev) => applyRepairStockPatch(prev));
        }
        const createdRepair = { id, ...repairPayload } as RepairCard;
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'بطاقة صيانة',
          docRef: createdRepair.ticketNo,
          partyName: createdRepair.customerName,
          partyPhone: createdRepair.customerPhone,
          amount: createdRepair.totalCost,
          currency: createdRepair.currency || activeSettings.baseCurrency,
          paidAmount: createdRepair.advancePaid,
          remainingAmount: createdRepair.remainingAmount,
          details: `${createdRepair.deviceModel} — ${createdRepair.reportedFault}`,
          recordedBy: operatorLabel,
        });
        return createdRepair;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `repairs/${id}`);
        return undefined;
      }
    },
    [uid, repairs.length, vouchers, products, imeis, parties, activeSettings, findAccountByCode, currentDevice.platform, operatorLabel]
  );

  const updateRepairCard = useCallback(
    async (
      repair: RepairCard,
      patch: {
        cardType?: RepairCardType;
        customerId?: string;
        customerName?: string;
        customerPhone?: string;
        deviceBrand?: string;
        deviceModel?: string;
        imei?: string;
        passcode?: string;
        accessoriesReceived?: string;
        reportedFault?: string;
        status?: RepairStatus;
        technicalDiagnosis?: string;
        technicianName?: string;
        estimatedCost?: number;
        laborCost?: number;
        advancePaid?: number;
        partsUsed?: RepairPart[];
        warrantyDays?: number;
        expectedDeliveryDate?: string;
        deliveredAt?: string;
        parentTicketNo?: string;
        smsNotified?: boolean;
        notes?: string;
        currency?: CurrencyCode;
        exchangeRate?: number;
        deliveryPaymentMode?: 'cash' | 'credit';
        deliveryPaidAmount?: number;
      },
      newlyAddedPart?: RepairPart
    ) => {
      if (!uid) return;
      const batch = writeBatch(db);
      const now = serverTimestamp();

      const baseCur = activeSettings.baseCurrency || 'YER';
      const todayDate = todayISO();
      const { rates: effectiveRates } = getEffectiveRatesForDate(activeSettings, todayDate);
      const prevCurrency: CurrencyCode =
        repair.currency === 'YER' || repair.currency === 'SAR' || repair.currency === 'USD'
          ? repair.currency
          : baseCur;
      const prevExchangeRate =
        prevCurrency === baseCur
          ? 1
          : normalizeExchangeRateValue(
              repair.exchangeRate ?? effectiveRates[prevCurrency],
              prevCurrency,
              baseCur
            );
      const nextCurrency: CurrencyCode =
        patch.currency === 'YER' || patch.currency === 'SAR' || patch.currency === 'USD'
          ? patch.currency
          : prevCurrency;
      const rawNextFx =
        nextCurrency === baseCur
          ? 1
          : normalizeExchangeRateValue(
              patch.exchangeRate ??
                (nextCurrency === repair.currency ? repair.exchangeRate : undefined) ??
                effectiveRates[nextCurrency],
              nextCurrency,
              baseCur
            );
      const nextExchangeRate = Number(rawNextFx.toFixed(4));

      const nextCardType = patch.cardType ?? repair.cardType;
      const nextCustomerName = clampStr(
        patch.customerName !== undefined
          ? String(patch.customerName || '').trim() || repair.customerName
          : repair.customerName,
        120
      );
      const nextCustomerPhone = clampStr(
        patch.customerPhone !== undefined ? patch.customerPhone : repair.customerPhone,
        40
      );
      const nextDeviceBrand = clampStr(
        patch.deviceBrand !== undefined ? patch.deviceBrand : repair.deviceBrand,
        80
      );
      const nextDeviceModel = clampStr(
        patch.deviceModel !== undefined
          ? String(patch.deviceModel || '').trim() || repair.deviceModel
          : repair.deviceModel,
        120
      );
      const nextImei = clampStr(patch.imei !== undefined ? patch.imei : repair.imei, 40);
      const nextPasscode = clampStr(patch.passcode !== undefined ? patch.passcode : repair.passcode, 40);
      const nextAccessories = clampStr(
        patch.accessoriesReceived !== undefined ? patch.accessoriesReceived : repair.accessoriesReceived,
        200
      );
      const nextReportedFault = clampStr(
        patch.reportedFault !== undefined
          ? String(patch.reportedFault || '').trim() || repair.reportedFault
          : repair.reportedFault,
        500
      );
      const nextParentTicketNo = clampStr(
        patch.parentTicketNo !== undefined ? patch.parentTicketNo : repair.parentTicketNo,
        40
      );

      const nextParts = patch.partsUsed ?? repair.partsUsed;
      const nextPartsCost = Number(nextParts.reduce((s, p) => s + p.qty * p.price, 0).toFixed(2));
      const nextEstimated =
        patch.estimatedCost !== undefined
          ? Math.max(0, Number(patch.estimatedCost) || 0)
          : repair.estimatedCost ?? 0;
      const nextLabor =
        patch.laborCost !== undefined
          ? Math.max(0, Number(patch.laborCost) || 0)
          : repair.laborCost ?? 0;
      const nextAdvanceBase =
        patch.advancePaid !== undefined
          ? Math.max(0, Number(patch.advancePaid) || 0)
          : repair.advancePaid;
      const nextTotal =
        nextPartsCost + nextLabor > 0
          ? Number((nextPartsCost + nextLabor).toFixed(2))
          : nextEstimated > 0
          ? Number(nextEstimated.toFixed(2))
          : repair.totalCost;
      const nextRemaining = Number(Math.max(0, nextTotal - nextAdvanceBase).toFixed(2));
      const nextStatus = patch.status ?? repair.status;

      const isDeliveringNow = nextStatus === 'delivered' && repair.status !== 'delivered';
      const isCreditDelivery = isDeliveringNow && patch.deliveryPaymentMode === 'credit';
      const collectAtDelivery = isDeliveringNow
        ? isCreditDelivery
          ? Number(
              Math.min(nextRemaining, Math.max(0, Number(patch.deliveryPaidAmount) || 0)).toFixed(2)
            )
          : nextRemaining
        : 0;
      const deferredAmt = isCreditDelivery
        ? Number(Math.max(0, nextRemaining - collectAtDelivery).toFixed(2))
        : 0;
      const baseCollect = convertToBase(collectAtDelivery, nextExchangeRate);
      const baseDeferred = convertToBase(deferredAmt, nextExchangeRate);

      // Resolve or create Party (Customer or Supplier) when delivering with a deferred/credit balance
      let resolvedCustomerId = clampStr(
        patch.customerId !== undefined ? patch.customerId : repair.customerId,
        128
      );
      let resolvedPartyMatch = resolvedCustomerId
        ? parties.find((p) => p.id === resolvedCustomerId)
        : undefined;
      if (isCreditDelivery && deferredAmt > 0) {
        const cleanPhone = nextCustomerPhone.replace(/\s+/g, '');
        const cleanName = nextCustomerName.toLowerCase();
        const matchedParty =
          resolvedPartyMatch ||
          (cleanPhone
            ? parties.find(
                (p) => (p.phone || '').replace(/\s+/g, '') === cleanPhone
              )
            : undefined) ||
          parties.find(
            (p) => String(p?.name || '').trim().toLowerCase() === cleanName
          );

        if (matchedParty) {
          resolvedPartyMatch = matchedParty;
          resolvedCustomerId = matchedParty.id;
          batch.update(doc(db, 'parties', matchedParty.id), {
            balance: atomicIncrement(baseDeferred),
            updatedAt: now,
          });
        } else {
          const newPartyId = makeId('pty');
          resolvedCustomerId = newPartyId;
          batch.set(doc(db, 'parties', newPartyId), {
            ownerId: uid,
            partyType: 'customer',
            name: clampStr(nextCustomerName || 'عميل صيانة', 120),
            phone: nextCustomerPhone,
            email: '',
            address: '',
            priceTier: 'retail',
            category: 'عام',
            creditLimit: 0,
            loyaltyPoints: 0,
            balance: baseDeferred,
            openingBalances: { YER: 0, SAR: 0, USD: 0 },
            accountCode: '1201',
            debtReminderEnabled: false,
            debtReminderFrequency: 'none',
            debtReminderChannel: 'whatsapp',
            debtNotifyStaff: false,
            nextReminderDate: '',
            lastReminderSentAt: '',
            debtReminderNote: '',
            notes: `تم فتح الحساب تلقائياً عند تسليم بطاقة الصيانة ${repair.ticketNo} بالآجل`,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      const isSupplierParty = resolvedPartyMatch?.partyType === 'supplier';
      const baseNotes = clampStr(patch.notes ?? repair.notes, 500);
      const deliveryNote =
        isCreditDelivery && deferredAmt > 0
          ? clampStr(
              `${baseNotes ? `${baseNotes} | ` : ''}تم تسليم الجهاز آجل — متبقي ${formatMoney(
                deferredAmt,
                nextCurrency
              )} على حساب ${isSupplierParty ? 'المورد' : 'العميل'}`,
              500
            )
          : baseNotes;

      const resolvedDeliveredAt =
        patch.deliveredAt !== undefined
          ? clampStr(patch.deliveredAt, 32)
          : isDeliveringNow
          ? todayDate
          : nextStatus === 'delivered'
          ? repair.deliveredAt || todayDate
          : '';

      const finalAdvancePaid = isDeliveringNow
        ? Number((nextAdvanceBase + collectAtDelivery).toFixed(2))
        : Number(nextAdvanceBase.toFixed(2));

      const finalRemainingAmount = isDeliveringNow
        ? deferredAmt
        : Number(Math.max(0, nextTotal - finalAdvancePaid).toFixed(2));

      batch.update(doc(db, 'repairs', repair.id), {
        cardType: nextCardType,
        status: nextStatus,
        customerId: resolvedCustomerId,
        customerName: nextCustomerName,
        customerPhone: nextCustomerPhone,
        deviceBrand: nextDeviceBrand,
        deviceModel: nextDeviceModel,
        imei: nextImei,
        passcode: nextPasscode,
        accessoriesReceived: nextAccessories,
        reportedFault: nextReportedFault,
        technicalDiagnosis: clampStr(patch.technicalDiagnosis ?? repair.technicalDiagnosis, 500),
        technicianName: clampStr(patch.technicianName ?? repair.technicianName, 80),
        partsUsed: nextParts.slice(0, 20),
        estimatedCost: Number(nextEstimated.toFixed(2)),
        partsCost: nextPartsCost,
        laborCost: Number(nextLabor.toFixed(2)),
        totalCost: nextTotal,
        remainingAmount: finalRemainingAmount,
        advancePaid: finalAdvancePaid,
        currency: nextCurrency,
        exchangeRate: nextExchangeRate,
        warrantyDays: Math.max(0, Number(patch.warrantyDays ?? repair.warrantyDays) || 0),
        expectedDeliveryDate: clampStr(patch.expectedDeliveryDate ?? repair.expectedDeliveryDate, 32),
        deliveredAt: resolvedDeliveredAt,
        parentTicketNo: nextParentTicketNo,
        smsNotified: patch.smsNotified ?? repair.smsNotified ?? false,
        ...(isPhoneOperator ? { recordedBy: editOperatorLabel } : {}),
        notes: deliveryNote,
        updatedAt: now,
      });

      // Reconcile spare-parts stock from any warehouse when single part added OR full partsUsed edited (allows negative stockQty)
      const currentEditRepairProducts =
        latestProductsRef.current.length > 0 ? latestProductsRef.current : products;
      const repairStockDeltaMap = new Map<string, number>();
      if (newlyAddedPart) {
        if (newlyAddedPart.productId && newlyAddedPart.qty) {
          const prod = currentEditRepairProducts.find((p) => p.id === newlyAddedPart.productId);
          if (prod) {
            const delta = Number((-newlyAddedPart.qty).toFixed(2));
            repairStockDeltaMap.set(prod.id, delta);
            batch.update(doc(db, 'products', prod.id), {
              stockQty: atomicIncrement(delta),
              updatedAt: now,
            });
          }
        }
      } else if (patch.partsUsed !== undefined) {
        const oldQtyMap = new Map<string, number>();
        for (const p of repair.partsUsed || []) {
          if (!p.productId) continue;
          oldQtyMap.set(p.productId, (oldQtyMap.get(p.productId) || 0) + (Number(p.qty) || 0));
        }
        const newQtyMap = new Map<string, number>();
        for (const p of nextParts || []) {
          if (!p.productId) continue;
          newQtyMap.set(p.productId, (newQtyMap.get(p.productId) || 0) + (Number(p.qty) || 0));
        }
        const allProductIds = new Set([...oldQtyMap.keys(), ...newQtyMap.keys()]);
        for (const prodId of allProductIds) {
          const stockDelta = Number(
            ((oldQtyMap.get(prodId) || 0) - (newQtyMap.get(prodId) || 0)).toFixed(2)
          );
          if (stockDelta === 0) continue;
          const prod = currentEditRepairProducts.find((p) => p.id === prodId);
          if (prod) {
            repairStockDeltaMap.set(prod.id, stockDelta);
            batch.update(doc(db, 'products', prod.id), {
              stockQty: atomicIncrement(stockDelta),
              updatedAt: now,
            });
          }
        }
      }

      // If advancePaid (or currency/FX) was adjusted outside of delivery, keep cashbox, repair revenue, AND voucher ledger in sync
      if (
        !isDeliveringNow &&
        (patch.advancePaid !== undefined || patch.currency !== undefined || patch.exchangeRate !== undefined)
      ) {
        const oldBaseAdvance = convertToBase(repair.advancePaid, prevExchangeRate);
        const newBaseAdvance = convertToBase(nextAdvanceBase, nextExchangeRate);
        const advDeltaBase = Number((newBaseAdvance - oldBaseAdvance).toFixed(2));
        if (Math.abs(advDeltaBase) >= 0.01) {
          const cashAcc = findAccountByCode('1101');
          const revAcc = findAccountByCode('4102');
          if (cashAcc) {
            batch.update(doc(db, 'accounts', cashAcc.id), {
              balance: atomicIncrement(advDeltaBase),
              updatedAt: now,
            });
          }
          if (revAcc) {
            batch.update(doc(db, 'accounts', revAcc.id), {
              balance: atomicIncrement(advDeltaBase),
              updatedAt: now,
            });
          }

          const existingAdvVoucher = vouchers.find(
            (v) =>
              v.status !== 'reversed' &&
              v.sourceModule === 'repair' &&
              String(v.sourceRef || '').trim() === String(repair.ticketNo || '').trim()
          );
          if (newBaseAdvance > 0) {
            const advLines: VoucherLine[] = [
              {
                accountCode: '1101',
                accountName: 'الصندوق',
                debit: newBaseAdvance,
                credit: 0,
                ...(nextCurrency !== baseCur
                  ? { currency: nextCurrency, nativeAmount: nextAdvanceBase }
                  : {}),
                memo: 'دفعة مقدمة صيانة',
              },
              {
                accountCode: '4102',
                accountName: 'إيرادات ورشة الصيانة',
                debit: 0,
                credit: newBaseAdvance,
                ...(nextCurrency !== baseCur
                  ? { currency: nextCurrency, nativeAmount: nextAdvanceBase }
                  : {}),
                memo: repair.ticketNo,
              },
            ];
            if (existingAdvVoucher) {
              batch.update(doc(db, 'vouchers', existingAdvVoucher.id), {
                currency: nextCurrency,
                totalAmount: newBaseAdvance,
                ...(nextCurrency !== baseCur ? { nativeAmount: nextAdvanceBase } : {}),
                lines: advLines,
                updatedAt: now,
              });
            } else {
              const vchId = makeId('vch');
              batch.set(doc(db, 'vouchers', vchId), {
                ownerId: uid,
                voucherNo: getNextUniqueVoucherNo(vouchers),
                voucherType: 'receipt',
                sourceModule: 'repair',
                sourceRef: repair.ticketNo,
                date: todayDate,
                currency: nextCurrency,
                totalAmount: newBaseAdvance,
                ...(nextCurrency !== baseCur ? { nativeAmount: nextAdvanceBase } : {}),
                description: clampStr(`عربون بطاقة صيانة ${repair.ticketNo} — ${nextCustomerName}`, 400),
                cashbox: 'main',
                partyName: nextCustomerName,
                lines: advLines,
                status: 'posted',
                sourcePlatform: currentDevice.platform,
                recordedBy: operatorLabel,
                createdAt: now,
                updatedAt: now,
              });
            }
          } else if (existingAdvVoucher) {
            batch.delete(doc(db, 'vouchers', existingAdvVoucher.id));
          }
        }
      }

      // On delivery, post cash collected + any deferred credit balance to AR (1201) / AP (2101) + spare parts COGS
      if (isDeliveringNow) {
        const collectNative = collectAtDelivery;
        const revenueNative = Number((collectNative + deferredAmt).toFixed(2));
        const fxRevenue = Number((baseCollect + baseDeferred).toFixed(2));
        const rawPartsCost = Number(nextParts.reduce((s, p) => s + p.qty * p.cost, 0).toFixed(2));
        const cashCode = '1101';
        const cashName = 'الصندوق';
        const defaultCtrlCode = isSupplierParty ? '2101' : '1201';
        const preferredCtrlCode = resolvedPartyMatch?.accountCode?.trim() || defaultCtrlCode;
        const partyCtrlAcc =
          findAccountByCode(preferredCtrlCode) || findAccountByCode(defaultCtrlCode);
        const resolvedCtrlCode = partyCtrlAcc?.code || defaultCtrlCode;
        const resolvedCtrlName =
          partyCtrlAcc?.name ||
          (resolvedCtrlCode === '2101'
            ? 'ذمم الموردين (الدائنون)'
            : 'ذمم العملاء (المدينون)');

        const lines: VoucherLine[] = [];
        if (baseCollect > 0) {
          lines.push({
            accountCode: cashCode,
            accountName: cashName,
            debit: baseCollect,
            credit: 0,
            ...(nextCurrency !== baseCur
              ? { currency: nextCurrency, nativeAmount: collectNative }
              : {}),
            memo: `تسليم بطاقة ${repair.ticketNo}`,
          });
        }
        if (baseDeferred > 0) {
          lines.push({
            accountCode: resolvedCtrlCode,
            accountName: resolvedCtrlName,
            debit: baseDeferred,
            credit: 0,
            ...(nextCurrency !== baseCur
              ? { currency: nextCurrency, nativeAmount: deferredAmt }
              : {}),
            ...(resolvedCustomerId ? { partyId: resolvedCustomerId } : {}),
            partyName: nextCustomerName,
            memo: isSupplierParty
              ? `عمل صيانة آجل على حساب المورد ${repair.ticketNo} — ${nextCustomerName}`
              : `متبقي آجل صيانة ${repair.ticketNo} — ${nextCustomerName}`,
          });
        }
        if (fxRevenue > 0) {
          lines.push({
            accountCode: '4102',
            accountName: 'إيرادات ورشة الصيانة',
            debit: 0,
            credit: fxRevenue,
            ...(nextCurrency !== baseCur
              ? { currency: nextCurrency, nativeAmount: revenueNative }
              : {}),
            memo: `صيانة ${nextDeviceModel}`,
          });
        }
        if (rawPartsCost > 0) {
          lines.push({
            accountCode: '5102',
            accountName: 'تكلفة قطع غيار الصيانة',
            debit: rawPartsCost,
            credit: 0,
            memo: `قطع مستبدلة ${repair.ticketNo}`,
          });
          lines.push({
            accountCode: '1302',
            accountName: 'مخزون قطع غيار الصيانة',
            debit: 0,
            credit: rawPartsCost,
            memo: `صرف قطع ${repair.ticketNo}`,
          });
        }

        const fxTag =
          nextCurrency !== baseCur && revenueNative > 0
            ? ` — ${formatMoney(revenueNative, nextCurrency)} @ ${nextExchangeRate}`
            : '';

        if (lines.length > 0) {
          const vchId = makeId('vch');
          batch.set(doc(db, 'vouchers', vchId), {
            ownerId: uid,
            voucherNo: getNextUniqueVoucherNo(vouchers),
            voucherType: deferredAmt > 0 && collectNative === 0 ? 'journal' : 'receipt',
            sourceModule: 'repair',
            sourceRef: repair.ticketNo,
            date: todayDate,
            currency: nextCurrency,
            totalAmount: fxRevenue > 0 ? fxRevenue : rawPartsCost,
            ...(nextCurrency !== baseCur && revenueNative > 0 ? { nativeAmount: revenueNative } : {}),
            description: clampStr(
              deferredAmt > 0
                ? `تسليم صيانة آجل ${repair.ticketNo} — ${
                    isSupplierParty ? 'المورد ' : ''
                  }${nextCustomerName} (متبقي على الحساب ${formatMoney(deferredAmt, nextCurrency)})${fxTag}`
                : `تسوية وتسليم صيانة ${repair.ticketNo} — ${
                    isSupplierParty ? 'المورد ' : ''
                  }${nextCustomerName}${fxTag}`,
              400
            ),
            cashbox: 'main',
            ...(resolvedCustomerId ? { partyId: resolvedCustomerId } : {}),
            partyName: nextCustomerName,
            partyPhone: nextCustomerPhone,
            lines,
            status: 'posted',
            sourcePlatform: currentDevice.platform,
            recordedBy: operatorLabel,
            createdAt: now,
            updatedAt: now,
          });
        }

        const cashAcc = findAccountByCode(cashCode);
        const revAcc = findAccountByCode('4102');
        const partsExpAcc = findAccountByCode('5102');
        const partsInvAcc = findAccountByCode('1302');
        if (cashAcc && baseCollect > 0) {
          batch.update(doc(db, 'accounts', cashAcc.id), {
            balance: atomicIncrement(baseCollect),
            updatedAt: now,
          });
        }
        if (partyCtrlAcc && baseDeferred > 0) {
          const isDebitNormal =
            partyCtrlAcc.type === 'asset' || partyCtrlAcc.type === 'expense';
          batch.update(doc(db, 'accounts', partyCtrlAcc.id), {
            balance: atomicIncrement(isDebitNormal ? baseDeferred : -baseDeferred),
            updatedAt: now,
          });
        }
        if (revAcc && fxRevenue > 0) {
          batch.update(doc(db, 'accounts', revAcc.id), {
            balance: atomicIncrement(fxRevenue),
            updatedAt: now,
          });
        }
        if (partsExpAcc && rawPartsCost > 0) {
          batch.update(doc(db, 'accounts', partsExpAcc.id), {
            balance: atomicIncrement(rawPartsCost),
            updatedAt: now,
          });
        }
        if (partsInvAcc && rawPartsCost > 0) {
          batch.update(doc(db, 'accounts', partsInvAcc.id), {
            balance: atomicIncrement(-rawPartsCost),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        if (repairStockDeltaMap.size > 0) {
          const applyRepairStockPatch = (list: Product[]): Product[] =>
            list.map((p) => {
              const delta = repairStockDeltaMap.get(p.id) || 0;
              if (delta === 0) return p;
              return {
                ...p,
                stockQty: Number((Number(p.stockQty || 0) + delta).toFixed(2)),
              };
            });
          latestProductsRef.current = applyRepairStockPatch(latestProductsRef.current);
          setProducts((prev) => applyRepairStockPatch(prev));
        }
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'update',
          operationLabel: `تحديث بطاقة صيانة (${REPAIR_STATUS_LABELS[nextStatus] || nextStatus})`,
          docRef: repair.ticketNo,
          partyName: nextCustomerName,
          partyPhone: nextCustomerPhone,
          amount: nextTotal,
          currency: nextCurrency,
          paidAmount: finalAdvancePaid,
          remainingAmount: finalRemainingAmount,
          details: `${nextDeviceModel} — ${REPAIR_STATUS_LABELS[nextStatus] || nextStatus}`,
          recordedBy: operatorLabel,
          sentToParty: Boolean(nextStatus === 'ready' && activeSettings.whatsappAutoSendRepairReady && nextCustomerPhone),
        });
        recordAuditLog(
          'update',
          'ورشة الصيانة',
          `تعديل بطاقة الصيانة ${repair.ticketNo} — ${nextCustomerName} (${nextDeviceModel})`,
          repair.ticketNo
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `repairs/${repair.id}`);
      }
    },
    [uid, products, parties, vouchers, activeSettings, findAccountByCode, currentDevice.platform, operatorLabel, recordAuditLog]
  );

  const deleteRepairCard = useCallback(
    async (repair: RepairCard): Promise<void> => {
      if (!uid) return;
      const batch = writeBatch(db);
      const now = serverTimestamp();

      // 1. Delete the repair card document
      batch.delete(doc(db, 'repairs', repair.id));

      // 2. Return used spare parts quantities back to inventory
      const currentDeleteRepairProducts =
        latestProductsRef.current.length > 0 ? latestProductsRef.current : products;
      const partsReturnMap = new Map<string, number>();
      for (const part of repair.partsUsed || []) {
        if (!part.productId) continue;
        partsReturnMap.set(
          part.productId,
          Number(((partsReturnMap.get(part.productId) || 0) + (Number(part.qty) || 0)).toFixed(2))
        );
      }
      for (const [productId, qtyToReturn] of partsReturnMap.entries()) {
        if (qtyToReturn <= 0) continue;
        const prod = currentDeleteRepairProducts.find((p) => p.id === productId);
        if (prod) {
          batch.update(doc(db, 'products', prod.id), {
            stockQty: atomicIncrement(qtyToReturn),
            updatedAt: now,
          });
        }
      }

      // 3. Revert IMEI status if still marked in_repair for this card
      if (repair.imei && repair.imei.trim().length >= 4) {
        const imeiClean = repair.imei.trim();
        const imeiRec = imeis.find((r) => r.imei === imeiClean && r.status === 'in_repair');
        if (imeiRec) {
          batch.update(doc(db, 'imeis', imeiRec.id), {
            status: 'in_stock',
            notes: '',
            updatedAt: now,
          });
        }
      }

      // 4. Reverse deferred customer balance (in baseCurrency) if delivered on credit
      if (repair.status === 'delivered' && repair.remainingAmount > 0 && repair.customerId) {
        const party = parties.find((p) => p.id === repair.customerId);
        if (party) {
          const baseCur = activeSettings.baseCurrency || 'YER';
          const repCur = repair.currency || baseCur;
          const { rates: delRates } = getEffectiveRatesForDate(
            activeSettings,
            repair.deliveredAt || todayISO()
          );
          const repFx =
            repCur === baseCur
              ? 1
              : normalizeExchangeRateValue(
                  repair.exchangeRate ?? delRates[repCur],
                  repCur,
                  baseCur
                );
          const baseRemainingToReverse = convertToBase(repair.remainingAmount, repFx);
          batch.update(doc(db, 'parties', party.id), {
            balance: atomicIncrement(-baseRemainingToReverse),
            updatedAt: now,
          });
        }
      }

      // 5. Reverse linked repair vouchers and restore account balances
      const linkedVouchers = vouchers.filter(
        (v) => v.sourceModule === 'repair' && v.sourceRef === repair.ticketNo
      );
      const accReverseDeltas: Record<string, number> = {};
      for (const lv of linkedVouchers) {
        batch.delete(doc(db, 'vouchers', lv.id));
        for (const line of lv.lines || []) {
          const acc = findAccountByCode(line.accountCode);
          if (!acc) continue;
          const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
          const effect = isDebitNormal
            ? Number(line.debit || 0) - Number(line.credit || 0)
            : Number(line.credit || 0) - Number(line.debit || 0);
          accReverseDeltas[line.accountCode] = Number(
            ((accReverseDeltas[line.accountCode] || 0) - effect).toFixed(2)
          );
        }
      }

      // Also reverse spare-parts cost-of-goods accounting entry if delivered
      if (repair.status === 'delivered' && (repair.partsUsed || []).length > 0) {
        const rawPartsCost = Number(
          repair.partsUsed.reduce((s, p) => s + p.qty * p.cost, 0).toFixed(2)
        );
        if (rawPartsCost > 0) {
          accReverseDeltas['5102'] = Number(((accReverseDeltas['5102'] || 0) - rawPartsCost).toFixed(2));
          accReverseDeltas['1302'] = Number(((accReverseDeltas['1302'] || 0) + rawPartsCost).toFixed(2));
        }
      }

      for (const [code, delta] of Object.entries(accReverseDeltas)) {
        if (Math.abs(delta) < 0.005) continue;
        const acc = findAccountByCode(code);
        if (acc) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        if (partsReturnMap.size > 0) {
          const applyRepairReturnPatch = (list: Product[]): Product[] =>
            list.map((p) => {
              const qtyToReturn = partsReturnMap.get(p.id) || 0;
              if (qtyToReturn <= 0) return p;
              return {
                ...p,
                stockQty: Number((Number(p.stockQty || 0) + qtyToReturn).toFixed(2)),
              };
            });
          latestProductsRef.current = applyRepairReturnPatch(latestProductsRef.current);
          setProducts((prev) => applyRepairReturnPatch(prev));
        }
        await saveTrashSnapshot({
          entityType: 'repair',
          originalId: repair.id,
          title: `بطاقة صيانة ${repair.ticketNo} — ${repair.deviceModel}`,
          subtitle: `العميل: ${repair.customerName} · الهاتف: ${repair.customerPhone}`,
          amountSummary: formatMoney(repair.totalCost, repair.currency || activeSettings.baseCurrency),
          payload: repair as unknown as Record<string, unknown>,
        });
        await flushEmbeddedDbPersist();
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'delete',
          title: `حذف بطاقة صيانة (${repair.ticketNo})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: repair.ticketNo,
          details: [
            `رقم البطاقة: ${repair.ticketNo}`,
            `العميل: ${repair.customerName}`,
            `الجهاز: ${repair.deviceBrand} ${repair.deviceModel}`,
            `التكلفة: ${formatMoney(repair.totalCost, repair.currency || activeSettings.baseCurrency)}`,
          ],
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'delete',
          operationLabel: 'بطاقة صيانة',
          docRef: repair.ticketNo,
          partyName: repair.customerName,
          partyPhone: repair.customerPhone,
          amount: repair.totalCost,
          currency: repair.currency || activeSettings.baseCurrency,
          details: `${repair.deviceBrand || ''} ${repair.deviceModel}`.trim(),
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'delete',
          'ورشة الصيانة',
          `حذف بطاقة الصيانة ${repair.ticketNo} (${repair.customerName} — ${repair.deviceModel})`,
          repair.ticketNo
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `repairs/${repair.id}`);
      }
    },
    [
      uid,
      products,
      imeis,
      parties,
      vouchers,
      findAccountByCode,
      recordAuditLog,
      saveTrashSnapshot,
      activeSettings,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  // ---------------------------------------------------------------------------
  // Installments CRUD (Auto Schedule + Auto Receipt Voucher)
  // ---------------------------------------------------------------------------
  const createInstallmentContract = useCallback(
    async (input: {
      customerId?: string;
      customerName: string;
      customerPhone?: string;
      guarantorName?: string;
      guarantorPhone?: string;
      deviceName: string;
      imei?: string;
      totalPrice: number;
      downPayment: number;
      monthsCount: number;
      startDate?: string;
    }) => {
      if (!uid) return;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const id = makeId('ins');
      const contractNo = `INS-${new Date().getFullYear()}-${String(installments.length + 301)}`;
      const start = input.startDate || todayISO();

      const totalPrice = Math.max(0, Number(input.totalPrice) || 0);
      const downPayment = Math.min(totalPrice, Math.max(0, Number(input.downPayment) || 0));
      const financedAmount = Number(Math.max(0, totalPrice - downPayment).toFixed(2));
      const monthsCount = Math.min(48, Math.max(1, Math.round(Number(input.monthsCount) || 6)));
      const monthlyAmount = Number((financedAmount / monthsCount).toFixed(2));

      const schedule = Array.from({ length: monthsCount }, (_, i) => {
        const isLast = i === monthsCount - 1;
        const amt = isLast
          ? Number((financedAmount - monthlyAmount * (monthsCount - 1)).toFixed(2))
          : monthlyAmount;
        return {
          index: i + 1,
          dueDate: addMonthsISO(start, i + 1),
          amount: Math.max(0, amt),
          paidAmount: 0,
          status: 'pending' as const,
          paidDate: '',
        };
      });

      batch.set(doc(db, 'installments', id), {
        ownerId: uid,
        contractNo,
        invoiceNo: '',
        customerId: clampStr(input.customerId, 128),
        customerName: clampStr(input.customerName, 120),
        customerPhone: clampStr(input.customerPhone, 40),
        guarantorName: clampStr(input.guarantorName, 120),
        guarantorPhone: clampStr(input.guarantorPhone, 40),
        deviceName: clampStr(input.deviceName, 160),
        imei: clampStr(input.imei, 40),
        totalPrice,
        downPayment,
        financedAmount,
        monthsCount,
        monthlyAmount,
        paidTotal: downPayment,
        remainingTotal: financedAmount,
        nextDueDate: schedule[0]?.dueDate || start,
        status: financedAmount === 0 ? 'completed' : 'active',
        schedule,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      });

      // Post installment sale voucher
      const vchId = makeId('vch');
      const lines: VoucherLine[] = [];
      if (downPayment > 0) {
        lines.push({
          accountCode: '1101',
          accountName: 'الصندوق',
          debit: downPayment,
          credit: 0,
          memo: `دفعة مقدمة عقد ${contractNo}`,
        });
      }
      if (financedAmount > 0) {
        lines.push({
          accountCode: '1202',
          accountName: 'ذمم عقود التقسيط',
          debit: financedAmount,
          credit: 0,
          memo: `متبقي أقساط ${contractNo}`,
        });
      }
      lines.push({
        accountCode: '4101',
        accountName: 'مبيعات الهواتف والإلكترونيات',
        debit: 0,
        credit: totalPrice,
        memo: `بيع بالتقسيط ${input.deviceName}`,
      });

      batch.set(doc(db, 'vouchers', vchId), {
        ownerId: uid,
        voucherNo: getNextUniqueVoucherNo(vouchers),
        voucherType: 'journal',
        sourceModule: 'installment',
        sourceRef: contractNo,
        date: start,
        currency: activeSettings.baseCurrency,
        totalAmount: totalPrice,
        description: `عقد تقسيط ${contractNo} — ${input.customerName} (${input.deviceName})`,
        cashbox: 'main',
        partyName: clampStr(input.customerName, 120),
        lines,
        status: 'posted',
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      });

      const cashAcc = findAccountByCode('1101');
      const insAcc = findAccountByCode('1202');
      const salesAcc = findAccountByCode('4101');
      if (cashAcc && downPayment > 0) {
        batch.update(doc(db, 'accounts', cashAcc.id), {
          balance: atomicIncrement(downPayment),
          updatedAt: now,
        });
      }
      if (insAcc && financedAmount > 0) {
        batch.update(doc(db, 'accounts', insAcc.id), {
          balance: atomicIncrement(financedAmount),
          updatedAt: now,
        });
      }
      if (salesAcc && totalPrice > 0) {
        batch.update(doc(db, 'accounts', salesAcc.id), {
          balance: atomicIncrement(totalPrice),
          updatedAt: now,
        });
      }

      try {
        await batch.commit();
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'عقد تقسيط',
          docRef: contractNo,
          date: start,
          partyName: input.customerName,
          partyPhone: input.customerPhone,
          amount: totalPrice,
          currency: activeSettings.baseCurrency,
          paidAmount: downPayment,
          remainingAmount: financedAmount,
          details: `${input.deviceName} (${input.monthsCount} قسط شهري)`,
          recordedBy: operatorLabel,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `installments/${id}`);
      }
    },
    [uid, installments.length, vouchers, activeSettings.baseCurrency, findAccountByCode, currentDevice.platform, operatorLabel]
  );

  const payInstallmentItem = useCallback(
    async (contract: InstallmentContract, installmentIndex: number) => {
      if (!uid || contract.status === 'completed') return;
      const target = contract.schedule.find((s) => s.index === installmentIndex);
      if (!target || target.status === 'paid') return;

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const today = todayISO();

      const updatedSchedule = contract.schedule.map((s) =>
        s.index === installmentIndex
          ? { ...s, paidAmount: s.amount, status: 'paid' as const, paidDate: today }
          : s
      );
      const paidTotal = Number((contract.paidTotal + target.amount).toFixed(2));
      const remainingTotal = Number(Math.max(0, contract.remainingTotal - target.amount).toFixed(2));
      const nextPending = updatedSchedule.find((s) => s.status !== 'paid');
      const nextStatus = nextPending ? 'active' : 'completed';

      batch.update(doc(db, 'installments', contract.id), {
        paidTotal,
        remainingTotal,
        nextDueDate: nextPending ? nextPending.dueDate : '',
        status: nextStatus,
        schedule: updatedSchedule,
        updatedAt: now,
      });

      const vchId = makeId('vch');
      batch.set(doc(db, 'vouchers', vchId), {
        ownerId: uid,
        voucherNo: getNextUniqueVoucherNo(vouchers),
        voucherType: 'receipt',
        sourceModule: 'installment',
        sourceRef: contract.contractNo,
        date: today,
        currency: activeSettings.baseCurrency,
        totalAmount: target.amount,
        description: `سند قبض القسط #${installmentIndex} — عقد ${contract.contractNo} (${contract.customerName})`,
        cashbox: 'main',
        partyName: contract.customerName,
        lines: [
          { accountCode: '1101', accountName: 'الصندوق', debit: target.amount, credit: 0, memo: `قسط #${installmentIndex}` },
          { accountCode: '1202', accountName: 'ذمم عقود التقسيط', debit: 0, credit: target.amount, memo: contract.contractNo },
        ],
        status: 'posted',
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      });

      const cashAcc = findAccountByCode('1101');
      const insAcc = findAccountByCode('1202');
      if (cashAcc) {
        batch.update(doc(db, 'accounts', cashAcc.id), {
          balance: atomicIncrement(target.amount),
          updatedAt: now,
        });
      }
      if (insAcc) {
        batch.update(doc(db, 'accounts', insAcc.id), {
          balance: atomicIncrement(-target.amount),
          updatedAt: now,
        });
      }

      try {
        await batch.commit();
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: `سداد قسط #${installmentIndex}`,
          docRef: contract.contractNo,
          date: today,
          partyName: contract.customerName,
          partyPhone: contract.customerPhone,
          amount: target.amount,
          currency: activeSettings.baseCurrency,
          paidAmount: paidTotal,
          remainingAmount: remainingTotal,
          cashbox: 'main',
          details: `${contract.deviceName} — المتبقي من العقد ${formatMoney(remainingTotal, activeSettings.baseCurrency)}`,
          recordedBy: operatorLabel,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `installments/${contract.id}`);
      }
    },
    [uid, vouchers, activeSettings.baseCurrency, findAccountByCode, currentDevice.platform, operatorLabel]
  );

  // ---------------------------------------------------------------------------
  // Parties (Customers & Suppliers) CRUD
  // ---------------------------------------------------------------------------
  const sanitizeOpeningBalances = (
    raw?: Partial<Record<CurrencyCode, number>>
  ): Record<CurrencyCode, number> => ({
    YER: Number((Number(raw?.YER) || 0).toFixed(4)),
    SAR: Number((Number(raw?.SAR) || 0).toFixed(4)),
    USD: Number((Number(raw?.USD) || 0).toFixed(4)),
  });

  const createParty = useCallback(
    async (
      input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
    ): Promise<Party | null> => {
      if (!uid) return null;
      const id = makeId('pty');
      const isManager = activeOperatorRole === 'manager';
      const baseCur = activeSettings.baseCurrency || 'YER';
      const openingBalances = isManager
        ? input.openingBalances
          ? sanitizeOpeningBalances(input.openingBalances)
          : sanitizeOpeningBalances({ [baseCur]: Number(input.balance) || 0 })
        : { YER: 0, SAR: 0, USD: 0 };
      const rates = getEffectiveRates(activeSettings);
      const computedBaseBalance = isManager
        ? Number(
            (
              openingBalances.YER * (baseCur === 'YER' ? 1 : rates.YER || 1) +
              openingBalances.SAR * (baseCur === 'SAR' ? 1 : rates.SAR || 1) +
              openingBalances.USD * (baseCur === 'USD' ? 1 : rates.USD || 1)
            ).toFixed(2)
          )
        : 0;
      const creditLimits = sanitizeCreditLimits(
        input.creditLimits,
        Math.max(0, Number(input.creditLimit) || 0),
        baseCur
      );
      const syncedBaseCreditLimit =
        input.creditLimits !== undefined
          ? creditLimits[baseCur] || 0
          : Math.max(0, Number(input.creditLimit) || 0);
      const payload = {
        ownerId: uid,
        name: clampStr(input.name, 120),
        partyType: input.partyType,
        category: clampStr(input.category || 'عام', 80) || 'عام',
        phone: clampStr(input.phone, 40),
        email: clampStr(input.email, 120),
        address: clampStr(input.address, 200),
        accountCode: clampStr(
          input.accountCode || (input.partyType === 'supplier' ? '2101' : '1201'),
          32
        ),
        priceTier: input.priceTier,
        creditLimit: syncedBaseCreditLimit,
        creditLimits,
        loyaltyPoints: Math.max(0, Number(input.loyaltyPoints) || 0),
        balance: isManager
          ? input.openingBalances
            ? computedBaseBalance
            : Number(input.balance) || 0
          : 0,
        openingBalances,
        notes: clampStr(input.notes, 500),
        ...(input.debtReminderEnabled !== undefined
          ? { debtReminderEnabled: Boolean(input.debtReminderEnabled) }
          : {}),
        ...(input.debtReminderFrequency !== undefined
          ? { debtReminderFrequency: input.debtReminderFrequency }
          : {}),
        ...(input.debtReminderChannel !== undefined
          ? { debtReminderChannel: input.debtReminderChannel }
          : {}),
        ...(input.debtNotifyStaff !== undefined
          ? { debtNotifyStaff: Boolean(input.debtNotifyStaff) }
          : {}),
        ...(input.nextReminderDate !== undefined
          ? { nextReminderDate: clampStr(input.nextReminderDate, 32) }
          : {}),
        ...(input.lastReminderSentAt !== undefined
          ? { lastReminderSentAt: clampStr(input.lastReminderSentAt, 40) }
          : {}),
        ...(input.debtReminderNote !== undefined
          ? { debtReminderNote: clampStr(input.debtReminderNote, 300) }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'parties', id), payload);
        setSyncError(null);
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: payload.partyType === 'supplier' ? 'إضافة مورد جديد' : 'إضافة عميل جديد',
          docRef: payload.name,
          partyName: payload.name,
          partyPhone: payload.phone,
          amount: payload.balance,
          currency: activeSettings.baseCurrency,
          details: `التصنيف: ${payload.category || 'عام'}`,
          recordedBy: operatorLabel,
        });
        return { id, ...payload };
      } catch (err) {
        setSyncError('تعذر حفظ بطاقة العميل/المورد في السحابة. تأكد من الاتصال بالإنترنت وحساب Google ثم أعد المحاولة.');
        handleFirestoreError(err, OperationType.CREATE, `parties/${id}`);
      }
    },
    [uid, activeSettings, activeOperatorRole, operatorLabel]
  );

  const updateParty = useCallback(
    async (
      id: string,
      patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
    ) => {
      if (!uid) return;
      const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (patch.name !== undefined) clean.name = clampStr(patch.name, 120);
      if (patch.partyType !== undefined) clean.partyType = patch.partyType;
      if (patch.category !== undefined) clean.category = clampStr(patch.category || 'عام', 80) || 'عام';
      if (patch.phone !== undefined) clean.phone = clampStr(patch.phone, 40);
      if (patch.email !== undefined) clean.email = clampStr(patch.email, 120);
      if (patch.address !== undefined) clean.address = clampStr(patch.address, 200);
      if (patch.accountCode !== undefined) clean.accountCode = clampStr(patch.accountCode, 32);
      if (patch.priceTier !== undefined) clean.priceTier = patch.priceTier;
      const baseCur = activeSettings.baseCurrency || 'YER';
      if (patch.creditLimits !== undefined) {
        const sanitizedLimits = sanitizeCreditLimits(
          patch.creditLimits,
          patch.creditLimit,
          baseCur
        );
        clean.creditLimits = sanitizedLimits;
        clean.creditLimit = sanitizedLimits[baseCur] || 0;
      } else if (patch.creditLimit !== undefined) {
        clean.creditLimit = Math.max(0, Number(patch.creditLimit) || 0);
      }
      if (patch.loyaltyPoints !== undefined) clean.loyaltyPoints = Math.max(0, Number(patch.loyaltyPoints) || 0);
      if (activeOperatorRole === 'manager') {
        if (patch.balance !== undefined) clean.balance = Number(patch.balance) || 0;
        if (patch.openingBalances !== undefined) {
          clean.openingBalances = sanitizeOpeningBalances(patch.openingBalances);
        }
      }
      if (patch.notes !== undefined) clean.notes = clampStr(patch.notes, 500);
      if (patch.debtReminderEnabled !== undefined)
        clean.debtReminderEnabled = Boolean(patch.debtReminderEnabled);
      if (patch.debtReminderFrequency !== undefined)
        clean.debtReminderFrequency = patch.debtReminderFrequency;
      if (patch.debtReminderChannel !== undefined)
        clean.debtReminderChannel = patch.debtReminderChannel;
      if (patch.debtNotifyStaff !== undefined)
        clean.debtNotifyStaff = Boolean(patch.debtNotifyStaff);
      if (patch.nextReminderDate !== undefined)
        clean.nextReminderDate = clampStr(patch.nextReminderDate, 32);
      if (patch.lastReminderSentAt !== undefined)
        clean.lastReminderSentAt = clampStr(patch.lastReminderSentAt, 40);
      if (patch.debtReminderNote !== undefined)
        clean.debtReminderNote = clampStr(patch.debtReminderNote, 300);
      if (patch.smsReminderEnabled !== undefined)
        clean.smsReminderEnabled = Boolean(patch.smsReminderEnabled);
      if (patch.smsReminderFrequency !== undefined)
        clean.smsReminderFrequency = patch.smsReminderFrequency;
      if (patch.smsReminderSimSlot !== undefined)
        clean.smsReminderSimSlot = patch.smsReminderSimSlot;
      if (patch.nextSmsReminderDate !== undefined)
        clean.nextSmsReminderDate = clampStr(patch.nextSmsReminderDate, 32);
      if (patch.lastSmsSentAt !== undefined)
        clean.lastSmsSentAt = clampStr(patch.lastSmsSentAt, 40);
      if (patch.debtReminderIncludeAmount !== undefined)
        clean.debtReminderIncludeAmount = Boolean(patch.debtReminderIncludeAmount);
      if (patch.customReminders !== undefined) {
        clean.customReminders = Array.isArray(patch.customReminders)
          ? patch.customReminders.slice(0, 50)
          : [];
      }

      // Allow Mobile APK to edit debt sending/reminder timings & custom reminders
      // even when Read-Only mode is active for invoices/inventory/balances!
      const REMINDER_ONLY_KEYS = new Set([
        'updatedAt',
        'debtReminderEnabled',
        'debtReminderFrequency',
        'debtReminderChannel',
        'debtNotifyStaff',
        'nextReminderDate',
        'lastReminderSentAt',
        'debtReminderNote',
        'smsReminderEnabled',
        'smsReminderFrequency',
        'smsReminderSimSlot',
        'nextSmsReminderDate',
        'lastSmsSentAt',
        'debtReminderIncludeAmount',
        'customReminders',
      ]);
      const isReminderOnlyPatch = Object.keys(clean).every((k) => REMINDER_ONLY_KEYS.has(k));

      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        throw new Error(PHONE_READ_ONLY_MESSAGE);
      }

      try {
        await updateDoc(doc(db, 'parties', id), clean);
        if (
          activeOperatorRole === 'manager' &&
          (patch.openingBalances !== undefined || patch.balance !== undefined)
        ) {
          const targetParty = parties.find((p) => p.id === id);
          const ob = clean.openingBalances as Record<CurrencyCode, number> | undefined;
          dispatchSupervisorWhatsAppAlert({
            settings: activeSettings,
            kind: 'opening_balance',
            title: `تعديل الرصيد الافتتاحي لعميل/مورد (${targetParty?.name || patch.name || id})`,
            actorName: operatorLabel,
            actorRole: activeOperatorRole,
            docRef: targetParty?.name || id,
            details: [
              `الحساب: ${targetParty?.name || patch.name || id}`,
              ...(ob
                ? [
                    `افتتاحي يمني: ${formatMoney(ob.YER || 0, 'YER')}`,
                    `افتتاحي سعودي: ${formatMoney(ob.SAR || 0, 'SAR')}`,
                    `افتتاحي دولار: ${formatMoney(ob.USD || 0, 'USD')}`,
                  ]
                : [`الرصيد المعدل: ${formatMoney(Number(patch.balance) || 0, activeSettings.baseCurrency)}`]),
            ],
          });
        }
        if (!isReminderOnlyPatch) {
          const targetParty = parties.find((p) => p.id === id);
          const partyDiffs: Array<{ field: string; before: string; after: string }> = [];
          if (targetParty) {
            if (patch.name !== undefined && String(patch.name).trim() !== targetParty.name) {
              partyDiffs.push({ field: 'الاسم', before: targetParty.name, after: String(patch.name).trim() });
            }
            if (patch.phone !== undefined && String(patch.phone).trim() !== (targetParty.phone || '')) {
              partyDiffs.push({ field: 'الهاتف', before: targetParty.phone || '—', after: String(patch.phone).trim() || '—' });
            }
            if (patch.balance !== undefined && Math.abs((Number(patch.balance) || 0) - (Number(targetParty.balance) || 0)) >= 0.01) {
              partyDiffs.push({
                field: 'الرصيد',
                before: formatMoney(targetParty.balance || 0, activeSettings.baseCurrency),
                after: formatMoney(Number(patch.balance) || 0, activeSettings.baseCurrency),
              });
            }
            if (patch.openingBalances !== undefined) {
              const ob = clean.openingBalances as Record<CurrencyCode, number> | undefined;
              const prevOb = targetParty.openingBalances;
              for (const c of ['YER', 'SAR', 'USD'] as CurrencyCode[]) {
                const bv = Number(prevOb?.[c]) || 0;
                const av = Number(ob?.[c]) || 0;
                if (Math.abs(av - bv) >= 0.01) {
                  partyDiffs.push({ field: `افتتاحي ${c}`, before: String(bv), after: String(av) });
                }
              }
            }
          }
          if (partyDiffs.length > 0) {
            recordAuditLog(
              'update',
              'العملاء والموردون',
              formatAuditDiffSummary(
                `تعديل حساب «${patch.name || targetParty?.name || id}»`,
                partyDiffs
              ),
              String(patch.name || targetParty?.name || id)
            );
          }
          mirrorOperationToSystemGroup(activeSettings, {
            action: 'update',
            operationLabel:
              (patch.partyType || targetParty?.partyType) === 'supplier'
                ? 'تعديل بيانات مورد'
                : 'تعديل بيانات عميل',
            docRef: String(patch.name || targetParty?.name || id),
            partyName: String(patch.name || targetParty?.name || ''),
            partyPhone: String(patch.phone ?? targetParty?.phone ?? ''),
            details:
              patch.openingBalances !== undefined || patch.balance !== undefined
                ? 'تم تعديل بيانات الحساب والرصيد الافتتاحي'
                : 'تم تعديل بيانات الحساب',
            recordedBy: operatorLabel,
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `parties/${id}`);
      }
    },
    [uid, activeOperatorRole, parties, activeSettings, operatorLabel]
  );

  const deleteParty = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const target = parties.find((p) => p.id === id);
      if (!target) {
        return { ok: false, error: 'الحساب المطلوب غير موجود.' };
      }

      const normName = (target.name || '').trim().toLowerCase();
      const normPhone = (target.phone || '').replace(/\D/g, '');

      const linkedInvoices = invoices.filter((inv) => {
        if (inv.partyId && inv.partyId === target.id) return true;
        if (normName && (inv.partyName || '').trim().toLowerCase() === normName) return true;
        if (normPhone && normPhone.length >= 6 && (inv.partyPhone || '').replace(/\D/g, '') === normPhone)
          return true;
        return false;
      });

      const linkedVouchers = vouchers.filter((v) => {
        if (normName && (v.partyName || '').trim().toLowerCase() === normName) return true;
        if (normPhone && normPhone.length >= 6 && (v.partyPhone || '').replace(/\D/g, '') === normPhone)
          return true;
        if (
          target.accountCode &&
          target.accountCode !== '1201' &&
          target.accountCode !== '2101' &&
          v.lines.some((l) => l.accountCode === target.accountCode)
        ) {
          return true;
        }
        return false;
      });

      const linkedRepairs = repairs.filter((r) => {
        if (r.customerId && r.customerId === target.id) return true;
        if (normName && (r.customerName || '').trim().toLowerCase() === normName) return true;
        return false;
      });

      const linkedInstallments = installments.filter((c) => {
        if (c.customerId && c.customerId === target.id) return true;
        if (normName && (c.customerName || '').trim().toLowerCase() === normName) return true;
        return false;
      });

      if (
        linkedInvoices.length > 0 ||
        linkedVouchers.length > 0 ||
        linkedRepairs.length > 0 ||
        linkedInstallments.length > 0 ||
        Math.abs(Number(target.balance) || 0) > 0.001
      ) {
        const reasons: string[] = [];
        if (linkedInvoices.length > 0) reasons.push(`${linkedInvoices.length} فاتورة`);
        if (linkedVouchers.length > 0) reasons.push(`${linkedVouchers.length} سند مالي`);
        if (linkedRepairs.length > 0) reasons.push(`${linkedRepairs.length} بطاقة صيانة`);
        if (linkedInstallments.length > 0) reasons.push(`${linkedInstallments.length} عقد تقسيط`);
        if (Math.abs(Number(target.balance) || 0) > 0.001) {
          reasons.push(`رصيد قائم (${formatMoney(target.balance, activeSettings.baseCurrency)})`);
        }
        return {
          ok: false,
          error: `لا يمكن حذف الحساب «${target.name}» لأنه مرتبط بـ (${reasons.join(' و ')}). لحماية الدفاتر المحاسبية يُمنع حذف أي حساب مرتبط بأسناد أو فواتير.`,
        };
      }

      try {
        await saveTrashSnapshot({
          entityType: 'party',
          originalId: target.id,
          title: `${target.partyType === 'supplier' ? 'مورد' : 'عميل'}: ${target.name}`,
          subtitle: `الهاتف: ${target.phone || '—'} · التصنيف: ${target.category || 'عام'}`,
          amountSummary: formatMoney(target.balance, activeSettings.baseCurrency),
          payload: target as unknown as Record<string, unknown>,
        });
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'delete',
          title: `حذف حساب ${target.partyType === 'supplier' ? 'مورد' : 'عميل'} (${target.name})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: target.name,
          details: [
            `الاسم: ${target.name}`,
            `الهاتف: ${target.phone || '—'}`,
            `التصنيف: ${target.category || 'عام'}`,
          ],
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'delete',
          operationLabel: target.partyType === 'supplier' ? 'حذف مورد' : 'حذف عميل',
          docRef: target.name,
          partyName: target.name,
          partyPhone: target.phone,
          amount: target.balance,
          currency: activeSettings.baseCurrency,
          details: `تم حذف الحساب ونقله إلى سلة المحذوفات`,
          recordedBy: operatorLabel,
        });
        await deleteDoc(doc(db, 'parties', id));
        await flushEmbeddedDbPersist();
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `parties/${id}`);
        return { ok: false, error: 'تعذر حذف الحساب.' };
      }
    },
    [
      parties,
      invoices,
      vouchers,
      repairs,
      installments,
      activeSettings,
      saveTrashSnapshot,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  // ---------------------------------------------------------------------------
  // Chart of Accounts & Manual Vouchers
  // ---------------------------------------------------------------------------
  const createAccount = useCallback(
    async (input: {
      code: string;
      name: string;
      parentCode?: string;
      type: Account['type'];
      isGroup: boolean;
      balance: number;
      openingBalances?: Partial<Record<CurrencyCode, number>>;
      creditLimits?: Partial<Record<CurrencyCode, number>>;
    }) => {
      if (!uid) return;
      const safeCode = input.code.replace(/[^0-9A-Za-z-]/g, '').slice(0, 32);
      if (!safeCode) return;
      const isManager = activeOperatorRole === 'manager';
      const baseCur = activeSettings.baseCurrency || 'YER';
      const rates = getEffectiveRates(activeSettings);
      const openingBalances = isManager
        ? input.openingBalances
          ? sanitizeOpeningBalances(input.openingBalances)
          : sanitizeOpeningBalances({ [baseCur]: Number(input.balance) || 0 })
        : { YER: 0, SAR: 0, USD: 0 };
      const creditLimits = input.creditLimits
        ? sanitizeCreditLimits(input.creditLimits, undefined, baseCur)
        : undefined;
      const computedBase = isManager
        ? input.openingBalances
          ? Number(
              (
                openingBalances.YER * (baseCur === 'YER' ? 1 : rates.YER || 1) +
                openingBalances.SAR * (baseCur === 'SAR' ? 1 : rates.SAR || 1) +
                openingBalances.USD * (baseCur === 'USD' ? 1 : rates.USD || 1)
              ).toFixed(2)
            )
          : Number(input.balance) || 0
        : 0;
      const id = makeId('acc');
      try {
        await setDoc(doc(db, 'accounts', id), {
          ownerId: uid,
          code: safeCode,
          name: clampStr(input.name, 120),
          parentCode: clampStr(input.parentCode, 32),
          type: input.type,
          isGroup: Boolean(input.isGroup),
          currency: baseCur,
          balance: computedBase,
          openingBalances,
          ...(creditLimits ? { creditLimits } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'إضافة حساب محاسبي',
          docRef: safeCode,
          amount: computedBase,
          currency: baseCur,
          details: `الحساب: ${clampStr(input.name, 120)}`,
          recordedBy: operatorLabel,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `accounts/${id}`);
      }
    },
    [uid, activeSettings, activeOperatorRole, operatorLabel]
  );

  const updateAccount = useCallback(
    async (
      id: string,
      patch: {
        code?: string;
        name?: string;
        parentCode?: string;
        type?: Account['type'];
        isGroup?: boolean;
        currency?: CurrencyCode;
        creditLimits?: Partial<Record<CurrencyCode, number>>;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!uid || !id) return { ok: false, error: 'معرف الحساب غير صالح.' };
      const existing = accounts.find((a) => a.id === id);
      if (!existing) return { ok: false, error: 'الحساب المحاسبي غير موجود.' };

      const nextCode =
        patch.code !== undefined
          ? patch.code.replace(/[^0-9A-Za-z-]/g, '').slice(0, 32)
          : existing.code;
      if (!nextCode) {
        return { ok: false, error: 'رقم الحساب غير صالح (استخدم أرقام أو حروف إنجليزية فقط).' };
      }

      const codeChanged = nextCode !== existing.code;
      if (codeChanged) {
        if (PROTECTED_SYSTEM_ACCOUNT_CODES.has(existing.code)) {
          return {
            ok: false,
            error: `لا يمكن تغيير رمز الحساب النظامي الأساسي (${existing.code}) حفاظاً على ارتباط الفواتير والصناديق؛ يمكنك تعديل اسمه ومكانه في الشجرة.`,
          };
        }
        const duplicate = accounts.find((a) => a.id !== id && a.code === nextCode);
        if (duplicate) {
          return {
            ok: false,
            error: `رقم الحساب (${nextCode}) مستخدم مسبقاً للحساب «${duplicate.name}».`,
          };
        }
      }

      const nextParent =
        patch.parentCode !== undefined ? clampStr(patch.parentCode.trim(), 32) : existing.parentCode || '';
      if (nextParent) {
        if (nextParent === nextCode || nextParent === existing.code) {
          return { ok: false, error: 'لا يمكن جعل الحساب أباً لنفسه.' };
        }
        // Prevent circular hierarchy (parent -> ... -> existing.code)
        const visited = new Set<string>([existing.code, nextCode]);
        let cursor = nextParent;
        let guard = 0;
        while (cursor && guard < 20) {
          if (visited.has(cursor)) {
            return { ok: false, error: 'لا يمكن نقل الحساب تحت أحد أبنائه أو فروعه (تداخل دائري في الشجرة).' };
          }
          visited.add(cursor);
          const parentAcc = accounts.find((a) => a.code === cursor);
          cursor = parentAcc ? String(parentAcc.parentCode || '').trim() : '';
          guard += 1;
        }
      }

      const hasChildren = accounts.some(
        (a) => a.id !== id && String(a.parentCode || '').trim() === existing.code
      );
      if (patch.isGroup === false && hasChildren) {
        return {
          ok: false,
          error: 'هذا الحساب يحتوي على حسابات فرعية تحته — انقل الحسابات الفرعية أولاً قبل تحويله إلى حساب فرعي.',
        };
      }

      const now = serverTimestamp();
      const payload: Record<string, unknown> = {
        updatedAt: now,
      };
      if (codeChanged) {
        payload.code = nextCode;
      }
      if (patch.name !== undefined && patch.name.trim()) {
        payload.name = clampStr(patch.name, 120);
      }
      if (patch.parentCode !== undefined) {
        payload.parentCode = nextParent;
      }
      if (patch.currency !== undefined && ALL_CURRENCIES.includes(patch.currency)) {
        payload.currency = existing.code === '1101' ? 'YER' : patch.currency;
      }
      if (patch.type !== undefined && patch.type !== existing.type) {
        payload.type = patch.type;
      }
      if (patch.isGroup !== undefined && patch.isGroup !== existing.isGroup) {
        payload.isGroup = Boolean(patch.isGroup);
      }
      if (patch.creditLimits !== undefined) {
        payload.creditLimits = sanitizeCreditLimits(
          patch.creditLimits,
          undefined,
          activeSettings.baseCurrency || 'YER'
        );
      }

      const batch = writeBatch(db);
      batch.update(doc(db, 'accounts', id), payload);

      // If code was renamed on a custom account, keep child links, parties, and voucher lines intact
      if (codeChanged) {
        const nextNameForLines =
          typeof payload.name === 'string' && payload.name ? payload.name : existing.name;
        for (const child of accounts) {
          if (child.id !== id && child.parentCode === existing.code) {
            batch.update(doc(db, 'accounts', child.id), {
              parentCode: nextCode,
              updatedAt: now,
            });
          }
        }
        for (const p of parties) {
          if (p.accountCode === existing.code) {
            batch.update(doc(db, 'parties', p.id), {
              accountCode: nextCode,
              updatedAt: now,
            });
          }
        }
        for (const v of vouchers) {
          if ((v.lines || []).some((l) => l.accountCode === existing.code)) {
            const updatedLines = (v.lines || []).map((l) =>
              l.accountCode === existing.code
                ? { ...l, accountCode: nextCode, accountName: nextNameForLines }
                : l
            );
            batch.update(doc(db, 'vouchers', v.id), {
              lines: updatedLines,
              updatedAt: now,
            });
          }
        }
      }

      try {
        await batch.commit();
        recordAuditLog(
          'update',
          'دليل الحسابات',
          `تعديل الحساب ${existing.code} ← ${nextCode}: ${String(payload.name || existing.name)} (الأب: ${nextParent || 'جذر'})`,
          nextCode
        );
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `accounts/${id}`);
        return { ok: false, error: 'تعذر حفظ تعديلات الحساب في السحابة.' };
      }
    },
    [uid, accounts, parties, vouchers, recordAuditLog]
  );

  const verifyAndSyncChartOfAccounts = useCallback(async (): Promise<{
    ok: boolean;
    addedCount: number;
    addedNames: string[];
    totalAccounts: number;
    orphanParentCount: number;
    circularParentCount: number;
    error?: string;
  }> => {
    if (!uid) {
      return {
        ok: false,
        addedCount: 0,
        addedNames: [],
        totalAccounts: accounts.length,
        orphanParentCount: 0,
        circularParentCount: 0,
        error: 'يرجى تسجيل الدخول أولاً.',
      };
    }

    const report = computeMissingChartAccounts({
      existingAccounts: accounts,
      vouchers,
      parties,
      settings: activeSettings,
    });

    const addedNames: string[] = [];
    if (report.missing.length > 0) {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      for (const spec of report.missing) {
        if (spec.code === '1102') continue;
        const id = `acc_${uid.slice(0, 6)}_${spec.code}`;
        batch.set(doc(db, 'accounts', id), {
          ownerId: uid,
          code: spec.code,
          name: spec.name,
          parentCode: spec.parentCode,
          type: spec.type,
          isGroup: spec.isGroup,
          currency: spec.currency,
          balance: spec.initialBalance,
          createdAt: now,
          updatedAt: now,
        });
        addedNames.push(`${spec.code} — ${spec.name}`);
      }
      try {
        await batch.commit();
        recordAuditLog(
          'update',
          'دليل الحسابات',
          `فحص وتأكيد شجرة الحسابات: تم استكمال ${addedNames.length} حساب ناقص بدون مساس بأي حركة سابقة`,
          'COA-VERIFY'
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'accounts');
        return {
          ok: false,
          addedCount: 0,
          addedNames: [],
          totalAccounts: accounts.length,
          orphanParentCount: report.orphanParentCount,
          circularParentCount: report.circularParentCount,
          error: 'تعذر حفظ الحسابات المفقودة في السحابة.',
        };
      }
    }

    return {
      ok: true,
      addedCount: addedNames.length,
      addedNames,
      totalAccounts: accounts.length + addedNames.length,
      orphanParentCount: report.orphanParentCount,
      circularParentCount: report.circularParentCount,
    };
  }, [uid, accounts, vouchers, parties, activeSettings, recordAuditLog]);

  const deleteAccount = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      const target = accounts.find((a) => a.id === id);
      if (!target) {
        return { ok: false, error: 'الحساب المحاسبي غير موجود.' };
      }

      const SYSTEM_CODES = PROTECTED_SYSTEM_ACCOUNT_CODES;

      const childAccounts = accounts.filter((a) => a.parentCode === target.code);
      const linkedVouchers = vouchers.filter((v) =>
        v.lines.some((l) => l.accountCode === target.code)
      );
      const linkedInvoiceVouchers = linkedVouchers.filter((v) => v.sourceModule === 'invoice');
      const linkedParties = parties.filter((p) => p.accountCode === target.code);

      if (
        target.isGroup ||
        SYSTEM_CODES.has(target.code) ||
        childAccounts.length > 0 ||
        linkedVouchers.length > 0 ||
        linkedParties.length > 0 ||
        Math.abs(Number(target.balance) || 0) > 0.001
      ) {
        const reasons: string[] = [];
        if (linkedVouchers.length > 0) {
          reasons.push(`${linkedVouchers.length} سند قيد مرحّل`);
        }
        if (linkedInvoiceVouchers.length > 0) {
          reasons.push(`${linkedInvoiceVouchers.length} فاتورة مرحّلة`);
        }
        if (linkedParties.length > 0) {
          reasons.push(`${linkedParties.length} حساب عميل/مورد`);
        }
        if (childAccounts.length > 0) {
          reasons.push(`${childAccounts.length} حساب فرعي`);
        }
        if (Math.abs(Number(target.balance) || 0) > 0.001) {
          reasons.push(`رصيد غير صفري (${formatMoney(target.balance, activeSettings.baseCurrency)})`);
        }
        if (SYSTEM_CODES.has(target.code) || target.isGroup) {
          reasons.push('حساب نظام أساسي / تجميعي مرتبط بالفواتير والسندات');
        }
        return {
          ok: false,
          error: `لا يمكن حذف الحساب «${target.code} - ${target.name}» لأنه مرتبط بـ (${reasons.join(' و ')}). يمنع النظام حذف أي حساب مرتبط بأسناد أو فواتير.`,
        };
      }

      try {
        await saveTrashSnapshot({
          entityType: 'account',
          originalId: target.id,
          title: `حساب محاسبي: ${target.code} - ${target.name}`,
          subtitle: `النوع: ${target.type}`,
          amountSummary: formatMoney(target.balance, activeSettings.baseCurrency),
          payload: target as unknown as Record<string, unknown>,
        });
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'delete',
          title: `حذف حساب من الدليل المحاسبي (${target.code} - ${target.name})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: target.code,
          details: [`الكود: ${target.code}`, `الاسم: ${target.name}`],
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'delete',
          operationLabel: 'حذف حساب محاسبي',
          docRef: target.code,
          amount: target.balance,
          currency: activeSettings.baseCurrency,
          details: `تم حذف الحساب «${target.name}» ونقله إلى سلة المحذوفات`,
          recordedBy: operatorLabel,
        });
        await deleteDoc(doc(db, 'accounts', id));
        await flushEmbeddedDbPersist();
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `accounts/${id}`);
        return { ok: false, error: 'تعذر حذف الحساب المحاسبي.' };
      }
    },
    [
      accounts,
      vouchers,
      parties,
      activeSettings,
      saveTrashSnapshot,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  const createManualVoucher = useCallback(
    async (input: {
      voucherType: VoucherType;
      date: string;
      description: string;
      cashbox: CashboxType;
      currency?: CurrencyCode;
      nativeAmount?: number;
      partyId?: string;
      partyName?: string;
      partyPhone?: string;
      sourceRef?: string;
      lines: VoucherLine[];
    }): Promise<Voucher | null> => {
      if (!uid || input.lines.length === 0) return null;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const id = makeId('vch');
      const voucherDate = normalizeIsoDate(input.date, todayISO());
      const baseCur = activeSettings.baseCurrency || 'YER';
      const voucherCurrency: CurrencyCode = input.currency || baseCur;
      const rawTotalDebit = Number(
        input.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
      );
      const { rates: dateRates } = getEffectiveRatesForDate(activeSettings, voucherDate);
      const fxRate = voucherCurrency === baseCur ? 1 : Number(dateRates[voucherCurrency]) || 1;
      const voucherTotalAmount =
        typeof input.nativeAmount === 'number' && input.nativeAmount > 0
          ? Number(input.nativeAmount.toFixed(2))
          : rawTotalDebit;

      const hasExplicitLineCurrencies = input.lines.some(
        (l) => Boolean(l.currency && typeof l.nativeAmount === 'number' && l.nativeAmount > 0)
      );

      // Guarantee voucher ledger lines are always posted in baseCurrency so YER/SAR/USD never collide
      const linesNeedBaseConversion =
        !hasExplicitLineCurrencies &&
        voucherCurrency !== baseCur &&
        fxRate > 1.01 &&
        Math.abs(rawTotalDebit - voucherTotalAmount) < 0.05;

      const normalizedLines: VoucherLine[] = input.lines.slice(0, 200).map((l) => {
        const rawDebit = linesNeedBaseConversion
          ? convertToBase(Number(l.debit) || 0, fxRate)
          : Number((Number(l.debit) || 0).toFixed(2));
        const rawCredit = linesNeedBaseConversion
          ? convertToBase(Number(l.credit) || 0, fxRate)
          : Number((Number(l.credit) || 0).toFixed(2));
        const debitVal = Number.isFinite(rawDebit) && rawDebit >= 0 ? rawDebit : 0;
        const creditVal = Number.isFinite(rawCredit) && rawCredit >= 0 ? rawCredit : 0;
        const cleanBase: VoucherLine = {
          accountCode: clampStr(l.accountCode || '1101', 32) || '1101',
          accountName: clampStr(l.accountName || l.accountCode || 'حساب', 120) || 'حساب',
          debit: debitVal,
          credit: creditVal,
          memo: clampStr(l.memo, 300),
          ...(l.note !== undefined && String(l.note).trim()
            ? { note: clampStr(String(l.note).trim(), 300) }
            : {}),
          ...(l.partyId ? { partyId: clampStr(l.partyId, 128) } : {}),
          ...(l.partyName ? { partyName: clampStr(l.partyName, 120) } : {}),
        };
        // Enforce Yemeni Riyal ONLY for the default main cashbox (1101/1102); keep all other cashboxes multi-currency
        const isMainCash = cleanBase.accountCode === '1101' || cleanBase.accountCode === '1102';
        if (isMainCash) {
          const baseSide = debitVal > 0 ? debitVal : creditVal;
          const yerSide =
            baseCur === 'YER'
              ? baseSide
              : convertBaseToForeign(baseSide, Number(dateRates.YER) || 1);
          return {
            ...cleanBase,
            currency: 'YER' as CurrencyCode,
            nativeAmount: Number((Number.isFinite(yerSide) ? Math.max(0, yerSide) : 0).toFixed(2)),
          };
        }
        const safeLineCur =
          l.currency === 'YER' || l.currency === 'SAR' || l.currency === 'USD'
            ? l.currency
            : undefined;
        const safeLineNative =
          typeof l.nativeAmount === 'number' && Number.isFinite(l.nativeAmount) && l.nativeAmount >= 0
            ? Number(l.nativeAmount.toFixed(2))
            : undefined;
        return {
          ...cleanBase,
          ...(safeLineCur ? { currency: safeLineCur } : {}),
          ...(safeLineNative !== undefined ? { nativeAmount: safeLineNative } : {}),
        };
      });

      const totalDebitBase = Number(
        normalizedLines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
      );
      // Read live IndexedDB vouchers only + React state so sequential creations never collide on sequence numbers
      const liveVouchers = readEmbeddedWorkspaceData(
        uid,
        new Set<EmbeddedCollectionName>(['vouchers'])
      ).vouchers;
      const mergedVouchers = liveVouchers.length >= vouchers.length ? liveVouchers : [...vouchers, ...liveVouchers];
      const voucherNo = clampStr(getNextUniqueVoucherNo(mergedVouchers), 40) || id;
      const safeTotalAmount =
        Number.isFinite(voucherTotalAmount) && voucherTotalAmount >= 0 ? voucherTotalAmount : 0;
      const safeCashbox: CashboxType = ALL_CASHBOXES.includes(input.cashbox)
        ? input.cashbox
        : 'main';
      const fallbackDesc =
        input.voucherType === 'payment'
          ? 'سند صرف'
          : input.voucherType === 'receipt'
          ? 'سند قبض'
          : input.voucherType === 'opening'
          ? 'قيد رصيد افتتاحي'
          : 'قيد يومية';
      const safeDesc = clampStr(input.description?.trim() || fallbackDesc, 400) || fallbackDesc;

      const voucherPayload = {
        ownerId: uid,
        voucherNo,
        voucherType: input.voucherType,
        sourceModule: 'manual' as const,
        sourceRef: clampStr(input.sourceRef, 64),
        date: voucherDate || todayISO(),
        currency: voucherCurrency,
        exchangeRateAtTime: fxRate,
        exchangeRatesSnapshot: dateRates,
        isDeleted: false,
        totalAmount: safeTotalAmount,
        nativeAmount: safeTotalAmount,
        description: safeDesc,
        cashbox: safeCashbox,
        ...(input.partyId ? { partyId: clampStr(input.partyId, 128) } : {}),
        partyName: clampStr(input.partyName, 120),
        partyPhone: clampStr(input.partyPhone, 40),
        whatsappSentAt: '',
        lines: normalizedLines,
        status: 'posted' as const,
        sourcePlatform: currentDevice.platform,
        recordedBy: clampStr(operatorLabel, 80),
        createdAt: now,
        updatedAt: now,
      };

      // Aggregate accounting effect per unique account code (prevents overwrite when multiple rows share an account)
      const accDeltas: Record<string, number> = {};
      for (const line of normalizedLines) {
        const acc = findAccountByCode(line.accountCode);
        if (!acc) continue;
        const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
        const effect = isDebitNormal ? line.debit - line.credit : line.credit - line.debit;
        accDeltas[line.accountCode] = Number(((accDeltas[line.accountCode] || 0) + effect).toFixed(2));
      }

      // Settle party balances in base currency (per-line partyId/partyName for multi-row vouchers, with legacy fallback)
      const linePartyDeltas = new Map<string, number>();
      let hasLineParty = false;
      for (const line of normalizedLines) {
        if (!line.partyId && !line.partyName) continue;
        const matched = line.partyId
          ? parties.find((p) => p.id === line.partyId)
          : parties.find((p) => String(p?.name || '').trim() === String(line.partyName || '').trim());
        if (!matched) continue;
        hasLineParty = true;
        const signedEffect = Number(((Number(line.debit) || 0) - (Number(line.credit) || 0)).toFixed(2));
        if (Math.abs(signedEffect) < 0.005) continue;
        linePartyDeltas.set(
          matched.id,
          Number(((linePartyDeltas.get(matched.id) || 0) + signedEffect).toFixed(2))
        );
      }
      if (!hasLineParty && input.partyId && (input.voucherType === 'receipt' || input.voucherType === 'payment')) {
        const party = parties.find((p) => p.id === input.partyId);
        if (party) {
          const delta = input.voucherType === 'receipt' ? -totalDebitBase : totalDebitBase;
          if (Math.abs(delta) >= 0.005) {
            linePartyDeltas.set(party.id, Number(delta.toFixed(2)));
          }
        }
      }

      // Strict view & review mode on phone: never create or upload vouchers from mobile.
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        throw new Error(PHONE_READ_ONLY_MESSAGE);
      }

      batch.set(doc(db, 'vouchers', id), voucherPayload);

      for (const [code, delta] of Object.entries(accDeltas)) {
        if (Math.abs(delta) < 0.005) continue;
        const acc = findAccountByCode(code);
        if (acc) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      for (const [pId, delta] of linePartyDeltas.entries()) {
        if (Math.abs(delta) < 0.005) continue;
        const party = parties.find((p) => p.id === pId);
        if (party) {
          batch.update(doc(db, 'parties', party.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        const createdVoucher = { id, ...voucherPayload };
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: VOUCHER_TYPE_LABELS[createdVoucher.voucherType] || 'سند مالي',
          docRef: createdVoucher.voucherNo,
          date: createdVoucher.date,
          partyName: createdVoucher.partyName,
          partyPhone: createdVoucher.partyPhone,
          amount: createdVoucher.totalAmount,
          currency: createdVoucher.currency,
          cashbox: createdVoucher.cashbox,
          details: createdVoucher.description,
          recordedBy: operatorLabel,
          sentToParty: Boolean(activeSettings.whatsappAutoSendVouchers && createdVoucher.partyPhone),
        });
        return createdVoucher;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `vouchers/${id}`);
      }
    },
    [uid, vouchers, activeSettings, findAccountByCode, parties, currentDevice.platform, operatorLabel]
  );

  const updateManualVoucher = useCallback(
    async (
      existingVoucher: Voucher,
      input: {
        date: string;
        description: string;
        cashbox: CashboxType;
        currency?: CurrencyCode;
        nativeAmount?: number;
        partyId?: string;
        partyName?: string;
        partyPhone?: string;
        lines: VoucherLine[];
      }
    ): Promise<Voucher | null> => {
      if (!uid || existingVoucher.status === 'reversed' || input.lines.length === 0) return null;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const voucherDate = clampStr(input.date || existingVoucher.date || todayISO(), 32);
      const baseCur = activeSettings.baseCurrency || 'YER';
      const voucherCurrency: CurrencyCode = input.currency || existingVoucher.currency || baseCur;
      const rawTotalDebit = Number(
        input.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
      );
      const { rates: dateRates } = getEffectiveRatesForDate(activeSettings, voucherDate);
      const fxRate = voucherCurrency === baseCur ? 1 : Number(dateRates[voucherCurrency]) || 1;
      const voucherTotalAmount =
        typeof input.nativeAmount === 'number' && input.nativeAmount > 0
          ? Number(input.nativeAmount.toFixed(2))
          : rawTotalDebit;

      const hasExplicitLineCurrencies = input.lines.some(
        (l) => Boolean(l.currency && typeof l.nativeAmount === 'number' && l.nativeAmount > 0)
      );

      const linesNeedBaseConversion =
        !hasExplicitLineCurrencies &&
        voucherCurrency !== baseCur &&
        fxRate > 1.01 &&
        Math.abs(rawTotalDebit - voucherTotalAmount) < 0.05;

      const normalizedLines: VoucherLine[] = input.lines.slice(0, 200).map((l) => {
        const rawDebit = linesNeedBaseConversion
          ? convertToBase(Number(l.debit) || 0, fxRate)
          : Number((Number(l.debit) || 0).toFixed(2));
        const rawCredit = linesNeedBaseConversion
          ? convertToBase(Number(l.credit) || 0, fxRate)
          : Number((Number(l.credit) || 0).toFixed(2));
        const debitVal = Number.isFinite(rawDebit) && rawDebit >= 0 ? rawDebit : 0;
        const creditVal = Number.isFinite(rawCredit) && rawCredit >= 0 ? rawCredit : 0;
        const cleanBase: VoucherLine = {
          accountCode: clampStr(l.accountCode || '1101', 32) || '1101',
          accountName: clampStr(l.accountName || l.accountCode || 'حساب', 120) || 'حساب',
          debit: debitVal,
          credit: creditVal,
          memo: clampStr(l.memo, 300),
          ...(l.note !== undefined && String(l.note).trim()
            ? { note: clampStr(String(l.note).trim(), 300) }
            : {}),
          ...(l.partyId ? { partyId: clampStr(l.partyId, 128) } : {}),
          ...(l.partyName ? { partyName: clampStr(l.partyName, 120) } : {}),
        };
        // Enforce Yemeni Riyal ONLY for the default main cashbox (1101/1102); keep all other cashboxes multi-currency
        const isMainCash = cleanBase.accountCode === '1101' || cleanBase.accountCode === '1102';
        if (isMainCash) {
          const baseSide = debitVal > 0 ? debitVal : creditVal;
          const yerSide =
            baseCur === 'YER'
              ? baseSide
              : convertBaseToForeign(baseSide, Number(dateRates.YER) || 1);
          return {
            ...cleanBase,
            currency: 'YER' as CurrencyCode,
            nativeAmount: Number((Number.isFinite(yerSide) ? Math.max(0, yerSide) : 0).toFixed(2)),
          };
        }
        const safeLineCur =
          l.currency === 'YER' || l.currency === 'SAR' || l.currency === 'USD'
            ? l.currency
            : undefined;
        const safeLineNative =
          typeof l.nativeAmount === 'number' && Number.isFinite(l.nativeAmount) && l.nativeAmount >= 0
            ? Number(l.nativeAmount.toFixed(2))
            : undefined;
        return {
          ...cleanBase,
          ...(safeLineCur ? { currency: safeLineCur } : {}),
          ...(safeLineNative !== undefined ? { nativeAmount: safeLineNative } : {}),
        };
      });

      const newTotalDebitBase = Number(
        normalizedLines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
      );
      const oldTotalDebitBase = Number(
        (existingVoucher.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
      );
      const safeTotalAmount =
        Number.isFinite(voucherTotalAmount) && voucherTotalAmount >= 0 ? voucherTotalAmount : 0;
      const safeCashbox: CashboxType = ALL_CASHBOXES.includes(input.cashbox)
        ? input.cashbox
        : existingVoucher.cashbox || 'main';
      const safeDesc =
        clampStr(input.description?.trim() || existingVoucher.description || 'سند محاسبي', 400) ||
        'سند محاسبي';

      const preservedRateAtTime =
        typeof existingVoucher.exchangeRateAtTime === 'number' &&
        existingVoucher.exchangeRateAtTime > 0 &&
        existingVoucher.currency === voucherCurrency &&
        existingVoucher.date === voucherDate
          ? existingVoucher.exchangeRateAtTime
          : fxRate;

      const updatePatch = {
        date: voucherDate || todayISO(),
        currency: voucherCurrency,
        exchangeRateAtTime: preservedRateAtTime,
        totalAmount: safeTotalAmount,
        nativeAmount: safeTotalAmount,
        description: safeDesc,
        cashbox: safeCashbox,
        ...(input.partyId !== undefined ? { partyId: clampStr(input.partyId, 128) } : {}),
        partyName: clampStr(input.partyName, 120),
        partyPhone: clampStr(input.partyPhone, 40),
        lines: normalizedLines,
        ...(isPhoneOperator ? { sourcePlatform: currentDevice.platform, recordedBy: editOperatorLabel } : {}),
        updatedAt: now,
      };

      // Reconcile net accounting deltas: -oldLines + newLines
      const netAccDeltas: Record<string, number> = {};
      const accumLine = (line: VoucherLine, sign: 1 | -1) => {
        const acc = findAccountByCode(line.accountCode);
        if (!acc) return;
        const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
        const effect = isDebitNormal
          ? Number(line.debit || 0) - Number(line.credit || 0)
          : Number(line.credit || 0) - Number(line.debit || 0);
        netAccDeltas[line.accountCode] = Number(
          ((netAccDeltas[line.accountCode] || 0) + sign * effect).toFixed(2)
        );
      };
      for (const oldL of existingVoucher.lines || []) accumLine(oldL, -1);
      for (const newL of normalizedLines) accumLine(newL, 1);

      // Reconcile party balances (supports multi-party per-line vouchers and legacy single-party vouchers)
      const partyDeltas = new Map<string, number>();
      const oldLinesWithParty = (existingVoucher.lines || []).filter(
        (l) => Boolean(l.partyId || l.partyName)
      );
      if (oldLinesWithParty.length > 0) {
        for (const l of oldLinesWithParty) {
          const matched = l.partyId
            ? parties.find((p) => p.id === l.partyId)
            : parties.find((p) => String(p?.name || '').trim() === String(l.partyName || '').trim());
          if (!matched) continue;
          const oldSigned = Number(((Number(l.debit) || 0) - (Number(l.credit) || 0)).toFixed(2));
          partyDeltas.set(
            matched.id,
            Number(((partyDeltas.get(matched.id) || 0) - oldSigned).toFixed(2))
          );
        }
      } else if (
        (existingVoucher.voucherType === 'receipt' || existingVoucher.voucherType === 'payment') &&
        existingVoucher.partyName
      ) {
        const oldParty = parties.find(
          (p) => String(p?.name || '').trim() === String(existingVoucher.partyName || '').trim()
        );
        if (oldParty) {
          const oldEffect =
            existingVoucher.voucherType === 'receipt' ? -oldTotalDebitBase : oldTotalDebitBase;
          partyDeltas.set(
            oldParty.id,
            Number(((partyDeltas.get(oldParty.id) || 0) - oldEffect).toFixed(2))
          );
        }
      }

      const newLinesWithParty = normalizedLines.filter((l) => Boolean(l.partyId || l.partyName));
      if (newLinesWithParty.length > 0) {
        for (const l of newLinesWithParty) {
          const matched = l.partyId
            ? parties.find((p) => p.id === l.partyId)
            : parties.find((p) => String(p?.name || '').trim() === String(l.partyName || '').trim());
          if (!matched) continue;
          const newSigned = Number(((Number(l.debit) || 0) - (Number(l.credit) || 0)).toFixed(2));
          partyDeltas.set(
            matched.id,
            Number(((partyDeltas.get(matched.id) || 0) + newSigned).toFixed(2))
          );
        }
      } else if (existingVoucher.voucherType === 'receipt' || existingVoucher.voucherType === 'payment') {
        const newParty = input.partyId
          ? parties.find((p) => p.id === input.partyId)
          : input.partyName
          ? parties.find((p) => String(p?.name || '').trim() === String(input.partyName || '').trim())
          : undefined;
        if (newParty) {
          const newEffect =
            existingVoucher.voucherType === 'receipt' ? -newTotalDebitBase : newTotalDebitBase;
          partyDeltas.set(
            newParty.id,
            Number(((partyDeltas.get(newParty.id) || 0) + newEffect).toFixed(2))
          );
        }
      }

      // Strict view & review mode on phone: never edit or upload vouchers from mobile.
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        throw new Error(PHONE_READ_ONLY_MESSAGE);
      }

      batch.update(doc(db, 'vouchers', existingVoucher.id), updatePatch);

      for (const [code, delta] of Object.entries(netAccDeltas)) {
        if (Math.abs(delta) < 0.005) continue;
        const acc = findAccountByCode(code);
        if (acc) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      for (const [pId, delta] of partyDeltas.entries()) {
        if (Math.abs(delta) < 0.005) continue;
        const party = parties.find((p) => p.id === pId);
        if (party) {
          batch.update(doc(db, 'parties', party.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        const updatedVoucher = {
          ...existingVoucher,
          ...updatePatch,
        };
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'update',
          operationLabel: VOUCHER_TYPE_LABELS[updatedVoucher.voucherType] || 'سند مالي',
          docRef: updatedVoucher.voucherNo,
          date: updatedVoucher.date,
          partyName: updatedVoucher.partyName,
          partyPhone: updatedVoucher.partyPhone,
          amount: updatedVoucher.totalAmount,
          currency: updatedVoucher.currency,
          cashbox: updatedVoucher.cashbox,
          details: updatedVoucher.description,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'update',
          'الحسابات والسندات',
          `تعديل السند ${existingVoucher.voucherNo}: ${updatePatch.description}`,
          existingVoucher.voucherNo
        );
        return updatedVoucher;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `vouchers/${existingVoucher.id}`);
        return null;
      }
    },
    [uid, activeSettings, findAccountByCode, parties, recordAuditLog, currentDevice.platform, operatorLabel]
  );

  const setAccountOpeningBalances = useCallback(
    async (input: {
      accountCode: string;
      openingBalances: Partial<Record<CurrencyCode, number>>;
      fallbackName?: string;
      fallbackParentCode?: string;
      fallbackType?: Account['type'];
      note?: string;
    }): Promise<boolean> => {
      if (!uid || activeOperatorRole !== 'manager') return false;
      const code = String(input.accountCode || '').trim();
      if (!code) return false;

      const rawOpening = sanitizeOpeningBalances(input.openingBalances);
      const isMainCashAcc = code === '1101' || code === '1102';
      const cleanOpening = isMainCashAcc
        ? { YER: rawOpening.YER, SAR: 0, USD: 0 }
        : rawOpening;
      const baseCur = activeSettings.baseCurrency || 'YER';
      const rates = getEffectiveRates(activeSettings);
      const openingBaseTotal = Number(
        (
          cleanOpening.YER * (baseCur === 'YER' ? 1 : rates.YER || 1) +
          cleanOpening.SAR * (baseCur === 'SAR' ? 1 : rates.SAR || 1) +
          cleanOpening.USD * (baseCur === 'USD' ? 1 : rates.USD || 1)
        ).toFixed(2)
      );

      const existingAcc = findAccountByCode(code);
      const accType: Account['type'] = existingAcc?.type || input.fallbackType || 'asset';
      const isDebitNormal = accType === 'asset' || accType === 'expense';

      // Preserve all posted non-reversed voucher movements for this account
      let postedBaseDelta = 0;
      for (const v of vouchers) {
        if (v.status === 'reversed') continue;
        for (const line of v.lines || []) {
          if (line.accountCode !== code) continue;
          const d = Number(line.debit) || 0;
          const c = Number(line.credit) || 0;
          postedBaseDelta += isDebitNormal ? d - c : c - d;
        }
      }
      const nextBalance = Number((openingBaseTotal + postedBaseDelta).toFixed(2));
      const now = serverTimestamp();
      const accId = existingAcc?.id || `acc_${uid.slice(0, 6)}_${code}`;
      const batch = writeBatch(db);

      if (existingAcc) {
        batch.update(doc(db, 'accounts', existingAcc.id), {
          name: existingAcc.name === 'الصندوق الرئيسي' ? 'الصندوق' : existingAcc.name,
          openingBalances: cleanOpening,
          balance: nextBalance,
          updatedAt: now,
        });
      } else {
        batch.set(doc(db, 'accounts', accId), {
          ownerId: uid,
          code,
          name: clampStr(input.fallbackName || code, 120),
          parentCode: clampStr(input.fallbackParentCode || '11', 32),
          type: accType,
          isGroup: false,
          currency: baseCur,
          balance: nextBalance,
          openingBalances: cleanOpening,
          createdAt: now,
          updatedAt: now,
        });
      }

      try {
        await batch.commit();
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'opening_balance',
          title: `تعديل الرصيد الافتتاحي للحساب (${existingAcc?.name || input.fallbackName || code})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: code,
          details: [
            `الحساب: ${existingAcc?.name || input.fallbackName || code} (${code})`,
            `افتتاحي يمني: ${formatMoney(cleanOpening.YER, 'YER')}`,
            `افتتاحي سعودي: ${formatMoney(cleanOpening.SAR, 'SAR')}`,
            `افتتاحي دولار: ${formatMoney(cleanOpening.USD, 'USD')}`,
            ...(input.note ? [`ملاحظة: ${input.note}`] : []),
          ],
        });
        void recordAuditLog(
          'update',
          'الأرصدة الافتتاحية',
          `تعديل الرصيد الافتتاحي للحساب ${existingAcc?.name || input.fallbackName || code} (${code}): يمني ${cleanOpening.YER} | سعودي ${cleanOpening.SAR} | دولار ${cleanOpening.USD}${input.note ? ` — ${input.note}` : ''}`,
          code
        );
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `accounts/${accId}`);
        return false;
      }
    },
    [
      uid,
      activeOperatorRole,
      activeSettings,
      vouchers,
      findAccountByCode,
      recordAuditLog,
      operatorLabel,
    ]
  );

  const setCashboxOpeningBalance = useCallback(
    async (input: {
      cashbox: CashboxType;
      amount?: number;
      currency?: CurrencyCode;
      openingBalances?: Partial<Record<CurrencyCode, number>>;
      date?: string;
      mode: 'multi_currency_opening' | 'opening_voucher' | 'direct_balance';
      note?: string;
    }): Promise<boolean> => {
      if (!uid || activeOperatorRole !== 'manager') return false;

      const cashCode = getCashboxAccountCode(input.cashbox);
      const cashLabel = CASHBOX_LABELS[input.cashbox];

      // Mode 1: Multi-currency isolated opening balances (main cashbox 1101 is strictly YER only; all others stay 3-currency)
      if (input.mode === 'multi_currency_opening') {
        const rawOpening = input.openingBalances || { YER: 0, SAR: 0, USD: 0 };
        const effectiveOpening =
          input.cashbox === 'main'
            ? { YER: Number(rawOpening.YER) || 0, SAR: 0, USD: 0 }
            : rawOpening;
        return setAccountOpeningBalances({
          accountCode: cashCode,
          openingBalances: effectiveOpening,
          fallbackName: cashLabel,
          fallbackParentCode: '11',
          fallbackType: 'asset',
          note: input.note,
        });
      }

      const numericAmount = Number(input.amount);
      if (!Number.isFinite(numericAmount)) return false;
      if (input.mode === 'opening_voucher' && numericAmount === 0) return false;

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const baseCur = activeSettings.baseCurrency || 'YER';
      const entryCurrency: CurrencyCode = input.currency || baseCur;
      const entryDate = clampStr(input.date || todayISO(), 32);
      const { rates } = getEffectiveRatesForDate(activeSettings, entryDate);
      const fx = entryCurrency === baseCur ? 1 : Number(rates[entryCurrency]) || 1;
      const absNumeric = Math.abs(numericAmount);
      const sign = numericAmount < 0 ? -1 : 1;
      const baseAbs =
        entryCurrency === baseCur
          ? Number(absNumeric.toFixed(2))
          : convertToBase(absNumeric, fx);
      const signedBaseAmount = Number((sign * baseAbs).toFixed(2));

      const existingCashAcc = findAccountByCode(cashCode);
      const cashAccId = existingCashAcc?.id || `acc_${uid.slice(0, 6)}_${cashCode}`;

      if (input.mode === 'direct_balance') {
        // Compute current posted movements isolated strictly per currency so setting a target balance
        // in one currency NEVER corrupts another currency's opening balance!
        const postedNativeByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        let postedBaseDelta = 0;
        for (const v of vouchers) {
          if (v.status === 'reversed') continue;
          for (const line of v.lines || []) {
            const effCode = line.accountCode === '1102' ? '1101' : line.accountCode;
            if (effCode !== cashCode) continue;
            const dBase = Number(line.debit) || 0;
            const cBase = Number(line.credit) || 0;
            postedBaseDelta += dBase - cBase;
            const lCur: CurrencyCode =
              cashCode === '1101' ? 'YER' : line.currency || v.currency || baseCur;
            const lFx = lCur === baseCur ? 1 : Number(rates[lCur]) || 1;
            const hasNative = typeof line.nativeAmount === 'number' && line.nativeAmount > 0;
            const dNat =
              dBase > 0
                ? hasNative
                  ? Number(line.nativeAmount)
                  : lCur === baseCur || lFx <= 0
                  ? dBase
                  : convertBaseToForeign(dBase, lFx)
                : 0;
            const cNat =
              cBase > 0
                ? hasNative
                  ? Number(line.nativeAmount)
                  : lCur === baseCur || lFx <= 0
                  ? cBase
                  : convertBaseToForeign(cBase, lFx)
                : 0;
            postedNativeByCur[lCur] += dNat - cNat;
          }
        }
        const nextOpeningBalances: Record<CurrencyCode, number> = {
          YER: Number(existingCashAcc?.openingBalances?.YER || 0),
          SAR: Number(existingCashAcc?.openingBalances?.SAR || 0),
          USD: Number(existingCashAcc?.openingBalances?.USD || 0),
        };
        nextOpeningBalances[entryCurrency] = Number(
          (numericAmount - (postedNativeByCur[entryCurrency] || 0)).toFixed(2)
        );
        const cleanOpening = sanitizeOpeningBalances(
          cashCode === '1101'
            ? { YER: nextOpeningBalances.YER, SAR: 0, USD: 0 }
            : nextOpeningBalances
        );
        const nextOpeningBaseTotal = Number(
          (
            cleanOpening.YER * (baseCur === 'YER' ? 1 : rates.YER || 1) +
            cleanOpening.SAR * (baseCur === 'SAR' ? 1 : rates.SAR || 1) +
            cleanOpening.USD * (baseCur === 'USD' ? 1 : rates.USD || 1)
          ).toFixed(2)
        );
        const reconciledBaseBalance = Number((nextOpeningBaseTotal + postedBaseDelta).toFixed(2));
        if (existingCashAcc) {
          batch.update(doc(db, 'accounts', existingCashAcc.id), {
            name: existingCashAcc.name === 'الصندوق الرئيسي' ? 'الصندوق' : existingCashAcc.name,
            balance: reconciledBaseBalance,
            openingBalances: cleanOpening,
            updatedAt: now,
          });
        } else {
          batch.set(doc(db, 'accounts', cashAccId), {
            ownerId: uid,
            code: cashCode,
            name: cashLabel,
            parentCode: '11',
            type: 'asset',
            isGroup: false,
            currency: baseCur,
            balance: reconciledBaseBalance,
            openingBalances: cleanOpening,
            createdAt: now,
            updatedAt: now,
          });
        }
        try {
          await batch.commit();
          void recordAuditLog(
            'update',
            'الأرصدة الافتتاحية',
            `ضبط رصيد ${cashLabel} (${cashCode}) إلى ${formatMoney(numericAmount, entryCurrency)}`,
            cashCode
          );
          return true;
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `accounts/${cashAccId}`);
          return false;
        }
      }

      // Balanced opening balance voucher — supports BOTH positive (Debit Cashbox / Credit Capital)
      // and negative (Debit Capital / Credit Cashbox) in any currency (YER / SAR / USD)
      const vchId = makeId('vch');
      const voucherNo = getNextUniqueVoucherNo(vouchers);
      const equityAcc = findAccountByCode('3101');
      const cashAccName = existingCashAcc?.name || cashLabel;
      const dirLabel = numericAmount < 0 ? 'سالب (دائن)' : 'موجب (مدين)';
      const desc =
        clampStr(input.note, 400) ||
        `رصيد افتتاحي ${dirLabel} — ${cashLabel} (${formatMoney(numericAmount, entryCurrency)})`;

      const isMainCashOpening = cashCode === '1101' || cashCode === '1102';
      const cashLineCur: CurrencyCode = isMainCashOpening ? 'YER' : entryCurrency;
      const cashLineNative = isMainCashOpening ? baseAbs : Number(absNumeric.toFixed(2));
      const lines =
        numericAmount >= 0
          ? [
              {
                accountCode: cashCode,
                accountName: cashAccName,
                debit: baseAbs,
                credit: 0,
                currency: cashLineCur,
                nativeAmount: cashLineNative,
                memo: desc,
              },
              {
                accountCode: '3101',
                accountName: equityAcc?.name || 'رأس المال',
                debit: 0,
                credit: baseAbs,
                currency: entryCurrency,
                nativeAmount: Number(absNumeric.toFixed(2)),
                memo: `رصيد افتتاحي ${cashLabel}`,
              },
            ]
          : [
              {
                accountCode: '3101',
                accountName: equityAcc?.name || 'رأس المال',
                debit: baseAbs,
                credit: 0,
                currency: entryCurrency,
                nativeAmount: Number(absNumeric.toFixed(2)),
                memo: `رصيد افتتاحي سالب ${cashLabel}`,
              },
              {
                accountCode: cashCode,
                accountName: cashAccName,
                debit: 0,
                credit: baseAbs,
                currency: cashLineCur,
                nativeAmount: cashLineNative,
                memo: desc,
              },
            ];

      batch.set(doc(db, 'vouchers', vchId), {
        ownerId: uid,
        voucherNo,
        voucherType: 'opening',
        sourceModule: 'manual',
        sourceRef: '',
        date: entryDate,
        currency: entryCurrency,
        totalAmount: Number(absNumeric.toFixed(2)),
        description: desc,
        cashbox: input.cashbox,
        partyName: '',
        partyPhone: '',
        whatsappSentAt: '',
        lines,
        status: 'posted',
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      });

      if (existingCashAcc) {
        batch.update(doc(db, 'accounts', existingCashAcc.id), {
          balance: atomicIncrement(signedBaseAmount),
          updatedAt: now,
        });
      } else {
        batch.set(doc(db, 'accounts', cashAccId), {
          ownerId: uid,
          code: cashCode,
          name: cashLabel,
          parentCode: '11',
          type: 'asset',
          isGroup: false,
          currency: baseCur,
          balance: signedBaseAmount,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (equityAcc) {
        batch.update(doc(db, 'accounts', equityAcc.id), {
          balance: atomicIncrement(signedBaseAmount),
          updatedAt: now,
        });
      }

      try {
        await batch.commit();
        void recordAuditLog(
          'update',
          'الأرصدة الافتتاحية',
          `قيد افتتاحي ${dirLabel} لصندوق ${cashLabel}: ${formatMoney(numericAmount, entryCurrency)}`,
          voucherNo
        );
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `vouchers/${vchId}`);
        return false;
      }
    },
    [
      uid,
      activeOperatorRole,
      activeSettings,
      vouchers,
      findAccountByCode,
      currentDevice.platform,
      operatorLabel,
      setAccountOpeningBalances,
      recordAuditLog,
    ]
  );

  const transferBetweenAccounts = useCallback(
    async (input: {
      mode?: 'accounts' | 'parties' | 'mixed' | 'universal';
      date: string;
      currency: CurrencyCode;
      amount: number;
      fee?: number;
      fromAccountCode: string;
      toAccountCode: string;
      fromPartyId?: string;
      toPartyId?: string;
      note?: string;
      whatsappPhone?: string;
    }): Promise<{
      voucher: Voucher;
      fromLabel: string;
      toLabel: string;
      baseAmount: number;
      baseFee: number;
    } | null> => {
      if (!uid) return null;
      const nativeAmount = Number(input.amount) || 0;
      const nativeFee = Math.max(0, Number(input.fee) || 0);
      if (nativeAmount <= 0) return null;

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const entryDate = clampStr(input.date || todayISO(), 32);
      const baseCur = activeSettings.baseCurrency || 'YER';
      const entryCurrency: CurrencyCode = input.currency || baseCur;
      const { rates } = getEffectiveRatesForDate(activeSettings, entryDate);
      const fx = entryCurrency === baseCur ? 1 : Number(rates[entryCurrency]) || 1;
      const baseAmount =
        entryCurrency === baseCur
          ? Number(nativeAmount.toFixed(2))
          : convertToBase(nativeAmount, fx);
      const baseFee =
        nativeFee > 0
          ? entryCurrency === baseCur
            ? Number(nativeFee.toFixed(2))
            : convertToBase(nativeFee, fx)
          : 0;
      const toYerFromBase = (val: number) =>
        baseCur === 'YER' ? val : convertBaseToForeign(val, Number(rates.YER) || 1);

      const vchId = makeId('vch');
      const liveVouchers = readEmbeddedWorkspaceData(
        uid,
        new Set<EmbeddedCollectionName>(['vouchers'])
      ).vouchers;
      const mergedVouchers =
        liveVouchers.length >= vouchers.length ? liveVouchers : [...vouchers, ...liveVouchers];
      const voucherNo = getNextUniqueVoucherNo(mergedVouchers);

      const fromParty = input.fromPartyId
        ? parties.find((p) => p.id === input.fromPartyId)
        : undefined;
      const toParty = input.toPartyId ? parties.find((p) => p.id === input.toPartyId) : undefined;

      const effectiveFromCode = fromParty
        ? fromParty.accountCode || (fromParty.partyType === 'supplier' ? '2101' : '1201')
        : String(input.fromAccountCode || '').trim();
      const effectiveToCode = toParty
        ? toParty.accountCode || (toParty.partyType === 'supplier' ? '2101' : '1201')
        : String(input.toAccountCode || '').trim();

      if (!effectiveFromCode || !effectiveToCode) return null;
      if (!fromParty && !toParty && effectiveFromCode === effectiveToCode) return null;
      if (fromParty && toParty && fromParty.id === toParty.id) return null;

      const fromAcc = findAccountByCode(effectiveFromCode);
      const toAcc = findAccountByCode(effectiveToCode);
      const fromStd = !fromAcc
        ? STANDARD_CHART_ACCOUNTS.find((s) => s.code === effectiveFromCode)
        : undefined;
      const toStd = !toAcc
        ? STANDARD_CHART_ACCOUNTS.find((s) => s.code === effectiveToCode)
        : undefined;
      const fromCb = !fromParty ? getCashboxByAccountCode(effectiveFromCode) : undefined;
      const toCb = !toParty ? getCashboxByAccountCode(effectiveToCode) : undefined;
      const resolvedCashbox: CashboxType = fromCb || toCb || 'main';

      const fromLabel = fromParty
        ? fromParty.name
        : fromAcc?.name || fromStd?.name || (fromCb ? CASHBOX_LABELS[fromCb] : effectiveFromCode);
      const toLabel = toParty
        ? toParty.name
        : toAcc?.name || toStd?.name || (toCb ? CASHBOX_LABELS[toCb] : effectiveToCode);
      const partyName = `${fromLabel} ← ${toLabel}`;

      const toIsMainCash =
        !toParty && (effectiveToCode === '1101' || effectiveToCode === '1102');
      const fromIsMainCash =
        !fromParty && (effectiveFromCode === '1101' || effectiveFromCode === '1102');
      const totalOutBase = Number((baseAmount + baseFee).toFixed(2));
      const totalOutNative = Number((nativeAmount + nativeFee).toFixed(2));

      const lines: VoucherLine[] = [
        {
          accountCode: effectiveToCode,
          accountName: toAcc?.name || toStd?.name || toLabel,
          debit: baseAmount,
          credit: 0,
          currency: toIsMainCash ? 'YER' : entryCurrency,
          nativeAmount: toIsMainCash ? toYerFromBase(baseAmount) : nativeAmount,
          ...(toParty ? { partyId: toParty.id, partyName: toParty.name } : {}),
          memo: `وارد تحويل من ${fromLabel}`,
        },
      ];

      const feeAcc = findAccountByCode('5201') || findAccountByCode('5202');
      const feeCode = feeAcc?.code || '5201';
      if (baseFee > 0) {
        lines.push({
          accountCode: feeCode,
          accountName: feeAcc?.name || 'عمولات ومصاريف تحويل',
          debit: baseFee,
          credit: 0,
          currency: entryCurrency,
          nativeAmount: nativeFee,
          memo: `عمولة تحويل ${fromLabel} ← ${toLabel}`,
        });
      }

      lines.push({
        accountCode: effectiveFromCode,
        accountName: fromAcc?.name || fromStd?.name || fromLabel,
        debit: 0,
        credit: totalOutBase,
        currency: fromIsMainCash ? 'YER' : entryCurrency,
        nativeAmount: fromIsMainCash ? toYerFromBase(totalOutBase) : totalOutNative,
        ...(fromParty ? { partyId: fromParty.id, partyName: fromParty.name } : {}),
        memo: `صادر تحويل إلى ${toLabel}`,
      });

      // Update party balances if either side (or both) is a Party
      if (fromParty) {
        batch.update(doc(db, 'parties', fromParty.id), {
          balance: atomicIncrement(-totalOutBase),
          updatedAt: now,
        });
      }
      if (toParty) {
        batch.update(doc(db, 'parties', toParty.id), {
          balance: atomicIncrement(baseAmount),
          updatedAt: now,
        });
      }

      // Apply account balance deltas (auto-create missing standard cashboxes or chart accounts if needed)
      const accDeltas: Record<string, number> = {};
      for (const l of lines) {
        const acc = findAccountByCode(l.accountCode);
        const stdDef = !acc
          ? STANDARD_CHART_ACCOUNTS.find((s) => s.code === l.accountCode)
          : undefined;
        const resolvedType = acc?.type || stdDef?.type || 'asset';
        const isDebitNormal = resolvedType === 'asset' || resolvedType === 'expense';
        const effect = isDebitNormal ? l.debit - l.credit : l.credit - l.debit;
        accDeltas[l.accountCode] = Number(((accDeltas[l.accountCode] || 0) + effect).toFixed(2));
      }

      for (const [code, delta] of Object.entries(accDeltas)) {
        if (Math.abs(delta) < 0.005) continue;
        const existingAcc = findAccountByCode(code);
        if (existingAcc) {
          batch.update(doc(db, 'accounts', existingAcc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        } else {
          const stdCb = getCashboxByAccountCode(code);
          const stdDef = STANDARD_CHART_ACCOUNTS.find((s) => s.code === code);
          if (stdCb || stdDef) {
            const newAccId = `acc_${uid.slice(0, 6)}_${code}`;
            batch.set(doc(db, 'accounts', newAccId), {
              ownerId: uid,
              code,
              name: stdDef?.name || (stdCb ? CASHBOX_LABELS[stdCb] : code),
              parentCode: stdDef?.parentCode || '11',
              type: stdDef?.type || 'asset',
              isGroup: false,
              currency: stdCb === 'main' ? 'YER' : baseCur,
              balance: delta,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }

      const finalDesc = clampStr(
        input.note?.trim() ||
          `تحويل بين الحسابات: من ${fromLabel} إلى ${toLabel} (${formatMoney(nativeAmount, entryCurrency)})`,
        400
      );

      const voucherPayload = {
        ownerId: uid,
        voucherNo,
        voucherType: 'journal' as const,
        sourceModule: 'manual' as const,
        sourceRef: 'TRANSFER',
        date: entryDate,
        currency: entryCurrency,
        exchangeRateAtTime: fx,
        exchangeRatesSnapshot: rates,
        isDeleted: false,
        totalAmount: Number(nativeAmount.toFixed(2)),
        nativeAmount: Number(nativeAmount.toFixed(2)),
        description: finalDesc,
        cashbox: resolvedCashbox,
        partyName: clampStr(partyName, 120),
        partyPhone: clampStr(input.whatsappPhone, 40),
        whatsappSentAt: '',
        lines,
        status: 'posted' as const,
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      };

      batch.set(doc(db, 'vouchers', vchId), voucherPayload);

      try {
        await batch.commit();
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'تحويل بين الحسابات / الصناديق',
          docRef: voucherNo,
          date: entryDate,
          partyName: `${fromLabel} ← ${toLabel}`,
          partyPhone: input.whatsappPhone,
          amount: Number(nativeAmount.toFixed(2)),
          currency: entryCurrency,
          cashbox: resolvedCashbox,
          details: finalDesc,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'transfer',
          'تحويل الحسابات',
          `تحويل ${formatMoney(nativeAmount, entryCurrency)} من ${fromLabel} إلى ${toLabel}`,
          voucherNo
        );
        return {
          voucher: { id: vchId, ...voucherPayload },
          fromLabel,
          toLabel,
          baseAmount,
          baseFee,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `vouchers/${vchId}`);
        return null;
      }
    },
    [uid, activeSettings, vouchers, parties, findAccountByCode, currentDevice.platform, operatorLabel, recordAuditLog]
  );

  const deleteVoucherWithReversal = useCallback(
    async (voucher: Voucher): Promise<void> => {
      if (!uid) return;
      const batch = writeBatch(db);
      const now = serverTimestamp();

      batch.delete(doc(db, 'vouchers', voucher.id));

      // Reverse account balances
      const accDeltas: Record<string, number> = {};
      for (const line of voucher.lines || []) {
        const normalizedCode = line.accountCode === '1102' ? '1101' : line.accountCode;
        const acc = findAccountByCode(normalizedCode);
        if (!acc) continue;
        const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
        const effect = isDebitNormal
          ? Number(line.debit || 0) - Number(line.credit || 0)
          : Number(line.credit || 0) - Number(line.debit || 0);
        accDeltas[normalizedCode] = Number(((accDeltas[normalizedCode] || 0) - effect).toFixed(2));
      }
      for (const [code, delta] of Object.entries(accDeltas)) {
        if (Math.abs(delta) < 0.005) continue;
        const acc = findAccountByCode(code);
        if (acc) {
          batch.update(doc(db, 'accounts', acc.id), {
            balance: atomicIncrement(delta),
            updatedAt: now,
          });
        }
      }

      // Reverse party balances (supports multi-party per-line vouchers and legacy single-party vouchers)
      const linesWithParty = (voucher.lines || []).filter((l) => Boolean(l.partyId || l.partyName));
      if (linesWithParty.length > 0) {
        const reversePartyDeltas = new Map<string, number>();
        for (const l of linesWithParty) {
          const matched = l.partyId
            ? parties.find((p) => p.id === l.partyId)
            : parties.find((p) => String(p?.name || '').trim() === String(l.partyName || '').trim());
          if (!matched) continue;
          const signedEffect = Number(((Number(l.debit) || 0) - (Number(l.credit) || 0)).toFixed(2));
          reversePartyDeltas.set(
            matched.id,
            Number(((reversePartyDeltas.get(matched.id) || 0) - signedEffect).toFixed(2))
          );
        }
        for (const [pId, delta] of reversePartyDeltas.entries()) {
          if (Math.abs(delta) < 0.005) continue;
          const party = parties.find((p) => p.id === pId);
          if (party) {
            batch.update(doc(db, 'parties', party.id), {
              balance: atomicIncrement(delta),
              updatedAt: now,
            });
          }
        }
      } else if (
        (voucher.voucherType === 'receipt' || voucher.voucherType === 'payment') &&
        voucher.partyName
      ) {
        const party = parties.find(
          (p) => String(p?.name || '').trim() === String(voucher.partyName || '').trim()
        );
        if (party) {
          const totalDebitBase = Number(
            (voucher.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
          );
          const reverseDelta = voucher.voucherType === 'receipt' ? totalDebitBase : -totalDebitBase;
          batch.update(doc(db, 'parties', party.id), {
            balance: atomicIncrement(reverseDelta),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        // Guarantee voucher delete reaches Firestore immediately even if an unrelated balance update deferred
        const voucherDocPath = `vouchers/${voucher.id}`;
        const pendingPaths = new Set(getPendingCloudOps(uid).map((op) => op.path));
        if (canPushDirectToCloud() && pendingPaths.has(voucherDocPath)) {
          const vOutcome = await runCloudWriteWithTimeout(
            rawDeleteDoc(doc(db, 'vouchers', voucher.id)),
            4500
          );
          let deletedConfirmed = vOutcome === 'synced';
          if (!deletedConfirmed && vOutcome === 'error') {
            try {
              const docSnap = await getDocFromServer(doc(db, 'vouchers', voucher.id));
              deletedConfirmed = !docSnap.exists();
            } catch {
              deletedConfirmed = false;
            }
          }
          if (deletedConfirmed) {
            clearPendingCloudOps(uid, [voucherDocPath]);
            scheduleCloudSyncStampBump(uid, [voucherDocPath], true);
          }
        }
        await saveTrashSnapshot({
          entityType: 'voucher',
          originalId: voucher.id,
          title: `سند ${voucher.voucherNo} (${voucher.description})`,
          subtitle: `الطرف: ${voucher.partyName || '—'} · التاريخ: ${voucher.date}`,
          amountSummary: formatMoney(voucher.totalAmount, voucher.currency),
          payload: voucher as unknown as Record<string, unknown>,
        });
        await flushEmbeddedDbPersist();
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'delete',
          title: `حذف سند مالي (${voucher.voucherNo})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: voucher.voucherNo,
          details: [
            `رقم السند: ${voucher.voucherNo}`,
            `البيان: ${voucher.description}`,
            `الطرف: ${voucher.partyName || '—'}`,
            `المبلغ: ${formatMoney(voucher.totalAmount, voucher.currency)}`,
          ],
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'delete',
          operationLabel: VOUCHER_TYPE_LABELS[voucher.voucherType] || 'سند مالي',
          docRef: voucher.voucherNo,
          date: voucher.date,
          partyName: voucher.partyName,
          amount: voucher.totalAmount,
          currency: voucher.currency,
          cashbox: voucher.cashbox,
          details: `تم حذف السند وعكس قيوده — ${voucher.description}`,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'delete',
          'الحسابات والسندات',
          `حذف السند ${voucher.voucherNo} (${voucher.description}) بمبلغ ${formatMoney(voucher.totalAmount, voucher.currency)}`,
          voucher.voucherNo
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `vouchers/${voucher.id}`);
      }
    },
    [
      uid,
      findAccountByCode,
      parties,
      recordAuditLog,
      saveTrashSnapshot,
      activeSettings,
      operatorLabel,
      activeOperatorRole,
    ]
  );

  // ---------------------------------------------------------------------------
  // 1. Cashier Shift Close & Daily Cashbox Reconciliation
  // ---------------------------------------------------------------------------
  const closeCashierShift = useCallback(
    async (input: {
      date?: string;
      items: ShiftCloseCashboxItem[];
      notes?: string;
      postVarianceVoucher?: boolean;
    }): Promise<ShiftCloseRecord | null> => {
      if (!uid || input.items.length === 0) return null;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const shiftDate = clampStr(input.date || todayISO(), 32);
      const baseCur = activeSettings.baseCurrency || 'YER';
      const shiftId = makeId('shf');
      const shiftNo = `SHF-${String(shiftCloses.length + 1).padStart(4, '0')}`;

      const cleanItems: ShiftCloseCashboxItem[] = input.items.slice(0, 15).map((it) => {
        const bookBalance = Number((Number(it.bookBalance) || 0).toFixed(2));
        const actualBalance = Number((Number(it.actualBalance) || 0).toFixed(2));
        const variance = Number((actualBalance - bookBalance).toFixed(2));
        return {
          cashbox: it.cashbox,
          accountCode: clampStr(it.accountCode, 20),
          label: clampStr(it.label, 80),
          bookBalance,
          actualBalance,
          variance,
        };
      });

      const totalBook = Number(cleanItems.reduce((s, i) => s + i.bookBalance, 0).toFixed(2));
      const totalActual = Number(cleanItems.reduce((s, i) => s + i.actualBalance, 0).toFixed(2));
      const totalVariance = Number((totalActual - totalBook).toFixed(2));

      let varianceVoucherNo = '';
      const nonZeroItems = cleanItems.filter((i) => Math.abs(i.variance) >= 0.01);

      if (input.postVarianceVoucher !== false && nonZeroItems.length > 0) {
        const vchId = makeId('vch');
        varianceVoucherNo = getNextUniqueVoucherNo(vouchers);
        const lines: VoucherLine[] = [];
        let shortageSum = 0;
        let surplusSum = 0;

        for (const item of nonZeroItems) {
          if (item.variance > 0) {
            // Surplus: Debit Cashbox, Credit Surplus Revenue (4109)
            lines.push({
              accountCode: item.accountCode,
              accountName: item.label,
              debit: item.variance,
              credit: 0,
              memo: `زيادة جرد وردية ${shiftNo} — ${item.label}`,
            });
            surplusSum = Number((surplusSum + item.variance).toFixed(2));
          } else {
            const absDiff = Number(Math.abs(item.variance).toFixed(2));
            // Shortage: Debit Shortage Expense (5209), Credit Cashbox
            lines.push({
              accountCode: item.accountCode,
              accountName: item.label,
              debit: 0,
              credit: absDiff,
              memo: `عجز جرد وردية ${shiftNo} — ${item.label}`,
            });
            shortageSum = Number((shortageSum + absDiff).toFixed(2));
          }

          const cbAcc = findAccountByCode(item.accountCode);
          if (cbAcc) {
            batch.update(doc(db, 'accounts', cbAcc.id), {
              balance: item.actualBalance,
              updatedAt: now,
            });
          }
        }

        if (shortageSum > 0) {
          const shortAcc = findAccountByCode('5209');
          lines.push({
            accountCode: '5209',
            accountName: shortAcc?.name || 'فروقات وعجز الصندوق',
            debit: shortageSum,
            credit: 0,
            memo: `تسوية عجز جرد وردية ${shiftNo}`,
          });
          if (shortAcc) {
            batch.update(doc(db, 'accounts', shortAcc.id), {
              balance: atomicIncrement(shortageSum),
              updatedAt: now,
            });
          } else {
            const accId = `acc_${uid.slice(0, 6)}_5209`;
            batch.set(doc(db, 'accounts', accId), {
              ownerId: uid,
              code: '5209',
              name: 'فروقات وعجز الصندوق',
              parentCode: '52',
              type: 'expense',
              isGroup: false,
              currency: baseCur,
              balance: shortageSum,
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        if (surplusSum > 0) {
          const surpAcc = findAccountByCode('4109');
          lines.push({
            accountCode: '4109',
            accountName: surpAcc?.name || 'إيرادات زيادة جرد الصندوق',
            debit: 0,
            credit: surplusSum,
            memo: `تسوية زيادة جرد وردية ${shiftNo}`,
          });
          if (surpAcc) {
            batch.update(doc(db, 'accounts', surpAcc.id), {
              balance: atomicIncrement(surplusSum),
              updatedAt: now,
            });
          } else {
            const accId = `acc_${uid.slice(0, 6)}_4109`;
            batch.set(doc(db, 'accounts', accId), {
              ownerId: uid,
              code: '4109',
              name: 'إيرادات زيادة جرد الصندوق',
              parentCode: '41',
              type: 'revenue',
              isGroup: false,
              currency: baseCur,
              balance: surplusSum,
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        const totalLineDebit = Number(lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
        batch.set(doc(db, 'vouchers', vchId), {
          ownerId: uid,
          voucherNo: varianceVoucherNo,
          voucherType: 'journal',
          sourceModule: 'manual',
          sourceRef: shiftNo,
          date: shiftDate,
          currency: baseCur,
          totalAmount: totalLineDebit,
          description: `قيد تسوية فروقات جرد الوردية ${shiftNo}`,
          cashbox: 'main',
          partyName: operatorLabel,
          partyPhone: '',
          whatsappSentAt: '',
          lines,
          status: 'posted',
          sourcePlatform: currentDevice.platform,
          recordedBy: operatorLabel,
          createdAt: now,
          updatedAt: now,
        });
      }

      const payload = {
        ownerId: uid,
        shiftNo,
        date: shiftDate,
        closedBy: operatorLabel,
        currency: baseCur,
        items: cleanItems,
        totalBook,
        totalActual,
        totalVariance,
        varianceVoucherNo,
        notes: clampStr(input.notes, 400),
        createdAt: now,
        updatedAt: now,
      };

      batch.set(doc(db, 'shiftCloses', shiftId), payload);

      try {
        await batch.commit();
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'إقفال وردية وجرد صناديق',
          docRef: shiftNo,
          date: shiftDate,
          amount: totalActual,
          currency: baseCur,
          details: `الرصيد الدفتري: ${formatMoney(totalBook, baseCur)} | الفعلي: ${formatMoney(totalActual, baseCur)} | الفرق: ${formatMoney(totalVariance, baseCur)}`,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'shift_close',
          'إقفال الوردية',
          `إقفال وردية ${shiftNo} — دفتري: ${formatMoney(totalBook, baseCur)} | فعلي: ${formatMoney(totalActual, baseCur)} | فرق: ${formatMoney(totalVariance, baseCur)}`,
          shiftNo
        );
        return { id: shiftId, ...payload };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `shiftCloses/${shiftId}`);
        return null;
      }
    },
    [uid, activeSettings.baseCurrency, shiftCloses.length, vouchers, findAccountByCode, operatorLabel, currentDevice.platform, recordAuditLog]
  );

  // ---------------------------------------------------------------------------
  // 2. Quick Daily Expenses, Salaries & Staff Advances
  // ---------------------------------------------------------------------------
  const recordQuickExpense = useCallback(
    async (input: {
      categoryId: string;
      amount: number;
      currency: CurrencyCode;
      cashbox: CashboxType;
      date?: string;
      employeeName?: string;
      beneficiaryPhone?: string;
      note?: string;
    }): Promise<Voucher | null> => {
      if (!uid) return null;
      const nativeAmount = Number(input.amount) || 0;
      if (nativeAmount <= 0) return null;

      const customAccCode = input.categoryId.startsWith('acc:')
        ? input.categoryId.slice(4)
        : '';
      const matchedCustomAcc = customAccCode
        ? findAccountByCode(customAccCode)
        : !EXPENSE_CATEGORIES.some((c) => c.id === input.categoryId)
        ? accounts.find((a) => a.type === 'expense' && a.code === input.categoryId)
        : undefined;

      const cat = matchedCustomAcc
        ? {
            id: `acc_${matchedCustomAcc.code}`,
            label: matchedCustomAcc.name,
            accountCode: matchedCustomAcc.code,
            accountName: matchedCustomAcc.name,
            isPayroll: false,
          }
        : EXPENSE_CATEGORIES.find((c) => c.id === input.categoryId) ||
          EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const entryDate = clampStr(input.date || todayISO(), 32);
      const baseCur = activeSettings.baseCurrency || 'YER';
      const entryCurrency: CurrencyCode = input.currency || baseCur;
      const { rates } = getEffectiveRatesForDate(activeSettings, entryDate);
      const fx = entryCurrency === baseCur ? 1 : Number(rates[entryCurrency]) || 1;
      const baseAmount =
        entryCurrency === baseCur
          ? Number(nativeAmount.toFixed(2))
          : convertToBase(nativeAmount, fx);

      const vchId = makeId('vch');
      const voucherNo = getNextUniqueVoucherNo(vouchers);
      const cashCode = getCashboxAccountCode(input.cashbox);
      const cashAcc = findAccountByCode(cashCode);
      const cashName = cashAcc?.name || CASHBOX_LABELS[input.cashbox];
      const expAcc = findAccountByCode(cat.accountCode);
      const expName = expAcc?.name || cat.accountName;

      const empSuffix = input.employeeName?.trim() ? ` — ${input.employeeName.trim()}` : '';
      const noteSuffix = input.note?.trim() ? ` (${input.note.trim()})` : '';
      const description = clampStr(`${cat.label}${empSuffix}${noteSuffix}`, 400);

      const isMainCashExp = cashCode === '1101' || cashCode === '1102';
      const mainCashExpYer = isMainCashExp
        ? toYerAmountFromBase(baseAmount, baseCur, rates)
        : Number(nativeAmount.toFixed(2));
      const lines: VoucherLine[] = [
        {
          accountCode: cat.accountCode,
          accountName: expName,
          debit: baseAmount,
          credit: 0,
          currency: entryCurrency,
          nativeAmount: Number(nativeAmount.toFixed(2)),
          memo: description,
        },
        {
          accountCode: cashCode,
          accountName: cashName,
          debit: 0,
          credit: baseAmount,
          currency: isMainCashExp ? 'YER' : entryCurrency,
          nativeAmount: mainCashExpYer,
          memo: `صرف من ${cashName}`,
        },
      ];

      const voucherPayload = {
        ownerId: uid,
        voucherNo,
        voucherType: 'payment' as const,
        sourceModule: 'manual' as const,
        sourceRef: `EXP:${cat.id}`,
        date: entryDate,
        currency: entryCurrency,
        exchangeRateAtTime: fx,
        exchangeRatesSnapshot: rates,
        isDeleted: false,
        totalAmount: Number(nativeAmount.toFixed(2)),
        description,
        cashbox: input.cashbox,
        partyName: clampStr(input.employeeName?.trim() || cat.label, 120),
        partyPhone: clampStr(input.beneficiaryPhone, 40),
        whatsappSentAt: '',
        lines,
        status: 'posted' as const,
        sourcePlatform: currentDevice.platform,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      };

      batch.set(doc(db, 'vouchers', vchId), voucherPayload);

      if (expAcc) {
        batch.update(doc(db, 'accounts', expAcc.id), {
          balance: atomicIncrement(baseAmount),
          updatedAt: now,
        });
      } else {
        const expId = `acc_${uid.slice(0, 6)}_${cat.accountCode}`;
        batch.set(doc(db, 'accounts', expId), {
          ownerId: uid,
          code: cat.accountCode,
          name: cat.accountName,
          parentCode: '52',
          type: 'expense',
          isGroup: false,
          currency: baseCur,
          balance: baseAmount,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (cashAcc) {
        batch.update(doc(db, 'accounts', cashAcc.id), {
          balance: atomicIncrement(-baseAmount),
          updatedAt: now,
        });
      }

      try {
        await batch.commit();
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'مصروف / راتب سريع',
          docRef: voucherNo,
          date: entryDate,
          partyName: input.employeeName?.trim() || cat.label,
          partyPhone: input.beneficiaryPhone,
          amount: Number(nativeAmount.toFixed(2)),
          currency: entryCurrency,
          cashbox: input.cashbox,
          details: description,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'expense',
          'المصاريف والرواتب',
          `${description} — ${formatMoney(nativeAmount, entryCurrency)} من ${cashName}`,
          voucherNo
        );
        return { id: vchId, ...voucherPayload };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `vouchers/${vchId}`);
        return null;
      }
    },
    [uid, activeSettings, vouchers, findAccountByCode, currentDevice.platform, operatorLabel, recordAuditLog]
  );

  // ---------------------------------------------------------------------------
  // 3. Barcode Stocktake Audit & Warehouse Stock Transfer
  // ---------------------------------------------------------------------------
  const commitStocktakeAudit = useCallback(
    async (input: {
      items: { productId: string; actualQty: number }[];
      note?: string;
    }): Promise<{ updatedCount: number; varianceValue: number; voucherNo: string } | null> => {
      if (!uid || input.items.length === 0) return null;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const baseCur = activeSettings.baseCurrency || 'YER';
      const entryDate = todayISO();

      let updatedCount = 0;
      let netVarianceValue = 0;
      const summaryParts: string[] = [];

      for (const item of input.items) {
        const prod = products.find((p) => p.id === item.productId);
        if (!prod) continue;
        const actualQty = Math.max(0, Math.round(Number(item.actualQty) || 0));
        const diffQty = actualQty - prod.stockQty;
        if (diffQty === 0) continue;

        batch.update(doc(db, 'products', prod.id), {
          stockQty: actualQty,
          updatedAt: now,
        });
        updatedCount += 1;
        const valDiff = Number((diffQty * (prod.costPrice || 0)).toFixed(2));
        netVarianceValue = Number((netVarianceValue + valDiff).toFixed(2));
        if (summaryParts.length < 4) {
          summaryParts.push(`${prod.name} (${diffQty > 0 ? `+${diffQty}` : diffQty})`);
        }
      }

      if (updatedCount === 0) return { updatedCount: 0, varianceValue: 0, voucherNo: '' };

      let voucherNo = '';
      if (Math.abs(netVarianceValue) >= 0.01) {
        const vchId = makeId('vch');
        voucherNo = getNextUniqueVoucherNo(vouchers);
        const absVal = Number(Math.abs(netVarianceValue).toFixed(2));
        const invAcc = findAccountByCode('1301');
        const varAcc = findAccountByCode('5208');
        const lines: VoucherLine[] =
          netVarianceValue > 0
            ? [
                {
                  accountCode: '1301',
                  accountName: invAcc?.name || 'مخزون الهواتف والإلكترونيات',
                  debit: absVal,
                  credit: 0,
                  memo: `زيادة جرد مخزني (${updatedCount} صنف)`,
                },
                {
                  accountCode: '5208',
                  accountName: varAcc?.name || 'تسوية فروقات جرد المخزون',
                  debit: 0,
                  credit: absVal,
                  memo: `تسوية زيادة جرد مخزني`,
                },
              ]
            : [
                {
                  accountCode: '5208',
                  accountName: varAcc?.name || 'تسوية فروقات جرد المخزون',
                  debit: absVal,
                  credit: 0,
                  memo: `عجز جرد مخزني (${updatedCount} صنف)`,
                },
                {
                  accountCode: '1301',
                  accountName: invAcc?.name || 'مخزون الهواتف والإلكترونيات',
                  debit: 0,
                  credit: absVal,
                  memo: `خصم عجز جرد مخزني`,
                },
              ];

        batch.set(doc(db, 'vouchers', vchId), {
          ownerId: uid,
          voucherNo,
          voucherType: 'journal',
          sourceModule: 'manual',
          sourceRef: 'STOCKTAKE',
          date: entryDate,
          currency: baseCur,
          totalAmount: absVal,
          description: clampStr(
            input.note?.trim() || `قيد تسوية جرد المخزون (${updatedCount} أصناف)`,
            400
          ),
          cashbox: 'main',
          partyName: operatorLabel,
          partyPhone: '',
          whatsappSentAt: '',
          lines,
          status: 'posted',
          sourcePlatform: currentDevice.platform,
          recordedBy: operatorLabel,
          createdAt: now,
          updatedAt: now,
        });

        if (invAcc) {
          batch.update(doc(db, 'accounts', invAcc.id), {
            balance: atomicIncrement(netVarianceValue),
            updatedAt: now,
          });
        }
        if (varAcc) {
          batch.update(doc(db, 'accounts', varAcc.id), {
            balance: atomicIncrement(-netVarianceValue),
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        recordAuditLog(
          'stock_audit',
          'جرد المخزون',
          `اعتماد جرد ${updatedCount} صنف (${summaryParts.join('، ')}) — صافي فرق القيمة ${formatMoney(netVarianceValue, baseCur)}`,
          voucherNo || 'STOCKTAKE'
        );
        return { updatedCount, varianceValue: netVarianceValue, voucherNo };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'products/stocktake');
        return null;
      }
    },
    [uid, activeSettings.baseCurrency, products, vouchers, findAccountByCode, operatorLabel, currentDevice.platform, recordAuditLog]
  );

  const transferProductBetweenWarehouses = useCallback(
    async (input: {
      productId: string;
      toWarehouse: WarehouseCode;
      qty: number;
      note?: string;
    }): Promise<{ transferRef: string; productName: string; fromWarehouse: WarehouseCode; toWarehouse: WarehouseCode; qty: number } | null> => {
      if (!uid) return null;
      const prod = products.find((p) => p.id === input.productId);
      const fromWh = prod ? normalizeWarehouseCode(prod.warehouse) : 'main';
      const toWh = normalizeWarehouseCode(input.toWarehouse);
      if (!prod || fromWh === toWh) return null;
      const qty = Math.floor(Number(input.qty) || 0);
      if (qty <= 0 || qty > prod.stockQty) return null;

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const transferTitle = getStockTransferTitle(fromWh, toWh);
      const transferPrefix = transferTitle === 'قبض مخزني' ? 'RCV' : 'ISS';
      const transferRef = `${transferPrefix}-${Date.now().toString().slice(-6)}`;

      // Look for an identical product already residing in destination warehouse
      const existingTarget = products.find(
        (p) =>
          p.id !== prod.id &&
          normalizeWarehouseCode(p.warehouse) === toWh &&
          ((prod.barcode &&
            p.barcode &&
            String(p.barcode).trim() === String(prod.barcode).trim()) ||
            (prod.sku &&
              p.sku &&
              String(p.sku).trim().toLowerCase() === String(prod.sku).trim().toLowerCase()) ||
            String(p?.name || '').trim() === String(prod?.name || '').trim())
      );

      if (qty === prod.stockQty && !existingTarget) {
        batch.update(doc(db, 'products', prod.id), {
          warehouse: toWh,
          updatedAt: now,
        });
      } else {
        batch.update(doc(db, 'products', prod.id), {
          stockQty: atomicIncrement(-qty),
          updatedAt: now,
        });

        if (existingTarget) {
          batch.update(doc(db, 'products', existingTarget.id), {
            stockQty: atomicIncrement(qty),
            updatedAt: now,
          });
        } else {
          const newId = makeId('prd');
          batch.set(doc(db, 'products', newId), {
            ownerId: uid,
            sku: clampStr(prod.sku, 64),
            barcode: clampStr(prod.barcode, 64),
            name: clampStr(prod.name, 160),
            category: prod.category,
            brand: clampStr(prod.brand, 80),
            warehouse: toWh,
            unit: clampStr(prod.unit || 'قطعة', 32),
            supplierId: clampStr(prod.supplierId, 128),
            supplierName: clampStr(prod.supplierName, 120),
            requiresImei: Boolean(prod.requiresImei),
            costPrice: prod.costPrice,
            retailPrice: prod.retailPrice,
            semiWholesalePrice: prod.semiWholesalePrice,
            wholesalePrice: prod.wholesalePrice,
            stockQty: qty,
            minStock: prod.minStock,
            warrantyMonths: prod.warrantyMonths,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      try {
        await batch.commit();
        recordAuditLog(
          'stock_transfer',
          transferTitle,
          `${transferTitle}: ${qty} × ${prod.name} من ${WAREHOUSE_LABELS[fromWh]} إلى ${WAREHOUSE_LABELS[toWh]}${input.note ? ` (${input.note})` : ''}`,
          transferRef
        );
        return {
          transferRef,
          productName: prod.name,
          fromWarehouse: fromWh,
          toWarehouse: toWh,
          qty,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `products/${prod.id}`);
        return null;
      }
    },
    [uid, products, recordAuditLog]
  );

  const transferProductsBatch = useCallback(
    async (input: {
      fromWarehouse: WarehouseCode;
      toWarehouse: WarehouseCode;
      items: { productId: string; qty: number }[];
      note?: string;
    }): Promise<StockTransferSlip | null> => {
      if (!uid) return null;
      const fromWh = normalizeWarehouseCode(input.fromWarehouse);
      const toWh = normalizeWarehouseCode(input.toWarehouse);
      if (fromWh === toWh || !Array.isArray(input.items) || input.items.length === 0) {
        return null;
      }

      // Merge duplicate productIds in the same transfer slip
      const qtyByProductId = new Map<string, number>();
      for (const line of input.items) {
        const pid = String(line.productId || '').trim();
        const q = Math.floor(Number(line.qty) || 0);
        if (!pid || q <= 0) continue;
        qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + q);
      }
      if (qtyByProductId.size === 0) return null;

      const slipItems: StockTransferSlipItem[] = [];
      const batch = writeBatch(db);
      const now = serverTimestamp();

      for (const [pid, qty] of qtyByProductId.entries()) {
        const prod = products.find((p) => p.id === pid);
        if (!prod) continue;
        const prodWh = normalizeWarehouseCode(prod.warehouse);
        if (prodWh !== fromWh) continue;
        const safeQty = Math.min(qty, Math.max(0, Math.floor(Number(prod.stockQty) || 0)));
        if (safeQty <= 0) continue;

        const existingTarget = products.find(
          (p) =>
            p.id !== prod.id &&
            normalizeWarehouseCode(p.warehouse) === toWh &&
            ((prod.barcode &&
              p.barcode &&
              String(p.barcode).trim() === String(prod.barcode).trim()) ||
              (prod.sku &&
                p.sku &&
                String(p.sku).trim().toLowerCase() === String(prod.sku).trim().toLowerCase()) ||
              String(p?.name || '').trim() === String(prod?.name || '').trim())
        );

        if (safeQty === prod.stockQty && !existingTarget) {
          batch.update(doc(db, 'products', prod.id), {
            warehouse: toWh,
            updatedAt: now,
          });
        } else {
          batch.update(doc(db, 'products', prod.id), {
            stockQty: atomicIncrement(-safeQty),
            updatedAt: now,
          });

          if (existingTarget) {
            batch.update(doc(db, 'products', existingTarget.id), {
              stockQty: atomicIncrement(safeQty),
              updatedAt: now,
            });
          } else {
            const newId = makeId('prd');
            batch.set(doc(db, 'products', newId), {
              ownerId: uid,
              sku: clampStr(prod.sku, 64),
              barcode: clampStr(prod.barcode, 64),
              name: clampStr(prod.name, 160),
              category: prod.category,
              brand: clampStr(prod.brand, 80),
              warehouse: toWh,
              unit: clampStr(prod.unit || 'قطعة', 32),
              supplierId: clampStr(prod.supplierId, 128),
              supplierName: clampStr(prod.supplierName, 120),
              requiresImei: Boolean(prod.requiresImei),
              costPrice: prod.costPrice,
              retailPrice: prod.retailPrice,
              semiWholesalePrice: prod.semiWholesalePrice,
              wholesalePrice: prod.wholesalePrice,
              stockQty: safeQty,
              minStock: prod.minStock,
              warrantyMonths: prod.warrantyMonths,
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        slipItems.push({
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          barcode: prod.barcode,
          unit: prod.unit || 'قطعة',
          qty: safeQty,
          costPrice: Number(prod.costPrice) || 0,
          retailPrice: Number(prod.retailPrice) || 0,
        });
      }

      if (slipItems.length === 0) return null;

      const transferTitle = getStockTransferTitle(fromWh, toWh);
      const transferPrefix = transferTitle === 'قبض مخزني' ? 'RCV' : 'ISS';
      const transferRef = `${transferPrefix}-${Date.now().toString().slice(-6)}`;
      const totalQty = slipItems.reduce((s, it) => s + it.qty, 0);
      const totalCostValue = Number(
        slipItems.reduce((s, it) => s + it.qty * (it.costPrice || 0), 0).toFixed(2)
      );

      try {
        await batch.commit();
        recordAuditLog(
          'stock_transfer',
          transferTitle,
          `${transferTitle} (${slipItems.length} صنف / إجمالي ${totalQty}) من ${WAREHOUSE_LABELS[fromWh]} إلى ${WAREHOUSE_LABELS[toWh]}${input.note ? ` (${input.note})` : ''}`,
          transferRef
        );
        return {
          transferRef,
          transferTitle,
          fromWarehouse: fromWh,
          toWarehouse: toWh,
          date: todayISO(),
          note: input.note?.trim() || undefined,
          items: slipItems,
          totalQty,
          totalCostValue,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'products/transfer_batch');
        return null;
      }
    },
    [uid, products, recordAuditLog]
  );

  // ---------------------------------------------------------------------------
  // 4. Quotations (عروض الأسعار)
  // ---------------------------------------------------------------------------
  const createQuotation = useCallback(
    async (input: {
      partyId?: string;
      partyName: string;
      partyPhone?: string;
      currency: CurrencyCode;
      exchangeRate?: number;
      items: InvoiceItem[];
      discount: number;
      taxRate: number;
      validUntil: string;
      notes?: string;
      date?: string;
    }): Promise<Quotation | null> => {
      if (!uid || input.items.length === 0) return null;
      const now = serverTimestamp();
      const qId = makeId('quo');
      const maxNum = quotations.reduce((m, q) => {
        const n = parseInt(q.quotationNo.replace(/\D/g, ''), 10) || 0;
        return Math.max(m, n);
      }, 0);
      const quotationNo = `QT-${String(maxNum + 1).padStart(4, '0')}`;
      const date = clampStr(input.date || todayISO(), 32);
      const baseCur = activeSettings.baseCurrency || 'YER';
      const currency: CurrencyCode = input.currency || baseCur;
      const { rates } = getEffectiveRatesForDate(activeSettings, date);
      const exchangeRate =
        currency === baseCur
          ? 1
          : Number(input.exchangeRate) > 0
          ? Number(input.exchangeRate)
          : rates[currency] || 1;

      const cleanItems = input.items.slice(0, 50).map((it) => ({
        productId: clampStr(it.productId, 128),
        name: clampStr(it.name, 160),
        sku: clampStr(it.sku, 64),
        qty: Math.max(1, Number(it.qty) || 1),
        unitPrice: Math.max(0, Number(it.unitPrice) || 0),
        costPrice: Math.max(0, Number(it.costPrice) || 0),
        imei: clampStr(it.imei, 40),
        note: clampStr(it.note, 250),
        total: Number((Number(it.qty) * Number(it.unitPrice)).toFixed(2)),
      }));
      const subtotal = Number(cleanItems.reduce((s, i) => s + i.total, 0).toFixed(2));
      const discount = Math.min(subtotal, Math.max(0, Number(input.discount) || 0));
      const taxable = Math.max(0, subtotal - discount);
      const taxRate = Math.max(0, Number(input.taxRate) || 0);
      const tax = Number(((taxable * taxRate) / 100).toFixed(2));
      const total = Number((taxable + tax).toFixed(2));

      const payload = {
        ownerId: uid,
        quotationNo,
        partyId: clampStr(input.partyId, 128),
        partyName: clampStr(input.partyName || 'عميل نقدي', 120),
        partyPhone: clampStr(input.partyPhone, 40),
        currency,
        exchangeRate: Number(exchangeRate.toFixed(4)),
        items: cleanItems,
        subtotal,
        discount,
        taxRate,
        tax,
        total,
        validUntil: clampStr(input.validUntil || todayISO(), 32),
        status: 'open' as QuotationStatus,
        convertedInvoiceNo: '',
        notes: clampStr(input.notes, 500),
        date,
        recordedBy: operatorLabel,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await setDoc(doc(db, 'quotations', qId), payload);
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'عرض سعر جديد',
          docRef: quotationNo,
          date,
          partyName: payload.partyName,
          partyPhone: payload.partyPhone,
          amount: total,
          currency,
          details: `${cleanItems.length} صنف`,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'quotation',
          'عروض الأسعار',
          `إنشاء عرض سعر ${quotationNo} للعميل ${payload.partyName} بمبلغ ${formatMoney(total, currency)}`,
          quotationNo
        );
        return { id: qId, ...payload };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `quotations/${qId}`);
        return null;
      }
    },
    [uid, quotations, activeSettings, operatorLabel, recordAuditLog]
  );

  const updateQuotationStatus = useCallback(
    async (id: string, status: QuotationStatus, convertedInvoiceNo?: string): Promise<void> => {
      if (!uid) return;
      try {
        await updateDoc(doc(db, 'quotations', id), {
          status,
          ...(convertedInvoiceNo !== undefined
            ? { convertedInvoiceNo: clampStr(convertedInvoiceNo, 40) }
            : {}),
          updatedAt: serverTimestamp(),
        });
        const existingQ = quotations.find((q) => q.id === id);
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'update',
          operationLabel: 'تحديث عرض سعر',
          docRef: existingQ?.quotationNo || id,
          partyName: existingQ?.partyName,
          amount: existingQ?.total,
          currency: existingQ?.currency,
          details: convertedInvoiceNo
            ? `الحالة: ${status} | حُوّل إلى فاتورة #${convertedInvoiceNo}`
            : `الحالة: ${status}`,
          recordedBy: operatorLabel,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `quotations/${id}`);
      }
    },
    [uid, quotations, activeSettings, operatorLabel]
  );

  const deleteQuotation = useCallback(
    async (quotation: Quotation): Promise<void> => {
      if (!uid) return;
      try {
        await saveTrashSnapshot({
          entityType: 'quotation',
          originalId: quotation.id,
          title: `عرض سعر ${quotation.quotationNo} — ${quotation.partyName}`,
          subtitle: `التاريخ: ${quotation.date}`,
          amountSummary: formatMoney(quotation.total, quotation.currency),
          payload: quotation as unknown as Record<string, unknown>,
        });
        dispatchSupervisorWhatsAppAlert({
          settings: activeSettings,
          kind: 'delete',
          title: `حذف عرض سعر (${quotation.quotationNo})`,
          actorName: operatorLabel,
          actorRole: activeOperatorRole,
          docRef: quotation.quotationNo,
          details: [
            `رقم العرض: ${quotation.quotationNo}`,
            `العميل: ${quotation.partyName}`,
            `المبلغ: ${formatMoney(quotation.total, quotation.currency)}`,
          ],
        });
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'delete',
          operationLabel: 'حذف عرض سعر',
          docRef: quotation.quotationNo,
          date: quotation.date,
          partyName: quotation.partyName,
          amount: quotation.total,
          currency: quotation.currency,
          details: 'تم حذف عرض السعر ونقله إلى سلة المحذوفات',
          recordedBy: operatorLabel,
        });
        await deleteDoc(doc(db, 'quotations', quotation.id));
        await flushEmbeddedDbPersist();
        recordAuditLog(
          'delete',
          'عروض الأسعار',
          `حذف عرض السعر ${quotation.quotationNo} (${quotation.partyName})`,
          quotation.quotationNo
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `quotations/${quotation.id}`);
      }
    },
    [uid, recordAuditLog, saveTrashSnapshot, activeSettings, operatorLabel, activeOperatorRole]
  );

  // ---------------------------------------------------------------------------
  // Trash Bin Restore, Permanent Delete & Self-Audit Auto-Fix
  // ---------------------------------------------------------------------------
  const restoreTrashItem = useCallback(
    async (item: TrashItem): Promise<boolean> => {
      if (!uid || !item || !item.originalId) return false;
      const rawPayload = stripUndefinedDeep(item.payload || {}) as Record<string, unknown>;
      delete rawPayload.id;
      delete rawPayload.deleted;
      delete rawPayload.deletedAt;
      const now = serverTimestamp();
      const restoredDoc = {
        ...rawPayload,
        isDeleted: false,
        ownerId: uid,
        createdAt: now,
        updatedAt: now,
      };

      const collectionByEntity: Record<TrashEntityType, string> = {
        invoice: 'invoices',
        voucher: 'vouchers',
        party: 'parties',
        product: 'products',
        repair: 'repairs',
        installment: 'installments',
        account: 'accounts',
        quotation: 'quotations',
      };
      const targetCol = collectionByEntity[item.entityType];
      if (!targetCol) return false;

      try {
        // Explicit user restore: lift tombstone and remove from Trash Bin BEFORE writing restored doc
        clearDeletedTombstone(uid, targetCol as EmbeddedCollectionName, item.originalId);
        await deleteDoc(doc(db, 'trashItems', item.id));
        await setDoc(doc(db, targetCol, item.originalId), restoredDoc);
        await flushEmbeddedDbPersist();
        mirrorOperationToSystemGroup(activeSettings, {
          action: 'create',
          operationLabel: 'استعادة من سلة المحذوفات',
          docRef: item.originalId,
          details: `تمت استعادة: ${item.title}`,
          recordedBy: operatorLabel,
        });
        recordAuditLog(
          'create',
          'سلة المحذوفات',
          `استعادة ${item.title} من سلة المحذوفات`,
          item.originalId
        );
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `${targetCol}/${item.originalId}`);
        return false;
      }
    },
    [uid, recordAuditLog, activeSettings, operatorLabel]
  );

  const permanentlyDeleteTrashItem = useCallback(
    async (trashId: string): Promise<void> => {
      if (!uid || !trashId) return;
      const item = trashItems.find((t) => t.id === trashId);
      try {
        await deleteDoc(doc(db, 'trashItems', trashId));
        await flushEmbeddedDbPersist();
        if (item) {
          mirrorOperationToSystemGroup(activeSettings, {
            action: 'delete',
            operationLabel: 'حذف نهائي من سلة المحذوفات',
            docRef: item.originalId || trashId,
            details: `تم الحذف النهائي الدائم: ${item.title}`,
            recordedBy: operatorLabel,
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `trashItems/${trashId}`);
      }
    },
    [uid, trashItems, activeSettings, operatorLabel]
  );

  const emptyTrashBin = useCallback(async (): Promise<void> => {
    if (!uid || trashItems.length === 0) return;
    const count = trashItems.length;
    const batch = writeBatch(db);
    for (const item of trashItems) {
      batch.delete(doc(db, 'trashItems', item.id));
    }
    try {
      await batch.commit();
      await flushEmbeddedDbPersist();
      mirrorOperationToSystemGroup(activeSettings, {
        action: 'delete',
        operationLabel: 'إفراغ سلة المحذوفات',
        docRef: `TRASH-${count}`,
        details: `تم حذف ${count} عنصر نهائياً من سلة المحذوفات`,
        recordedBy: operatorLabel,
      });
      recordAuditLog('delete', 'سلة المحذوفات', `إفراغ سلة المحذوفات (${count} عنصر)`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'trashItems');
    }
  }, [uid, trashItems, recordAuditLog, activeSettings, operatorLabel]);

  const autoFixSelfAuditFindings = useCallback(
    async (findings: SelfAuditFinding[]): Promise<number> => {
      if (!uid || findings.length === 0) return 0;
      const fixable = findings.filter(
        (f) =>
          f.autoFixable &&
          (f.category === 'duplicates'
            ? (Array.isArray(f.duplicateIds) && f.duplicateIds.length > 0) || Boolean(f.entityId)
            : Boolean(f.entityId) && typeof f.expectedValue === 'number')
      );
      if (fixable.length === 0) return 0;

      const now = serverTimestamp();
      const dupInvoiceIds = new Set<string>();
      const dupVoucherIds = new Set<string>();
      const mispostedCashboxVoucherIds = new Set<string>();
      const trashQueue: Array<Parameters<typeof saveTrashSnapshot>[0]> = [];

      for (const f of fixable) {
        if (f.category !== 'duplicates') continue;
        const ids =
          Array.isArray(f.duplicateIds) && f.duplicateIds.length > 0
            ? f.duplicateIds
            : f.entityId
            ? [f.entityId]
            : [];
        if (f.duplicateKind === 'misposted_cashbox') {
          for (const id of ids) mispostedCashboxVoucherIds.add(id);
        } else if (f.duplicateKind === 'duplicate_invoice' || f.entityType === 'invoice') {
          for (const id of ids) dupInvoiceIds.add(id);
        } else {
          for (const id of ids) dupVoucherIds.add(id);
        }
      }

      // When deleting duplicate invoices, reserve at most 1 auto-voucher per surviving keeper invoice
      // and mark redundant linked auto-vouchers for deletion as well.
      const stockDeltaByProd = new Map<string, number>();
      if (dupInvoiceIds.size > 0) {
        const survivingInvoices = invoices.filter(
          (inv) => inv && inv.status !== 'cancelled' && !dupInvoiceIds.has(inv.id)
        );
        const reservedVoucherIds = new Set<string>();
        for (const surv of survivingInvoices) {
          const byId = vouchers.find(
            (v) =>
              v.status !== 'reversed' &&
              v.sourceModule === 'invoice' &&
              String(v.sourceRef || '').trim() === surv.id
          );
          if (byId) {
            reservedVoucherIds.add(byId.id);
            continue;
          }
          const survNo = String(surv.invoiceNo || '').trim();
          if (survNo) {
            const byNo = vouchers.find(
              (v) =>
                v.status !== 'reversed' &&
                !reservedVoucherIds.has(v.id) &&
                v.sourceModule === 'invoice' &&
                String(v.sourceRef || '').trim() === survNo
            );
            if (byNo) reservedVoucherIds.add(byNo.id);
          }
        }

        for (const invId of dupInvoiceIds) {
          const inv = invoices.find((i) => i.id === invId);
          if (!inv) continue;
          trashQueue.push({
            entityType: 'invoice',
            originalId: inv.id,
            title: `فاتورة مكررة ${inv.invoiceNo} — ${inv.partyName || 'عميل'}`,
            subtitle: `الطرف: ${inv.partyName || '—'} · التاريخ: ${inv.date} (تنظيف المدقق الذاتي)`,
            amountSummary: formatMoney(inv.total, inv.currency),
            payload: inv as unknown as Record<string, unknown>,
          });

          const origSign = inv.invoiceType === 'sale' || inv.invoiceType === 'purchase_return' ? -1 : 1;
          for (const item of inv.items || []) {
            if (!item.productId) continue;
            const qty = Number(item.qty) || 0;
            if (qty === 0) continue;
            stockDeltaByProd.set(
              item.productId,
              Number(((stockDeltaByProd.get(item.productId) || 0) - origSign * qty).toFixed(4))
            );
          }

          const invNoTrim = String(inv.invoiceNo || '').trim();
          const linkedVouchers = vouchers.filter((v) => {
            if (v.status === 'reversed' || dupVoucherIds.has(v.id) || reservedVoucherIds.has(v.id)) {
              return false;
            }
            if (v.sourceModule !== 'invoice') return false;
            const ref = String(v.sourceRef || '').trim();
            return ref === inv.id || (invNoTrim && ref === invNoTrim);
          });
          const voucherToRemove =
            linkedVouchers.find((v) => String(v.sourceRef || '').trim() === inv.id) ||
            linkedVouchers[0];
          if (voucherToRemove) {
            dupVoucherIds.add(voucherToRemove.id);
          }
        }
      }

      for (const vchId of dupVoucherIds) {
        const v = vouchers.find((x) => x.id === vchId);
        if (!v) continue;
        trashQueue.push({
          entityType: 'voucher',
          originalId: v.id,
          title: `سند مكرر/يتيم ${v.voucherNo} (${v.description})`,
          subtitle: `الطرف: ${v.partyName || '—'} · التاريخ: ${v.date} (تنظيف المدقق الذاتي)`,
          amountSummary: formatMoney(v.totalAmount, v.currency),
          payload: v as unknown as Record<string, unknown>,
        });
      }

      // Queue batched Firestore mutations (keep each batch <= 350 ops)
      type StagedOp =
        | { kind: 'delete'; col: string; id: string }
        | { kind: 'update'; col: string; id: string; data: Record<string, unknown> };
      const stagedOps: StagedOp[] = [];
      let fixedCount = 0;

      for (const invId of dupInvoiceIds) {
        stagedOps.push({ kind: 'delete', col: 'invoices', id: invId });
        fixedCount += 1;
      }
      for (const vchId of dupVoucherIds) {
        stagedOps.push({ kind: 'delete', col: 'vouchers', id: vchId });
        fixedCount += 1;
      }

      const cleanedVouchersMap = new Map<string, Voucher>();
      if (mispostedCashboxVoucherIds.size > 0) {
        const activeInvByRef = new Map<string, Invoice>();
        for (const inv of invoices) {
          if (!inv || inv.status === 'cancelled' || dupInvoiceIds.has(inv.id)) continue;
          activeInvByRef.set(inv.id, inv);
          if (inv.invoiceNo) activeInvByRef.set(String(inv.invoiceNo).trim(), inv);
          if (inv.originalNo) activeInvByRef.set(String(inv.originalNo).trim(), inv);
        }
        for (const vchId of mispostedCashboxVoucherIds) {
          if (dupVoucherIds.has(vchId)) continue;
          const v = vouchers.find((x) => x.id === vchId);
          if (!v) continue;
          const linkedInv = activeInvByRef.get(String(v.sourceRef || '').trim());
          if (!linkedInv) continue;
          const isSaleSide = linkedInv.invoiceType === 'sale' || linkedInv.invoiceType === 'sale_return';
          const targetCode = isSaleSide
            ? linkedInv.paymentMethod === 'installment'
              ? '1202'
              : '1201'
            : '2101';
          const targetAcc = accounts.find((a) => a.code === targetCode);
          const targetName =
            targetAcc?.name ||
            (targetCode === '1202'
              ? 'ذمم عقود التقسيط'
              : targetCode === '1201'
              ? 'ذمم العملاء (المدينون)'
              : 'ذمم الموردين (الدائنون)');
          const nextLines = (v.lines || []).map((ln) => {
            const code = ln?.accountCode === '1102' ? '1101' : String(ln?.accountCode || '').trim();
            if (!isAnyCashboxAccountCode(code)) return ln;
            return {
              accountCode: targetCode,
              accountName: targetName,
              debit: Number(ln.debit) || 0,
              credit: Number(ln.credit) || 0,
              memo:
                linkedInv.invoiceType === 'sale_return'
                  ? `تخفيض مديونية مرتجع ${linkedInv.partyName || linkedInv.invoiceNo}`
                  : linkedInv.invoiceType === 'sale'
                  ? `رصيد آجل ${linkedInv.partyName || linkedInv.invoiceNo}`
                  : linkedInv.invoiceType === 'purchase'
                  ? `مستحق للمورد ${linkedInv.partyName || linkedInv.invoiceNo}`
                  : `مرتجع مشتريات ${linkedInv.invoiceNo}`,
            };
          });
          cleanedVouchersMap.set(v.id, { ...v, lines: nextLines });
          stagedOps.push({
            kind: 'update',
            col: 'vouchers',
            id: v.id,
            data: { lines: nextLines, updatedAt: now },
          });
          fixedCount += 1;
        }
      }

      for (const [prodId, delta] of stockDeltaByProd.entries()) {
        if (Math.abs(delta) >= 0.0001 && products.some((p) => p.id === prodId)) {
          stagedOps.push({
            kind: 'update',
            col: 'products',
            id: prodId,
            data: { stockQty: atomicIncrement(delta), updatedAt: now },
          });
        }
      }

      const deletedDuplicates =
        dupInvoiceIds.size > 0 || dupVoucherIds.size > 0 || cleanedVouchersMap.size > 0;
      if (deletedDuplicates) {
        // Recompute ALL affected account & party balances from surviving clean docs
        const survivingInvoices = invoices.filter((i) => !dupInvoiceIds.has(i.id));
        const survivingVouchers = vouchers
          .filter((v) => !dupVoucherIds.has(v.id))
          .map((v) => cleanedVouchersMap.get(v.id) || v);

        const cleanAccMap = computeAllAccountsBaseBalanceMap(
          accounts,
          survivingVouchers,
          survivingInvoices,
          activeSettings
        );
        for (const acc of accounts) {
          if (!acc || acc.isGroup) continue;
          const info = cleanAccMap.get(acc.code);
          if (!info) continue;
          const hasOpening = Boolean(acc.openingBalances && typeof acc.openingBalances === 'object');
          const isOperational = ['11', '12', '13', '21', '4', '5'].some((p) =>
            acc.code.startsWith(p)
          );
          if (!hasOpening && info.postedBaseDelta === 0 && !isOperational) continue;
          const curBal = Number((Number(acc.balance) || 0).toFixed(2));
          const needsCashOpeningInit = isAnyCashboxAccountCode(acc.code) && !hasOpening;
          if (Math.abs(info.expectedBaseBalance - curBal) >= 0.01 || needsCashOpeningInit) {
            stagedOps.push({
              kind: 'update',
              col: 'accounts',
              id: acc.id,
              data: {
                balance: info.expectedBaseBalance,
                ...(needsCashOpeningInit ? { openingBalances: { YER: 0, SAR: 0, USD: 0 } } : {}),
                updatedAt: now,
              },
            });
            fixedCount += 1;
          }
        }

        const baseCur: CurrencyCode = activeSettings.baseCurrency || 'YER';
        const rates = getEffectiveRates(activeSettings);
        const cleanPartyMap = computeAllPartiesMultiCurrencyMap(
          parties,
          survivingInvoices,
          survivingVouchers,
          activeSettings
        );
        const normAr = (s?: string) =>
          String(s || '')
            .replace(/[إأآا]/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
        const repairVchSet = new Set(
          survivingVouchers
            .filter((v) => v.status !== 'reversed' && v.sourceModule === 'repair' && v.sourceRef)
            .map((v) => String(v.sourceRef).trim())
        );

        for (const party of parties) {
          if (!party.openingBalances || typeof party.openingBalances !== 'object') continue;
          const stmt = cleanPartyMap.get(party.id);
          if (!stmt) continue;
          const ob = party.openingBalances;
          const openingBaseTotal =
            (baseCur === 'YER' ? Number(ob.YER) || 0 : convertToBase(Number(ob.YER) || 0, Number(rates.YER) || 1)) +
            (baseCur === 'SAR' ? Number(ob.SAR) || 0 : convertToBase(Number(ob.SAR) || 0, Number(rates.SAR) || 1)) +
            (baseCur === 'USD' ? Number(ob.USD) || 0 : convertToBase(Number(ob.USD) || 0, Number(rates.USD) || 1));
          const normName = normAr(party.name);
          let unvoucheredRepairCreditBase = 0;
          for (const rep of repairs) {
            if (rep.status !== 'delivered') continue;
            const rem = Number(rep.remainingAmount) || 0;
            if (rem <= 0) continue;
            const matches =
              (rep.customerId && rep.customerId === party.id) ||
              (!rep.customerId && normName && normAr(rep.customerName) === normName);
            if (!matches || repairVchSet.has(String(rep.ticketNo || '').trim())) continue;
            const repCur: CurrencyCode = rep.currency || baseCur;
            const repFx =
              repCur === baseCur
                ? 1
                : Number(rep.exchangeRate) > 0
                ? Number(rep.exchangeRate)
                : Number(rates[repCur]) || 1;
            unvoucheredRepairCreditBase += repCur === baseCur ? rem : convertToBase(rem, repFx);
          }
          const expectedBal = Number(
            (openingBaseTotal + Number(stmt.historicalBaseNetEffect ?? 0) + unvoucheredRepairCreditBase).toFixed(2)
          );
          const curBal = Number((Number(party.balance) || 0).toFixed(2));
          if (Math.abs(expectedBal - curBal) >= 0.01) {
            stagedOps.push({
              kind: 'update',
              col: 'parties',
              id: party.id,
              data: { balance: expectedBal, updatedAt: now },
            });
            fixedCount += 1;
          }
        }
      }

      // Apply non-duplicate findings directly (skip pre-delete party/account findings if duplicates were just deleted)
      for (const f of fixable) {
        if (f.category === 'duplicates') continue;
        if (deletedDuplicates && (f.category === 'party_balance' || f.category === 'cashbox_balance')) {
          continue;
        }
        const entityId = f.entityId!;
        const expectedValue = Number(f.expectedValue) || 0;
        if (f.category === 'party_balance' || f.entityType === 'party') {
          stagedOps.push({
            kind: 'update',
            col: 'parties',
            id: entityId,
            data: { balance: Number(expectedValue.toFixed(2)), updatedAt: now },
          });
          fixedCount += 1;
        } else if (f.category === 'cashbox_balance' || f.entityType === 'account') {
          const targetAcc = accounts.find((a) => a.id === entityId);
          const needsCashOpeningInit =
            targetAcc &&
            isAnyCashboxAccountCode(targetAcc.code) &&
            !(targetAcc.openingBalances && typeof targetAcc.openingBalances === 'object');
          stagedOps.push({
            kind: 'update',
            col: 'accounts',
            id: entityId,
            data: {
              balance: Number(expectedValue.toFixed(2)),
              ...(needsCashOpeningInit ? { openingBalances: { YER: 0, SAR: 0, USD: 0 } } : {}),
              updatedAt: now,
            },
          });
          fixedCount += 1;
        } else if (f.category === 'invoice_math' || f.entityType === 'invoice') {
          const targetInv = invoices.find((i) => i.id === entityId);
          const isCreditRetFix = Boolean(targetInv && isCreditReturnInvoice(targetInv));
          stagedOps.push({
            kind: 'update',
            col: 'invoices',
            id: entityId,
            data: {
              ...(isCreditRetFix ? { paidAmount: 0 } : {}),
              remainingAmount: Math.max(0, Number(expectedValue.toFixed(2))),
              updatedAt: now,
            },
          });
          fixedCount += 1;
        } else if (f.category === 'repair_math' || f.entityType === 'repair') {
          stagedOps.push({
            kind: 'update',
            col: 'repairs',
            id: entityId,
            data: { remainingAmount: Math.max(0, Number(expectedValue.toFixed(2))), updatedAt: now },
          });
          fixedCount += 1;
        }
      }

      if (stagedOps.length > 0) {
        try {
          for (let i = 0; i < stagedOps.length; i += 350) {
            const chunk = stagedOps.slice(i, i + 350);
            const batch = writeBatch(db);
            for (const op of chunk) {
              if (op.kind === 'delete') {
                batch.delete(doc(db, op.col, op.id));
              } else {
                batch.update(doc(db, op.col, op.id), op.data);
              }
            }
            await batch.commit();
          }

          await Promise.all(trashQueue.map((tItem) => saveTrashSnapshot(tItem)));
          if (deletedDuplicates) {
            markPendingDeleteStamp(uid);
            relayCollectionSeedSigRef.current.clear();
            if (canPushDirectToCloud()) {
              pushCloudSyncStampNow(uid, true);
            }
          }

          recordAuditLog(
            'update',
            'مدقق المطابقة الذاتي',
            deletedDuplicates
              ? `تنظيف ${dupInvoiceIds.size + dupVoucherIds.size + cleanedVouchersMap.size} حركة مكررة/خاطئة وأرشفتها في سلة المهملات مع إعادة احتساب وتصحيح ${fixedCount} سجل وأرصدة`
              : `تصحيح آلي لعدد ${fixedCount} فرق في الأرصدة والمخزون والتكلفة`
          );
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, 'self_audit_autofix');
        }
      }
      return fixedCount;
    },
    [
      uid,
      accounts,
      parties,
      products,
      invoices,
      vouchers,
      repairs,
      activeSettings,
      recordAuditLog,
      saveTrashSnapshot,
    ]
  );

  const resolveEditConflict = useCallback(
    async (choice: 'overwrite' | 'discard_and_refresh'): Promise<void> => {
      if (!pendingEditConflict) return;
      setResolvingEditConflict(true);
      try {
        if (choice === 'overwrite' && pendingConflictContinuationRef.current) {
          forceIgnoreConflictIdRef.current = pendingEditConflict.docId;
          await pendingConflictContinuationRef.current();
        }
      } finally {
        pendingConflictContinuationRef.current = null;
        forceIgnoreConflictIdRef.current = null;
        setPendingEditConflict(null);
        setResolvingEditConflict(false);
      }
    },
    [pendingEditConflict]
  );

  // ---------------------------------------------------------------------------
  // Workspace Settings & Customizable Invoice Template
  // ---------------------------------------------------------------------------
  const saveSettings = useCallback(
    async (patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>) => {
      if (!uid) return;
      const patchEntries = Object.entries(patch).filter(([, v]) => v !== undefined);
      if (patchEntries.length === 0) return;
      const hasEffectiveChange = patchEntries.some(([k, v]) => {
        const cur = (activeSettings as unknown as Record<string, unknown>)[k];
        if (cur === v) return false;
        if (typeof cur === 'object' || typeof v === 'object') {
          try {
            return JSON.stringify(cur) !== JSON.stringify(v);
          } catch {
            return true;
          }
        }
        return true;
      });
      if (!hasEffectiveChange) return;

      // Strict view & review mode on phone: never modify or upload settings from mobile.
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        return;
      }

      const merged: WorkspaceSettings = {
        ...activeSettings,
        ...patch,
        ownerId: uid,
      };
      const normalizedRates = getEffectiveRates(merged);
      const cleanRates: Record<CurrencyCode, number> = {
        YER: merged.baseCurrency === 'YER' ? 1 : Number(normalizedRates.YER) || 1,
        SAR: merged.baseCurrency === 'SAR' ? 1 : Number(normalizedRates.SAR) || 1,
        USD: merged.baseCurrency === 'USD' ? 1 : Number(normalizedRates.USD) || 1,
      };

      const prevRates = getEffectiveRates(activeSettings);
      const ratesChanged =
        patch.exchangeRates !== undefined ||
        patch.baseCurrency !== undefined ||
        ALL_CURRENCIES.some((c) => Number(prevRates[c]) !== Number(cleanRates[c]));

      const effectiveToday = todayISO();
      let nextHistory = Array.isArray(merged.exchangeRateHistory)
        ? merged.exchangeRateHistory.slice(0, 60)
        : [];
      let nextUpdatedAt = merged.exchangeRatesUpdatedAt || '';

      if (ratesChanged || nextHistory.length === 0) {
        const entry = {
          date: effectiveToday,
          baseCurrency: merged.baseCurrency,
          rates: cleanRates,
          updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
        };
        const filtered = nextHistory.filter(
          (h) => !(h.date === effectiveToday && h.baseCurrency === merged.baseCurrency)
        );
        nextHistory = [entry, ...filtered]
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
          .slice(0, 60);
        nextUpdatedAt = effectiveToday;
      }

      const sanitizedHistory = nextHistory.slice(0, 60).map((h) => {
        const entryBase = ALL_CURRENCIES.includes(h.baseCurrency)
          ? h.baseCurrency
          : merged.baseCurrency;
        const normalizedEntryRates = getEffectiveRates({
          baseCurrency: entryBase,
          exchangeRates: h.rates,
        });
        return {
          date: clampStr(h.date || effectiveToday, 32),
          baseCurrency: entryBase,
          rates: {
            YER: Number(normalizedEntryRates.YER) > 0 ? Number(normalizedEntryRates.YER) : cleanRates.YER,
            SAR: Number(normalizedEntryRates.SAR) > 0 ? Number(normalizedEntryRates.SAR) : cleanRates.SAR,
            USD: Number(normalizedEntryRates.USD) > 0 ? Number(normalizedEntryRates.USD) : cleanRates.USD,
          },
          updatedAt: clampStr(h.updatedAt || '', 40),
        };
      });

      setSettings(normalizeWorkspaceSettings(merged, uid));

      try {
        await setDoc(doc(db, 'settings', uid), {
          ownerId: uid,
          companyName: clampStr(merged.companyName || 'AMH للمحاسبة', 120),
          companyLogo: clampStr(merged.companyLogo, 150000),
          companyPhone: clampStr(merged.companyPhone, 40),
          companyEmail: clampStr(merged.companyEmail, 120),
          companyAddress: clampStr(merged.companyAddress, 200),
          taxNumber: clampStr(merged.taxNumber, 60),
          baseCurrency: merged.baseCurrency,
          exchangeRates: cleanRates,
          exchangeRatesUpdatedAt: clampStr(nextUpdatedAt, 32),
          exchangeRateHistory: sanitizedHistory,
          taxRate: Math.min(50, Math.max(0, Number(merged.taxRate) || 0)),
          warrantyTerms: clampStr(merged.warrantyTerms, 600),
          invoiceTemplate: merged.invoiceTemplate,
          invoiceHeaderNote: clampStr(merged.invoiceHeaderNote, 300),
          invoiceFooterNote: clampStr(merged.invoiceFooterNote, 300),
          invoiceAccentColor: clampStr(merged.invoiceAccentColor || '#0369A1', 20),
          showTaxOnInvoice: merged.showTaxOnInvoice ?? true,
          showImeiOnInvoice: merged.showImeiOnInvoice ?? true,
          technicians: (merged.technicians || []).slice(0, 20).map((t) => clampStr(t, 80)).filter(Boolean),
          separateMaintenanceCashbox: Boolean(merged.separateMaintenanceCashbox),
          whatsappAutoSendInvoices: merged.whatsappAutoSendInvoices ?? true,
          whatsappAutoSendVouchers: merged.whatsappAutoSendVouchers ?? true,
          whatsappAutoSendRepairReady: merged.whatsappAutoSendRepairReady ?? true,
          whatsappCountryCode: clampStr((merged.whatsappCountryCode || '967').replace(/\D/g, ''), 10) || '967',
          whatsappFallbackPhone: clampStr(merged.whatsappFallbackPhone, 40),
          whatsappInvoiceTemplate: clampStr(merged.whatsappInvoiceTemplate, 1500),
          whatsappVoucherTemplate: clampStr(merged.whatsappVoucherTemplate, 1500),
          whatsappDebtReminderTemplate: clampStr(merged.whatsappDebtReminderTemplate, 1500),
          managerReminderPhone: clampStr(
            merged.managerReminderPhone || DEFAULT_SETTINGS.managerReminderPhone,
            40
          ),
          staffReminderPhones: (merged.staffReminderPhones || [])
            .slice(0, 10)
            .map((p) => clampStr(p, 40))
            .filter(Boolean),
          apkDownloadUrl: clampStr(merged.apkDownloadUrl, 500),
          exeDownloadUrl: clampStr(merged.exeDownloadUrl, 500),
          appVersion: clampStr(resolveLatestAppVersion(merged.appVersion), 32),
          appUpdates: (merged.appUpdates || []).slice(0, 30).map((u) => ({
            id: clampStr(u.id || makeId('upd'), 40),
            version: clampStr(u.version || LATEST_APP_VERSION, 24),
            date: clampStr(u.date || todayISO(), 32),
            title: clampStr(u.title, 160),
            details: clampStr(u.details, 600),
            target: u.target || 'all',
          })),
          autoSyncEnabled: merged.autoSyncEnabled ?? true,
          autoSyncApk: merged.autoSyncApk ?? true,
          autoSyncExe: merged.autoSyncExe ?? true,
          autoSyncOfflineCache: merged.autoSyncOfflineCache ?? true,
          autoSyncIntervalSec: Math.min(3600, Math.max(0, Number(merged.autoSyncIntervalSec) || 0)),
          lastCloudSyncAt: clampStr(merged.lastCloudSyncAt || formatSyncTimestamp(new Date()), 40),
          syncedDevices: (merged.syncedDevices || []).slice(0, 15).map((d) => ({
            deviceId: clampStr(d.deviceId, 64),
            platform: d.platform === 'apk' || d.platform === 'exe' ? d.platform : 'web',
            deviceName: clampStr(d.deviceName, 80),
            appVersion: clampStr(d.appVersion || resolveLatestAppVersion(merged.appVersion), 24),
            lastSyncedAt: clampStr(d.lastSyncedAt || formatSyncTimestamp(new Date()), 40),
            autoSyncEnabled: d.autoSyncEnabled ?? true,
          })),
          customerCategories: Array.from(
            new Set(
              (merged.customerCategories || DEFAULT_SETTINGS.customerCategories || ['عام'])
                .map((c) => clampStr(c, 80))
                .filter(Boolean)
            )
          ).slice(0, 30),
          supplierCategories: Array.from(
            new Set(
              (merged.supplierCategories || DEFAULT_SETTINGS.supplierCategories || ['عام'])
                .map((c) => clampStr(c, 80))
                .filter(Boolean)
            )
          ).slice(0, 30),
          autoDailyBackupEnabled: merged.autoDailyBackupEnabled ?? true,
          autoDailyBackupRetentionDays: Math.min(
            90,
            Math.max(7, Math.round(Number(merged.autoDailyBackupRetentionDays) || 30))
          ),
          lastDailyBackupDate: clampStr(merged.lastDailyBackupDate, 32),
          lastDailyBackupAt: clampStr(merged.lastDailyBackupAt, 40),
          autoBackupToWhatsAppGroup: merged.autoBackupToWhatsAppGroup ?? true,
          lastWhatsAppGroupBackupDate: clampStr(merged.lastWhatsAppGroupBackupDate, 32),
          supervisorAlertsEnabled: merged.supervisorAlertsEnabled ?? true,
          supervisorAlertMaxDiscountPct: Math.min(
            100,
            Math.max(
              0,
              Number.isFinite(Number(merged.supervisorAlertMaxDiscountPct))
                ? Number(merged.supervisorAlertMaxDiscountPct)
                : 5
            )
          ),
          supervisorAlertOnDelete: merged.supervisorAlertOnDelete ?? true,
          supervisorAlertOnBelowCost: merged.supervisorAlertOnBelowCost ?? true,
          supervisorAlertOnOpeningBalance: merged.supervisorAlertOnOpeningBalance ?? true,
          supervisorAlertToGroup: merged.supervisorAlertToGroup ?? false,
          autoMirrorOperationsToGroup: merged.autoMirrorOperationsToGroup ?? false,
          lastSelfAuditDate: clampStr(merged.lastSelfAuditDate, 32),
          lastBackupRestoreAt: clampStr(merged.lastBackupRestoreAt, 40),
          lastBackupRestoreBy: clampStr(merged.lastBackupRestoreBy, 80),
          staffLoginEnabled: Boolean(merged.staffLoginEnabled),
          staffAccounts: normalizeStaffAccounts(merged.staffAccounts).slice(0, 30),
          pinnedDateEnabled: Boolean(merged.pinnedDateEnabled),
          pinnedDate: clampStr(merged.pinnedDate, 32),
          dailyAutoExpenses: normalizeDailyAutoExpenses(
            merged.dailyAutoExpenses,
            merged.dailyAutoExpenses === undefined
          ),
          ...(Array.isArray(merged.shareholders)
            ? { shareholders: merged.shareholders.slice(0, 60) }
            : {}),
          ...(merged.whatsappGroupBot && typeof merged.whatsappGroupBot === 'object'
            ? { whatsappGroupBot: merged.whatsappGroupBot }
            : {}),
          autoSchedule: (() => {
            const norm = normalizeAutoScheduleSettings(merged.autoSchedule);
            if (patch.autoSchedule !== undefined) {
              norm.updatedAtMs = Date.now();
            }
            return norm;
          })(),
          updatedAt: serverTimestamp(),
        });
        savePinnedTransactionDateState({
          enabled: Boolean(merged.pinnedDateEnabled),
          date:
            typeof merged.pinnedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(merged.pinnedDate)
              ? merged.pinnedDate
              : realTodayISO(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `settings/${uid}`);
      }
    },
    [uid, activeSettings, normalizeWorkspaceSettings]
  );

  // Automatic Cross-Platform Sync Engine (Web + Android APK + Windows EXE)
  const effectivePlatformAutoSync = isPlatformAutoSyncActive(currentDevice.platform, {
    autoSyncEnabled: activeSettings.autoSyncEnabled,
    autoSyncApk: activeSettings.autoSyncApk,
    autoSyncExe: activeSettings.autoSyncExe,
  });

  const recalculateAllProductsWeightedAverageCost = useCallback(async (): Promise<{
    updatedCount: number;
    totalChecked: number;
    changes: { productId: string; productName: string; oldCost: number; newCost: number }[];
  }> => {
    if (!uid || products.length === 0) {
      return { updatedCount: 0, totalChecked: products.length, changes: [] };
    }
    const updates = computeAllProductsWeightedAverageUpdates(products, invoices, activeSettings);
    if (updates.length === 0) {
      return { updatedCount: 0, totalChecked: products.length, changes: [] };
    }

    const CHUNK_SIZE = 350;
    const now = serverTimestamp();
    for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
      const chunk = updates.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const u of chunk) {
        batch.update(doc(db, 'products', u.productId), {
          costPrice: u.newCost,
          updatedAt: now,
        });
      }
      await commitOfflineSafe(batch.commit());
    }

    recordAuditLog(
      'inventory_wac_recalculate',
      'inventory',
      `تم احتساب وتطبيق متوسط التكلفة المرجح على ${updates.length} صنف من أصل ${products.length}`
    );

    return {
      updatedCount: updates.length,
      totalChecked: products.length,
      changes: updates.map((u) => ({
        productId: u.productId,
        productName: u.productName,
        oldCost: u.oldCost,
        newCost: u.newCost,
      })),
    };
  }, [uid, products, invoices, activeSettings, writeBatch, recordAuditLog]);

  // Weighted Average Cost is computed automatically on every purchase invoice and available manually in InventoryView.

  const triggerManualSyncNow = useCallback(async () => {
    if (!uid) return;
    if (deltaSyncRunningRef.current) {
      const stuckMs = syncStartedAt ? Date.now() - syncStartedAt : 0;
      if (stuckMs < 15_000) return;
      // Auto-release stale sync lock when user taps Sync again after 15+ seconds
      deltaSyncRunningRef.current = false;
      manualSyncInFlight = false;
      setSyncingNow(false);
      setSyncStartedAt(null);
    }
    pendingRetryAttemptRef.current = 0;
    // Fast auth gate: fail instantaneously with a clear message instead of hanging on Relay
    if (!isCloudAuthenticated || !auth.currentUser || auth.currentUser.uid !== uid) {
      emitComputerSyncOutcome({
        ok: false,
        errorReason:
          'الحساب يعمل بالوضع المحلي — اضغط «ربط السحابة» بحساب Google أولاً لتفعيل المزامنة.',
        pushedCount: 0,
        pulledCount: 0,
        notifyToast: true,
      });
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      emitComputerSyncOutcome({
        ok: false,
        errorReason:
          'الجهاز غير متصل بالإنترنت حالياً — بياناتك محفوظة محلياً وستُزامن فور عودة الاتصال.',
        pushedCount: 0,
        pulledCount: 0,
        notifyToast: true,
      });
      return;
    }
    // Immediate visual feedback before any async await, single clean fast-delta cycle (no triple repeat!)
    setSyncingNow(true);
    setSyncStartedAt(Date.now());
    setSyncError(null);
    await runDeltaSync({ force: true, fastDelta: true, allowQuotaRetry: true });
  }, [uid, syncStartedAt, isCloudAuthenticated, emitComputerSyncOutcome, runDeltaSync]);

  const triggerFullReconcileNow = useCallback(async () => {
    if (!uid) return;
    if (deltaSyncRunningRef.current) return;
    pendingRetryAttemptRef.current = 0;
    if (!isCloudAuthenticated || !auth.currentUser || auth.currentUser.uid !== uid) {
      emitComputerSyncOutcome({
        ok: false,
        errorReason:
          'الحساب يعمل بالوضع المحلي — اضغط «ربط السحابة» بحساب Google أولاً لإجراء التطابق الكامل.',
        pushedCount: 0,
        pulledCount: 0,
        notifyToast: true,
      });
      return;
    }
    setSyncingNow(true);
    setSyncStartedAt(Date.now());
    setSyncError(null);
    await runDeltaSync({ force: true, fastDelta: false, allowQuotaRetry: true });
  }, [uid, isCloudAuthenticated, emitComputerSyncOutcome, runDeltaSync]);

  const clearStuckPendingQueue = useCallback(() => {
    if (!uid) return 0;
    const ops = getPendingCloudOps(uid);
    if (ops.length === 0) return 0;
    clearPendingCloudOps(
      uid,
      ops.map((o) => o.path)
    );
    lastPendingFailureRef.current = { count: 0, reason: '' };
    setPendingFailures([]);
    setPendingSyncCount(0);
    setHasPendingWrites(false);
    setSyncError(null);
    setLastSyncSummary(`تم تفريغ ${ops.length} عنصر من طابور الرفع (البيانات المحلية محفوظة كما هي)`);
    return ops.length;
  }, [uid]);

  // Explicit 1-click upload from Phone / local browser storage to Cloud Firestore:
  // Scans ALL local records (even any missed by pendingSyncQueue), uploads missing/newer docs cleanly,
  // bumps the cloud push stamp so Computer wakes up instantaneously, then reconciles both ways.
  const pushLocalDataToCloudNow = useCallback(async (): Promise<PushLocalToCloudResult> => {
    if (isPhoneReadOnlyMode()) {
      return {
        pushedCount: 0,
        newlyQueuedCount: 0,
        alreadySyncedCount: 0,
        remainingPendingCount: 0,
        otherOwnerCount: 0,
        error: 'الهاتف في وضع العرض فقط — استخدم زر «جلب وتحديث البيانات من الكمبيوتر الآن» لعرض أحدث البيانات.',
      };
    }
    if (!uid) {
      return {
        pushedCount: 0,
        newlyQueuedCount: 0,
        alreadySyncedCount: 0,
        remainingPendingCount: 0,
        otherOwnerCount: 0,
        error: 'لم يتم فتح مساحة العمل بعد.',
      };
    }
    if (!isCloudAuthenticated || !auth.currentUser || auth.currentUser.uid !== uid) {
      const msg =
        'الهاتف يعمل حالياً بالوضع المحلي — اضغط «ربط السحابة» بحساب Google أولاً لرفع بياناتك إلى الكمبيوتر.';
      recordSyncFailure(msg);
      return {
        pushedCount: 0,
        newlyQueuedCount: 0,
        alreadySyncedCount: 0,
        remainingPendingCount: getPendingCloudOpsCount(uid),
        otherOwnerCount: 0,
        error: msg,
      };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const msg = 'الجهاز غير متصل بالإنترنت حالياً — اتصل بالشبكة ثم أعد المحاولة.';
      recordSyncFailure(msg);
      return {
        pushedCount: 0,
        newlyQueuedCount: 0,
        alreadySyncedCount: 0,
        remainingPendingCount: getPendingCloudOpsCount(uid),
        otherOwnerCount: 0,
        error: msg,
      };
    }

    pendingRetryAttemptRef.current = 0;
    setSyncingNow(true);
    setSyncStartedAt(Date.now());
    setSyncError(null);

    try {
      await clearFirestoreQuotaPaused();
      await hydrateEmbeddedDesktopDb();
      await recoverFromFirestoreLocalCache(uid, {
        mergeMissingDocs: true,
        enqueueMissing: true,
      });

      const localSnap = readEmbeddedWorkspaceData(uid);
      const otherLocal = await scanOtherOwnerRecordsInLocalDb(uid);
      const toEnqueue: Array<{ path: string; type: 'upsert' }> = [];
      let totalLocalVerified = 0;

      const extractMs = (rawTs: unknown): number => {
        if (!rawTs) return 0;
        if (typeof rawTs === 'number' && Number.isFinite(rawTs)) return rawTs;
        if (typeof rawTs === 'string') {
          const t = Date.parse(rawTs);
          return Number.isFinite(t) ? t : 0;
        }
        if (typeof rawTs === 'object') {
          const obj = rawTs as { toMillis?: () => number; seconds?: number };
          if (typeof obj.toMillis === 'function') {
            try {
              return obj.toMillis();
            } catch {
              return 0;
            }
          }
          if (typeof obj.seconds === 'number') return obj.seconds * 1000;
        }
        return 0;
      };

      let hitQuotaDuringScan = isFirestoreQuotaPaused();
      for (const colName of DELTA_SYNC_COLLECTIONS) {
        if (isFirestoreQuotaPaused()) {
          hitQuotaDuringScan = true;
          break;
        }
        const localList = ((localSnap as unknown as Record<string, Array<Record<string, unknown>>>)[
          colName
        ] || []) as Array<Record<string, unknown>>;
        if (localList.length === 0) continue;

        let serverMap = new Map<string, Record<string, unknown>>();
        try {
          const srvSnap = await readWithTimeout(
            getDocsFromServer(
              query(collection(db, colName), where('ownerId', '==', uid))
            ),
            15_000,
            `push-scan:${colName}`
          );
          serverMap = new Map(
            srvSnap.docs.map((d) => [d.id, (d.data() || {}) as Record<string, unknown>])
          );
        } catch (err) {
          if (isQuotaExceededError(err)) {
            markFirestoreQuotaPaused();
            hitQuotaDuringScan = true;
            break;
          }
          // Skip this collection if server read timed out instead of hanging the entire upload loop
          continue;
        }

        for (const item of localList) {
          const id = String(item?.id || '').trim();
          if (!id) continue;
          totalLocalVerified += 1;
          const srvDoc = serverMap.get(id);
          if (!srvDoc) {
            toEnqueue.push({ path: `${colName}/${id}`, type: 'upsert' });
          } else {
            const localMs = extractMs(item.updatedAt);
            const serverMs = extractMs(srvDoc.updatedAt);
            if (localMs > 0 && serverMs > 0 && localMs > serverMs + 2000) {
              toEnqueue.push({ path: `${colName}/${id}`, type: 'upsert' });
            }
          }
        }
      }

      if (toEnqueue.length > 0) {
        enqueuePendingCloudOps(uid, toEnqueue);
      }

      const firestorePushed = await flushPendingLocalQueueToCloud(uid, Date.now() + 45_000);
      let relayPushed = lastRelayFlushCountRef.current || 0;

      // On PC primary, ALWAYS atomically replace Relay with the full local snapshot (including edits,
      // delete tombstones, settings & autotext) so Relay & Phone mirror the PC EXE 100% verbatim!
      if (deviceRole === 'pc_primary' || hitQuotaDuringScan || isFirestoreQuotaPaused()) {
        if (deviceRole === 'pc_primary') {
          const preSnap = readEmbeddedWorkspaceData(uid);
          const preChk = computeBalanceChecksum(
            preSnap.accounts,
            preSnap.parties,
            preSnap.invoices,
            preSnap.vouchers,
            preSnap.settings || activeSettings
          );
          setActiveBalanceChecksum(preChk);
          setLocalBalanceChecksum(preChk);
        }
        const seedRes = await seedRelayWithLocalSnapshotIfEmpty(uid, {
          forceAll: true,
          bypassSeedMarker: true,
          authoritativeReplace: deviceRole === 'pc_primary',
        });
        if (seedRes.peerSummary) {
          updatePeerSummary(seedRes.peerSummary);
        }
        relayPushed = Math.max(relayPushed, seedRes.pushedCount || 0);
        if (hitQuotaDuringScan && totalLocalVerified === 0) {
          totalLocalVerified = relayPushed;
        }
      }

      const pushedCount = Math.max(firestorePushed, relayPushed);
      const remainingPendingCount = getPendingCloudOpsCount(uid);
      setPendingSyncCount(remainingPendingCount);
      setHasPendingWrites(remainingPendingCount > 0);

      if (firestorePushed > 0) {
        const pushedStamp = makePreciseCloudStamp(false, uid);
        lastSelfCloudStampByUid.set(uid, pushedStamp);
        await writeSettingsCloudStampSafe(uid, pushedStamp);
      }

      await runDeltaSync({ force: true, allowQuotaRetry: false });

      if (pushedCount > 0) {
        recordSyncSuccess(0, { notify: true, pushedCount });
      }

      return {
        pushedCount,
        newlyQueuedCount: toEnqueue.length,
        alreadySyncedCount: Math.max(0, totalLocalVerified - toEnqueue.length),
        remainingPendingCount,
        otherOwnerCount: otherLocal.total,
      };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaPaused();
      }
      const msg = err instanceof Error ? err.message : 'تعذر رفع البيانات المحلية إلى السحابة.';
      recordSyncFailure(msg);
      return {
        pushedCount: 0,
        newlyQueuedCount: 0,
        alreadySyncedCount: 0,
        remainingPendingCount: getPendingCloudOpsCount(uid),
        otherOwnerCount: 0,
        error: msg,
      };
    } finally {
      setSyncingNow(false);
      setSyncStartedAt(null);
    }
  }, [
    uid,
    isCloudAuthenticated,
    deviceRole,
    seedRelayWithLocalSnapshotIfEmpty,
    updatePeerSummary,
    recoverFromFirestoreLocalCache,
    flushPendingLocalQueueToCloud,
    runDeltaSync,
    recordSyncFailure,
    recordSyncSuccess,
  ]);

  // One-click Deep Cloud Recovery: clears stale watermarks & stamps, pushes pending local edits,
  // re-pulls ALL collections authoritatively from Firestore server, scans local DB for other-account docs,
  // and inspects Google Cloud Backups so the user immediately sees every recoverable invoice & voucher.
  const forceFullCloudRecovery = useCallback(async (): Promise<CloudRecoveryReport> => {
    const email = auth.currentUser?.email || '';
    const ranAt = formatSyncTimestamp(new Date());
    const emptyReport: CloudRecoveryReport = {
      ranAt,
      email,
      uid: uid || '',
      recoveredFromCacheCount: 0,
      pushedPendingCount: 0,
      remainingPendingCount: uid ? getPendingCloudOpsCount(uid) : 0,
      cloudInvoicesCount: 0,
      cloudVouchersCount: 0,
      cloudPartiesCount: 0,
      cloudProductsCount: 0,
      latestInvoiceDate: '',
      latestInvoiceNo: '',
      latestVoucherDate: '',
      latestVoucherNo: '',
      otherLocalOwnerDocsCount: 0,
      otherLocalOwnerInvoices: 0,
      otherLocalOwnerVouchers: 0,
      bestCloudBackup: null,
      bestLocalBackup: null,
    };

    if (!uid || !isCloudAuthenticated || !auth.currentUser || auth.currentUser.uid !== uid) {
      return {
        ...emptyReport,
        error: 'يرجى تسجيل الدخول بحساب Google المرتبط ببياناتك أولاً.',
      };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ...emptyReport,
        error: 'الجهاز غير متصل بالإنترنت — اتصل بالشبكة ثم أعد المحاولة.',
      };
    }

    try {
      await clearFirestoreQuotaPaused();
      await hydrateEmbeddedDesktopDb();
      resetDeltaWatermarks(uid);
      sessionInitialReconcileDoneRef.current = null;
      lastRemoteSettingsStampRef.current = '';
      lastRemoteDeleteStampRef.current = '';
      try {
        window.localStorage.removeItem(`amh_last_remote_sync_stamp_${uid}`);
        window.localStorage.removeItem(`amh_last_remote_delete_stamp_${uid}`);
      } catch {
        // ignore
      }

      // 1. Rescue any missing invoices/vouchers sitting inside Firestore's persistent browser cache & enqueue them for upload
      const recoveredFromCacheCount = await recoverFromFirestoreLocalCache(uid, {
        mergeMissingDocs: true,
        enqueueMissing: true,
      });

      // 2. Push all pending local docs safely to Firestore, then pull ALL collections authoritatively from server
      const pushedPendingCount = await flushPendingLocalQueueToCloud(uid);
      await runDeltaSync({ force: true, allowQuotaRetry: true });

      const extractNum = (code?: string) => {
        const m = String(code || '').match(/(\d+)(?!.*\d)/);
        return m ? parseInt(m[1], 10) : 0;
      };

      // 3. Inspect authoritative state after server pull
      const afterSnap = readEmbeddedWorkspaceData(uid);
      const sortedInv = [...afterSnap.invoices].sort((a, b) => {
        const numDiff = extractNum(b.invoiceNo) - extractNum(a.invoiceNo);
        if (numDiff !== 0) return numDiff;
        return `${b.date || ''} ${b.invoiceNo || ''}`.localeCompare(
          `${a.date || ''} ${a.invoiceNo || ''}`
        );
      });
      const sortedVch = [...afterSnap.vouchers].sort((a, b) => {
        const numDiff = extractNum(b.voucherNo) - extractNum(a.voucherNo);
        if (numDiff !== 0) return numDiff;
        return `${b.date || ''} ${b.voucherNo || ''}`.localeCompare(
          `${a.date || ''} ${a.voucherNo || ''}`
        );
      });

      // 4. Scan local IndexedDB for records stored under a different Google account UID in this same browser
      const otherLocal = await scanOtherOwnerRecordsInLocalDb(uid);

      // 5. Inspect Firestore Cloud Backups (/backups) to see if a cloud backup holds more invoices/vouchers
      let bestCloudBackup: CloudRecoveryReport['bestCloudBackup'] = null;
      try {
        const bkpSnap = await getDocsFromServer(
          query(collection(db, 'backups'), where('ownerId', '==', uid))
        );
        let bestScore = -1;
        for (const d of bkpSnap.docs) {
          const bData = d.data() as Record<string, unknown>;
          const counts = (bData.counts || {}) as Record<string, unknown>;
          const invC = Number(counts.invoices) || 0;
          const vchC = Number(counts.vouchers) || 0;
          const score = invC + vchC;
          if (score > bestScore) {
            bestScore = score;
            bestCloudBackup = {
              id: d.id,
              backupDate: String(bData.backupDate || ''),
              backupTime: String(bData.backupTime || ''),
              invoicesCount: invC,
              vouchersCount: vchC,
              hasMoreThanLive:
                invC > afterSnap.invoices.length || vchC > afterSnap.vouchers.length,
            };
          }
        }
      } catch {
        // Non-blocking if backups query fails
      }

      // 6. Inspect Local Browser Daily Backup Vault (AMH_Daily_Backup_Vault_v1)
      let bestLocalBackup: CloudRecoveryReport['bestLocalBackup'] = null;
      try {
        const localSnaps = await listLocalBackupSnapshots(uid);
        let bestLocalScore = -1;
        for (const snap of localSnaps) {
          const invC = Number(snap.counts?.invoices) || 0;
          const vchC = Number(snap.counts?.vouchers) || 0;
          const score = invC + vchC;
          if (score > bestLocalScore) {
            bestLocalScore = score;
            bestLocalBackup = {
              id: snap.id,
              backupDate: snap.backupDate || '',
              backupTime: snap.backupTime || '',
              invoicesCount: invC,
              vouchersCount: vchC,
              hasMoreThanLive:
                invC > afterSnap.invoices.length || vchC > afterSnap.vouchers.length,
            };
          }
        }
      } catch {
        // Non-blocking
      }

      return {
        ranAt: formatSyncTimestamp(new Date()),
        email: auth.currentUser?.email || email,
        uid,
        recoveredFromCacheCount,
        pushedPendingCount,
        remainingPendingCount: getPendingCloudOpsCount(uid),
        cloudInvoicesCount: afterSnap.invoices.length,
        cloudVouchersCount: afterSnap.vouchers.length,
        cloudPartiesCount: afterSnap.parties.length,
        cloudProductsCount: afterSnap.products.length,
        latestInvoiceDate: sortedInv[0]?.date || '',
        latestInvoiceNo: sortedInv[0]?.invoiceNo || '',
        latestVoucherDate: sortedVch[0]?.date || '',
        latestVoucherNo: sortedVch[0]?.voucherNo || '',
        otherLocalOwnerDocsCount: otherLocal.total,
        otherLocalOwnerInvoices: otherLocal.invoices,
        otherLocalOwnerVouchers: otherLocal.vouchers,
        bestCloudBackup,
        bestLocalBackup,
      };
    } catch (err) {
      return {
        ...emptyReport,
        remainingPendingCount: getPendingCloudOpsCount(uid),
        error: err instanceof Error ? err.message : 'تعذر إتمام الفحص السحابي الشامل.',
      };
    }
  }, [uid, isCloudAuthenticated, recoverFromFirestoreLocalCache, flushPendingLocalQueueToCloud, runDeltaSync]);

  const adoptOtherLocalOwnerData = useCallback(async (): Promise<{
    adoptedCount: number;
    invoices: number;
    vouchers: number;
  }> => {
    if (!uid) return { adoptedCount: 0, invoices: 0, vouchers: 0 };
    const result = await adoptOtherOwnerRecordsIntoCurrentUid(uid);
    if (result.adoptedCount > 0 && isCloudAuthenticated) {
      await flushPendingLocalQueueToCloud(uid);
      await runDeltaSync({ force: true, allowQuotaRetry: true });
    }
    return result;
  }, [uid, isCloudAuthenticated, flushPendingLocalQueueToCloud, runDeltaSync]);

  const removeSyncedDevice = useCallback(
    async (deviceId: string) => {
      const nextDevices = (activeSettings.syncedDevices || []).filter(
        (d) => d.deviceId !== deviceId
      );
      await saveSettings({ syncedDevices: nextDevices });
    },
    [activeSettings.syncedDevices, saveSettings]
  );

  // Manual Sync Only: automatic Firestore settings/{uid} listener disabled.
  useEffect(() => {
    setRealtimeConnected(false);
  }, [uid, isCloudAuthenticated, isOnline, isPageVisible, quotaExceeded]);

  const latestSettingsRef = useRef(activeSettings);
  latestSettingsRef.current = activeSettings;

  // Manual Sync Only: automatic SSE Relay event stream & catch-up disabled.
  useEffect(() => {
    setRelayConnected(false);
  }, [uid, deviceRole]);

  useEffect(() => {
    if (!isCloudAuthenticated || !isOnline) {
      setRelayConnected(false);
    }
  }, [isCloudAuthenticated, isOnline]);

  useEffect(() => {
    runDeltaSyncRef.current = runDeltaSync;
  }, [runDeltaSync]);

  // Manual Sync Only: automatic background pending queue flush timer disabled.
  useEffect(() => {
    if (isCloudAuthenticated) {
      pendingRetryAttemptRef.current = 0;
    }
  }, [isCloudAuthenticated]);

  // Online/offline & visibility tracking ONLY (no automatic background sync triggers).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      setIsOnline(true);
      pendingRetryAttemptRef.current = 0;
    };
    const onOffline = () => {
      setIsOnline(false);
      setRealtimeConnected(false);
    };
    const updateVisibility = () => {
      const visibleNow = typeof document === 'undefined' || document.visibilityState !== 'hidden';
      setIsPageVisible(visibleNow);
    };
    const handlePageHide = () => {
      setIsPageVisible(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', updateVisibility);
    window.addEventListener('pageshow', updateVisibility);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', updateVisibility);
      window.removeEventListener('pageshow', updateVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, [uid, isCloudAuthenticated, deviceRole]);

  // Apply real Firestore network state based on auto-sync toggle for this platform
  useEffect(() => {
    if (!uid || loading) return;
    if (effectivePlatformAutoSync && !isFirestoreQuotaPaused()) {
      void enableFirestoreSync();
    } else {
      void flushPendingSync().then(() => disableFirestoreSync());
    }
  }, [uid, loading, effectivePlatformAutoSync]);

  // Register this device once per 6 hours (conserves Firestore daily write quota)
  useEffect(() => {
    if (!uid || loading || !settings || deviceRegisteredRef.current || isFirestoreQuotaPaused()) {
      return;
    }
    deviceRegisteredRef.current = true;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }

    const heartbeatKey = `amh_device_heartbeat_${uid}_${currentDevice.deviceId}`;
    const lastBeat =
      typeof window !== 'undefined' ? Number(window.localStorage.getItem(heartbeatKey) || '0') : 0;
    const beatExpired = Date.now() - lastBeat >= 6 * 60 * 60 * 1000;
    if (!beatExpired) {
      return;
    }

    if (effectivePlatformAutoSync) {
      try {
        window.localStorage.setItem(heartbeatKey, String(Date.now()));
      } catch {
        // Ignore storage errors
      }
      const nowStamp = formatSyncTimestamp(new Date());
      const existingDevices = settings.syncedDevices || [];
      const updatedDevice = {
        ...currentDevice,
        appVersion: resolveLatestAppVersion(settings.appVersion),
        lastSyncedAt: nowStamp,
        autoSyncEnabled: false,
      };
      const nextDevices = [
        updatedDevice,
        ...existingDevices.filter((d) => d.deviceId !== currentDevice.deviceId),
      ].slice(0, 15);
      void saveSettings({
        ...(!settings.lastCloudSyncAt ? { lastCloudSyncAt: nowStamp } : {}),
        syncedDevices: nextDevices,
      });
    }
  }, [uid, loading, settings, effectivePlatformAutoSync, currentDevice, saveSettings]);

  // Periodic polling handled by the Smart Periodic Background Probe above (no duplicate interval).

  // Automatic Phone-vs-Computer Invoice & Voucher Number Conflict Resolution on Sync
  const runNumberConflictCheck = useCallback(async () => {
    if (isPhoneReadOnlyMode()) return;
    if (!uid || loading || !isOnline || resolvingConflictsRef.current) return;
    if (invoices.length < 2 && vouchers.length < 2) return;
    resolvingConflictsRef.current = true;
    try {
      const resolved = await resolveNumberConflictsInFirestore(invoices, vouchers, imeis, {
        accounts,
        parties,
        products,
        ownerId: uid,
        operatorLabel,
        onMutationsCommitted: ({ uid: committedUid, hadDelete, confirmedCloud }) => {
          if (hadDelete) markPendingDeleteStamp(committedUid);
          if (confirmedCloud && canPushDirectToCloud()) {
            pushCloudSyncStampNow(committedUid, hadDelete);
          }
        },
      });
      if (resolved.length > 0) {
        setConflictEvents((prev) => [...resolved, ...prev].slice(0, 20));
      }
    } catch {
      // Defer quietly if offline or mid-sync; will retry automatically once settled
    } finally {
      resolvingConflictsRef.current = false;
    }
  }, [uid, loading, isOnline, invoices, vouchers, imeis, accounts, parties, products, operatorLabel]);

  useEffect(() => {
    if (isPhoneReadOnlyMode()) return;
    if (!uid || loading || !isOnline || hasPendingWrites) return;
    if (!safetyPrefs.autoResolveNumberConflicts) return;
    const timer = window.setTimeout(() => {
      void runNumberConflictCheck();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [uid, loading, isOnline, hasPendingWrites, safetyPrefs.autoResolveNumberConflicts, runNumberConflictCheck]);

  const dismissConflictEvents = useCallback(() => {
    setConflictEvents([]);
  }, []);

  // ---------------------------------------------------------------------------
  // Daily Automatic Deductions Engine (Salaries: Omar 4000, Iyad 1000 & Maintenance Dinner 1300)
  // Synced across Web / Windows EXE / Android APK via Firestore settings & deterministic vouchers
  // ---------------------------------------------------------------------------
  const saveDailyAutoExpenses = useCallback(
    async (rules: DailyAutoExpenseRule[]) => {
      const normalized = normalizeDailyAutoExpenses(rules, false);
      await saveSettings({ dailyAutoExpenses: normalized });
      return normalized;
    },
    [saveSettings]
  );

  const runDailyAutoExpensesNow = useCallback(
    async (options?: {
      ruleId?: string;
      date?: string;
      force?: boolean;
    }): Promise<{ postedCount: number; vouchers: Voucher[] }> => {
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        return { postedCount: 0, vouchers: [] };
      }
      if (!uid) return { postedCount: 0, vouchers: [] };
      if (dailyAutoExpenseLockRef.current) return { postedCount: 0, vouchers: [] };

      const targetDate = clampStr(options?.date || todayISO(), 32) || todayISO();
      const currentRules = normalizeDailyAutoExpenses(activeSettings.dailyAutoExpenses, true);
      const candidates = options?.ruleId
        ? currentRules.filter((r) => r.id === options.ruleId && r.dailyAmount > 0)
        : currentRules.filter((r) => r.enabled && r.dailyAmount > 0);

      if (candidates.length === 0) return { postedCount: 0, vouchers: [] };

      dailyAutoExpenseLockRef.current = true;
      try {
        const batch = writeBatch(db);
        const now = serverTimestamp();
        const baseCur = activeSettings.baseCurrency || 'YER';
        const { rates } = getEffectiveRatesForDate(activeSettings, targetDate);

        // Track running balances so multiple rules touching 5201 or 1101 in the same batch sum accurately
        const runningBalances = new Map<string, number>();
        const existingAccByCode = new Map<string, Account>();
        for (const a of accounts) {
          existingAccByCode.set(a.code, a);
          runningBalances.set(a.code, Number(a.balance) || 0);
        }
        const createdAccMeta = new Map<string, { id: string; code: string; name: string }>();
        const touchedAccCodes = new Set<string>();

        const workingVouchers: Voucher[] = [...vouchers];
        const createdVouchers: Voucher[] = [];
        const updatedLastPostedById = new Map<string, string>();
        let needsSettingsSync = false;

        for (const rule of candidates) {
          const safeRuleId =
            rule.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28) || 'auto_rule';
          const expectedSourceRef = `AUTO:${safeRuleId}:${targetDate}`.slice(0, 64);
          const deterministicId = `vch_auto_${uid.slice(0, 6)}_${safeRuleId}_${targetDate.replace(/-/g, '')}`;

          const existingForDay = workingVouchers.find(
            (v) => v.id === deterministicId || v.sourceRef === expectedSourceRef
          );

          if (existingForDay && existingForDay.status !== 'reversed') {
            if (rule.lastPostedDate !== targetDate) {
              updatedLastPostedById.set(rule.id, targetDate);
              needsSettingsSync = true;
            }
            continue;
          }

          if (!options?.force && rule.lastPostedDate === targetDate) {
            continue;
          }

          const nativeAmount = Number(rule.dailyAmount) || 0;
          if (nativeAmount <= 0) continue;

          const entryCurrency: CurrencyCode = rule.currency || baseCur;
          const fx = entryCurrency === baseCur ? 1 : Number(rates[entryCurrency]) || 1;
          const baseAmount =
            entryCurrency === baseCur
              ? Number(nativeAmount.toFixed(2))
              : convertToBase(nativeAmount, fx);

          const vchId =
            existingForDay && options?.force ? makeId('vch') : deterministicId;
          const voucherNo = getNextUniqueVoucherNo(workingVouchers);
          const cashCode = getCashboxAccountCode(rule.cashbox);
          const cashAcc = existingAccByCode.get(cashCode);
          const cashName = cashAcc?.name || CASHBOX_LABELS[rule.cashbox];

          const matchedCat =
            EXPENSE_CATEGORIES.find((c) => c.id === rule.categoryId) ||
            EXPENSE_CATEGORIES.find((c) => c.accountCode === rule.accountCode);
          const expCode = rule.accountCode || matchedCat?.accountCode || '5210';
          const expAcc = existingAccByCode.get(expCode);
          const expName =
            expAcc?.name || rule.accountName || matchedCat?.accountName || 'مصروفات تلقائية';

          const salaryBadge =
            rule.ruleType === 'salary' && (rule.monthlySalary || 0) > 0
              ? ` (من راتب ${formatMoney(rule.monthlySalary || 0, entryCurrency)})`
              : '';
          const description = clampStr(
            `${rule.title}${salaryBadge} — خصم تلقائي ${targetDate}`,
            400
          );

          const isMainCashAutoExp = cashCode === '1101' || cashCode === '1102';
          const mainCashAutoYer = isMainCashAutoExp
            ? toYerAmountFromBase(baseAmount, baseCur, rates)
            : Number(nativeAmount.toFixed(2));
          const lines: VoucherLine[] = [
            {
              accountCode: expCode,
              accountName: expName,
              debit: baseAmount,
              credit: 0,
              currency: entryCurrency,
              nativeAmount: Number(nativeAmount.toFixed(2)),
              memo: description,
            },
            {
              accountCode: cashCode,
              accountName: cashName,
              debit: 0,
              credit: baseAmount,
              currency: isMainCashAutoExp ? 'YER' : entryCurrency,
              nativeAmount: mainCashAutoYer,
              memo: `سحب تلقائي من ${cashName}`,
            },
          ];

          const voucherPayload = {
            ownerId: uid,
            voucherNo,
            voucherType: 'payment' as const,
            sourceModule: 'manual' as const,
            sourceRef: expectedSourceRef,
            date: targetDate,
            currency: entryCurrency,
            exchangeRateAtTime: fx,
            exchangeRatesSnapshot: rates,
            isDeleted: false,
            totalAmount: Number(nativeAmount.toFixed(2)),
            description,
            cashbox: rule.cashbox,
            partyName: clampStr(rule.employeeName || rule.accountName || rule.title, 120),
            partyPhone: '',
            whatsappSentAt: '',
            lines,
            status: 'posted' as const,
            sourcePlatform: currentDevice.platform,
            recordedBy: 'سحب تلقائي يومي',
            createdAt: now,
            updatedAt: now,
          };

          batch.set(doc(db, 'vouchers', vchId), voucherPayload);

          const prevExpBal = runningBalances.get(expCode) ?? 0;
          runningBalances.set(expCode, Number((prevExpBal + baseAmount).toFixed(2)));
          touchedAccCodes.add(expCode);
          if (!expAcc && !createdAccMeta.has(expCode)) {
            createdAccMeta.set(expCode, {
              id: `acc_${uid.slice(0, 6)}_${expCode}`,
              code: expCode,
              name: expName,
            });
          }

          if (cashAcc) {
            const prevCashBal = runningBalances.get(cashCode) ?? cashAcc.balance;
            runningBalances.set(cashCode, Number((prevCashBal - baseAmount).toFixed(2)));
            touchedAccCodes.add(cashCode);
          }

          const createdObj: Voucher = { id: vchId, ...voucherPayload };
          createdVouchers.push(createdObj);
          workingVouchers.push(createdObj);
          updatedLastPostedById.set(rule.id, targetDate);
          needsSettingsSync = true;
        }

        if (createdVouchers.length > 0) {
          for (const code of touchedAccCodes) {
            const finalBal = runningBalances.get(code) ?? 0;
            const existingAcc = existingAccByCode.get(code);
            if (existingAcc) {
              batch.update(doc(db, 'accounts', existingAcc.id), {
                balance: finalBal,
                updatedAt: now,
              });
            } else {
              const meta = createdAccMeta.get(code);
              if (meta) {
                batch.set(doc(db, 'accounts', meta.id), {
                  ownerId: uid,
                  code: meta.code,
                  name: meta.name,
                  parentCode: '5',
                  type: 'expense',
                  isGroup: false,
                  currency: baseCur,
                  balance: finalBal,
                  createdAt: now,
                  updatedAt: now,
                });
              }
            }
          }

          await batch.commit();

          for (const cv of createdVouchers) {
            recordAuditLog(
              'expense',
              'السحب اليومي التلقائي',
              `${cv.description} — ${formatMoney(cv.totalAmount, cv.currency)}`,
              cv.voucherNo
            );
          }
        }

        if (needsSettingsSync) {
          const nextRules = currentRules.map((r) => {
            const postedDate = updatedLastPostedById.get(r.id);
            return postedDate ? { ...r, lastPostedDate: postedDate } : r;
          });
          await saveSettings({ dailyAutoExpenses: nextRules });
        }

        return { postedCount: createdVouchers.length, vouchers: createdVouchers };
      } catch (err) {
        console.error('[DailyAutoExpenses] failed to post automatic daily vouchers:', err);
        return { postedCount: 0, vouchers: [] };
      } finally {
        dailyAutoExpenseLockRef.current = false;
      }
    },
    [
      uid,
      activeSettings,
      accounts,
      vouchers,
      currentDevice.platform,
      recordAuditLog,
      saveSettings,
    ]
  );

  // Automatic daily deduction scheduler: runs once workspace snapshots settle + re-checks every 5 min for midnight rollover
  useEffect(() => {
    if (!uid || loading || hasPendingWrites) return;
    if (
      isCloudAuthenticated &&
      !isFirestoreQuotaPaused() &&
      (!cloudReceivedRef.current.has('settings') ||
        !cloudReceivedRef.current.has('vouchers') ||
        !cloudReceivedRef.current.has('accounts'))
    ) {
      return;
    }

    if (isPhoneReadOnlyMode()) return;
    const checkAndRun = () => {
      const today = todayISO();
      const rules = normalizeDailyAutoExpenses(activeSettings.dailyAutoExpenses, true);
      const hasDue = rules.some((r) => {
        if (!r.enabled || r.dailyAmount <= 0) return false;
        if (r.lastPostedDate === today) return false;
        const safeId = r.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28) || 'auto_rule';
        const ref = `AUTO:${safeId}:${today}`.slice(0, 64);
        const detId = `vch_auto_${uid.slice(0, 6)}_${safeId}_${today.replace(/-/g, '')}`;
        const alreadyExists = vouchers.some(
          (v) => (v.id === detId || v.sourceRef === ref) && v.status !== 'reversed'
        );
        return !alreadyExists;
      });
      if (hasDue) {
        void runDailyAutoExpensesNow({ date: today });
      }
    };

    const initialTimer = window.setTimeout(checkAndRun, 1400);
    const intervalTimer = window.setInterval(checkAndRun, 5 * 60 * 1000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [
    uid,
    loading,
    hasPendingWrites,
    isCloudAuthenticated,
    activeSettings.dailyAutoExpenses,
    vouchers,
    runDailyAutoExpensesNow,
  ]);

  // Automatic silent background balance reconciliation & checksum parity (NO manual button).
  // Runs on PC (Master) on startup, after any invoice/return/voucher/repair/party/account change,
  // and after backup restore/import. Heals drifted cached balances locally in IndexedDB only
  // (zero Firestore quota spam) and publishes the exact balanceChecksum for Mobile verification.
  const lastReconciledSigRef = useRef<string>('');
  const reconcilingBalancesRef = useRef(false);

  useEffect(() => {
    if (!uid || loading) return;
    const isReadOnlyPhone = isPhoneReadOnlyMode();
    const timer = window.setTimeout(() => {
      try {
        if (isReadOnlyPhone) {
          const chk = computeBalanceChecksum(accounts, parties, invoices, vouchers, activeSettings);
          setLocalBalanceChecksum(chk);
          return;
        }
        if (reconcilingBalancesRef.current) return;
        const plan = computeReconciliationPlan(
          accounts,
          parties,
          invoices,
          vouchers,
          repairs,
          activeSettings
        );
        setLocalBalanceChecksum(plan.checksum);
        setActiveBalanceChecksum(plan.checksum);

        const totalDrift = plan.accountUpdates.length + plan.partyUpdates.length;
        if (totalDrift === 0) {
          lastReconciledSigRef.current = plan.checksum;
          return;
        }

        // Guard against re-applying the exact same reconciliation pass repeatedly
        const passKey = `${plan.checksum}:${totalDrift}`;
        if (lastReconciledSigRef.current === passKey) return;
        lastReconciledSigRef.current = passKey;
        reconcilingBalancesRef.current = true;

        const nowIso = new Date().toISOString();
        const ops: EmbeddedBatchOp[] = [];
        const relayOps: SyncRelayOp[] = [];

        for (const u of plan.accountUpdates) {
          ops.push({
            type: 'update',
            path: `accounts/${u.id}`,
            data: { balance: u.newBalance, updatedAt: nowIso },
          });
          const existing = accounts.find((a) => a.id === u.id);
          if (existing) {
            relayOps.push({
              collection: 'accounts',
              docId: u.id,
              op: 'upsert',
              data: { ...existing, balance: u.newBalance, updatedAt: nowIso } as unknown as Record<string, unknown>,
              updatedAtMs: Date.now(),
            });
          }
        }
        for (const u of plan.partyUpdates) {
          ops.push({
            type: 'update',
            path: `parties/${u.id}`,
            data: { balance: u.newBalance, updatedAt: nowIso },
          });
          const existing = parties.find((p) => p.id === u.id);
          if (existing) {
            relayOps.push({
              collection: 'parties',
              docId: u.id,
              op: 'upsert',
              data: { ...existing, balance: u.newBalance, updatedAt: nowIso } as unknown as Record<string, unknown>,
              updatedAtMs: Date.now(),
            });
          }
        }

        if (ops.length > 0) {
          const accPatchMap = new Map(plan.accountUpdates.map((u) => [u.id, u.newBalance]));
          const partyPatchMap = new Map(plan.partyUpdates.map((u) => [u.id, u.newBalance]));
          if (accPatchMap.size > 0) {
            setAccounts((prev) =>
              prev.map((a) => (accPatchMap.has(a.id) ? { ...a, balance: accPatchMap.get(a.id)!, updatedAt: nowIso } : a))
            );
          }
          if (partyPatchMap.size > 0) {
            setParties((prev) =>
              prev.map((p) => (partyPatchMap.has(p.id) ? { ...p, balance: partyPatchMap.get(p.id)!, updatedAt: nowIso } : p))
            );
          }
          // Persist locally in IndexedDB only (zero Firestore quota writes)
          void localCommitBatch(ops);
          // Queue healed balances + updated balanceChecksum on the free Relay server
          if (relayOps.length > 0 && canPushToRelay()) {
            enqueueRelayPush(uid, relayOps, activeSyncPlatform);
          }
        }
      } catch (err) {
        console.warn('[BalanceEngine] Silent background reconciliation skipped:', err);
      } finally {
        reconcilingBalancesRef.current = false;
      }
    }, 900);

    return () => window.clearTimeout(timer);
  }, [uid, loading, accounts, parties, invoices, vouchers, repairs, activeSettings]);

  // Phone-only clean wipe & verbatim Computer-only pull (ZERO writes to PC, Relay, or Firestore).
  // Fetches the authoritative PC snapshot from Relay FIRST so the Phone is never left blank if offline.
  const wipePhoneAndPullFromComputerOnly = useCallback(async (): Promise<{
    ok: boolean;
    counts?: Record<string, number>;
    localBalanceChecksum?: string;
    remoteBalanceChecksum?: string;
    checksumMatched?: boolean;
    error?: string;
  }> => {
    if (deviceRole !== 'mobile_secondary') {
      return { ok: false, error: 'هذا الإجراء مخصص لتطبيق الهاتف فقط.' };
    }
    if (!uid || !isCloudAuthenticated) {
      return { ok: false, error: 'يرجى ربط حساب Google السحابي أولاً.' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, error: 'الجهاز غير متصل بالإنترنت — اتصل بالشبكة أولاً.' };
    }

    setSyncingNow(true);
    setSyncStartedAt(Date.now());
    setSyncError(null);
    try {
      const snapRes = await pullRelaySince(uid, 0, 0, true, false);
      if (!snapRes || !snapRes.ok || !snapRes.collections) {
        return { ok: false, error: 'تعذر جلب نسخة الكمبيوتر من الخادم — لم يتم حذف بيانات الهاتف.' };
      }

      const incomingCols: Partial<
        Record<EmbeddedCollectionName, Array<{ id: string; data: Record<string, unknown> }>>
      > = {};
      let incomingSettings: Record<string, unknown> | null = null;
      let totalIncomingBusiness = 0;

      for (const [col, items] of Object.entries(snapRes.collections)) {
        if (!Array.isArray(items)) continue;
        if (col === 'autotext') {
          for (const item of items) {
            if (item.op === 'upsert' && item.data) {
              applyRemoteAutoTextSyncBundle(item.data);
            }
          }
          continue;
        }
        const activeRows = items
          .filter(
            (i) => i.op === 'upsert' && !i.isDeleted && i.data && i.data.isDeleted !== true
          )
          .map((i) => ({ id: i.id, data: i.data }));
        if (col === 'settings') {
          if (activeRows.length > 0) {
            incomingSettings = activeRows[activeRows.length - 1].data;
          }
          continue;
        }
        if ((DELTA_SYNC_COLLECTIONS as readonly string[]).includes(col)) {
          incomingCols[col as EmbeddedCollectionName] = activeRows;
          // Exclude `accounts` (default chart of accounts) so a partial/reset snapshot never wipes local APK data
          if (['parties', 'products', 'invoices', 'vouchers', 'repairs'].includes(col)) {
            totalIncomingBusiness += activeRows.length;
          }
        }
      }

      if (totalIncomingBusiness === 0) {
        return {
          ok: false,
          error:
            'خادم المزامنة لا يحتوي على بيانات من الكمبيوتر بعد — اضغط «دفع كل البيانات إلى الهاتف» من الكمبيوتر أولاً.',
        };
      }

      clearStoredRelayOutbox(uid);
      relayForcedSnapSeqRef.current = -1;
      const { counts } = await replaceAllCollectionsFromComputerSnapshot({
        uid,
        collections: incomingCols,
        settings: incomingSettings,
      });

      if (incomingSettings) {
        const autoJson = (incomingSettings.autoSchedule as { autoTextStateJson?: unknown } | undefined)
          ?.autoTextStateJson;
        if (typeof autoJson === 'string' && autoJson.trim()) {
          applyRemoteAutoTextSyncBundle(autoJson);
        }
      }

      setStoredRelaySeq(uid, snapRes.latestSeq);
      scheduleRelayAck(uid, snapRes.latestSeq);
      if (snapRes.peerSummary) {
        updatePeerSummary(snapRes.peerSummary);
      }

      const freshSnap = readEmbeddedWorkspaceData(uid);
      setAccounts(freshSnap.accounts);
      setParties(freshSnap.parties);
      setProducts(freshSnap.products);
      setImeis(freshSnap.imeis);
      setInvoices(freshSnap.invoices);
      setRepairs(freshSnap.repairs);
      setInstallments(freshSnap.installments);
      setVouchers(freshSnap.vouchers);
      setAuditLogs(freshSnap.auditLogs || []);
      setShiftCloses(freshSnap.shiftCloses || []);
      setQuotations(freshSnap.quotations || []);
      setTrashItems(freshSnap.trashItems || []);

      const nextLocalChecksum = computeBalanceChecksum(
        freshSnap.accounts,
        freshSnap.parties,
        freshSnap.invoices,
        freshSnap.vouchers,
        freshSnap.settings || activeSettings
      );
      setLocalBalanceChecksum(nextLocalChecksum);
      const remoteChecksum = snapRes.peerSummary?.balanceChecksum || '';
      const matched = Boolean(remoteChecksum && nextLocalChecksum === remoteChecksum);

      setLastSyncSummary(
        `تم حذف بيانات الهاتف القديمة وجلب نسخة الكمبيوتر بالكامل بدون تكرار (${counts.invoices ?? 0} فاتورة · ${counts.vouchers ?? 0} سند · ${counts.parties ?? 0} طرف) ✓`
      );
      recordSyncSuccess(0);

      return {
        ok: true,
        counts,
        localBalanceChecksum: nextLocalChecksum,
        remoteBalanceChecksum: remoteChecksum || undefined,
        checksumMatched: matched,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إعادة تعيين بيانات الهاتف.';
      recordSyncFailure(msg);
      return { ok: false, error: msg };
    } finally {
      setSyncingNow(false);
      setSyncStartedAt(null);
    }
  }, [
    deviceRole,
    uid,
    isCloudAuthenticated,
    activeSettings,
    updatePeerSummary,
    recordSyncSuccess,
    recordSyncFailure,
  ]);

  const reloadWorkspaceFromLocalDbAndReconcile = useCallback(async () => {
    if (!uid) return;
    const snap = readEmbeddedWorkspaceData(uid);
    const normalizedSettings = normalizeWorkspaceSettings(snap.settings || null, uid);
    const plan = computeReconciliationPlan(
      snap.accounts,
      snap.parties,
      snap.invoices,
      snap.vouchers,
      snap.repairs,
      normalizedSettings
    );
    const nowIso = new Date().toISOString();
    const accPatchMap = new Map(plan.accountUpdates.map((u) => [u.id, u.newBalance]));
    const partyPatchMap = new Map(plan.partyUpdates.map((u) => [u.id, u.newBalance]));
    const healedAccounts =
      accPatchMap.size > 0
        ? snap.accounts.map((a) =>
            accPatchMap.has(a.id) ? { ...a, balance: accPatchMap.get(a.id)!, updatedAt: nowIso } : a
          )
        : snap.accounts;
    const healedParties =
      partyPatchMap.size > 0
        ? snap.parties.map((p) =>
            partyPatchMap.has(p.id) ? { ...p, balance: partyPatchMap.get(p.id)!, updatedAt: nowIso } : p
          )
        : snap.parties;

    if (accPatchMap.size > 0 || partyPatchMap.size > 0) {
      const healOps: EmbeddedBatchOp[] = [
        ...plan.accountUpdates.map(
          (u): EmbeddedBatchOp => ({
            type: 'update',
            path: `accounts/${u.id}`,
            data: { balance: u.newBalance, updatedAt: nowIso },
          })
        ),
        ...plan.partyUpdates.map(
          (u): EmbeddedBatchOp => ({
            type: 'update',
            path: `parties/${u.id}`,
            data: { balance: u.newBalance, updatedAt: nowIso },
          })
        ),
      ];
      try {
        await localCommitBatch(healOps);
      } catch {
        // Non-fatal
      }
    }

    setAccounts(healedAccounts);
    setParties(healedParties);
    setProducts(snap.products);
    setImeis(snap.imeis);
    setInvoices(snap.invoices);
    setRepairs(snap.repairs);
    setInstallments(snap.installments);
    setVouchers(snap.vouchers);
    setAuditLogs(snap.auditLogs || []);
    setShiftCloses(snap.shiftCloses || []);
    setQuotations(snap.quotations || []);
    setTrashItems(snap.trashItems || []);
    setSettings(normalizedSettings);
    setLocalBalanceChecksum(plan.checksum);
    setActiveBalanceChecksum(plan.checksum);
  }, [uid]);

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
    settings: activeSettings,
    loading,
    hydrated: isDbHydrated,
    seeding,
    syncState: {
      isOnline,
      syncingNow,
      syncStartedAt,
      hasPendingWrites,
      pendingSyncCount,
      realtimeConnected:
        realtimeConnected ||
        (relayConnected &&
          (deviceRole === 'pc_primary' ||
            Boolean(peerSummary?.pcOnlineNow) ||
            Boolean(peerSummary?.hasBusinessData))),
      lastSyncedAt,
      lastSyncDurationSec,
      lastSyncFailureAt,
      lastSyncFailureReason,
      syncToast,
      syncError,
      quotaExceeded,
      currentDevice,
      deviceRole,
      effectivePlatformAutoSync,
      isCloudAuthenticated,
      peerSummary,
      computerSyncResult,
      localBalanceChecksum,
      safety: {
        accountVerified: isCloudAuthenticated,
        deviceRole,
        pcPrimaryAuthorityActive: safetyPrefs.pcPrimaryAuthority,
        antiWipeGuardActive: safetyPrefs.antiWipeGuard,
        timestampGuardActive: safetyPrefs.timestampConflictGuard,
        autoConflictResolutionActive: safetyPrefs.autoResolveNumberConflicts,
        protectedDocsCount,
        antiWipeBlockedCount,
        lastGuardNotice,
        lastGuardAt,
        lastSyncSummary,
        pendingFailures,
        ledgerStats: syncLedgerStats,
      } satisfies SyncSafetyTelemetry,
    },
    clearSyncError: () => setSyncError(null),
    dismissSyncToast: () => {
      setSyncToast(null);
      setComputerSyncResult(null);
    },
    conflictEvents,
    dismissConflictEvents,
    runNumberConflictCheck,
    triggerManualSyncNow,
    triggerFullReconcileNow,
    clearStuckPendingQueue,
    pushLocalDataToCloudNow,
    wipePhoneAndPullFromComputerOnly,
    forceFullCloudRecovery,
    adoptOtherLocalOwnerData,
    removeSyncedDevice,
    reloadWorkspaceFromLocalDbAndReconcile,
    runSeedDemo,
    runSeedAccountsOnly,
    createProduct,
    updateProduct,
    deleteProduct,
    recalculateAllProductsWeightedAverageCost,
    addImeiRecord,
    updateImeiStatus,
    createInvoiceWithPosting,
    updateInvoiceWithPosting,
    deleteInvoiceWithReversal,
    markInvoiceEmailed,
    markInvoiceWhatsappSent,
    markVoucherWhatsappSent,
    markRepairWhatsappSent,
    createRepairCard,
    updateRepairCard,
    deleteRepairCard,
    createInstallmentContract,
    payInstallmentItem,
    createParty,
    updateParty,
    deleteParty,
    transferInvoicesToParty,
    createAccount,
    updateAccount,
    verifyAndSyncChartOfAccounts,
    deleteAccount,
    createManualVoucher,
    updateManualVoucher,
    deleteVoucherWithReversal,
    setAccountOpeningBalances,
    setCashboxOpeningBalance,
    transferBetweenAccounts,
    closeCashierShift,
    recordQuickExpense,
    saveDailyAutoExpenses,
    runDailyAutoExpensesNow,
    commitStocktakeAudit,
    transferProductBetweenWarehouses,
    transferProductsBatch,
    createQuotation,
    updateQuotationStatus,
    deleteQuotation,
    trashItems,
    restoreTrashItem,
    permanentlyDeleteTrashItem,
    emptyTrashBin,
    autoFixSelfAuditFindings,
    pendingEditConflict,
    resolvingEditConflict,
    resolveEditConflict,
    recordAuditLog,
    saveSettings,
  };
}
