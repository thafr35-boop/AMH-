import {
  collection,
  doc,
  getDocs,
  getDocsFromCache,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  applyBackupSnapshotToPrimaryDb,
  clearPendingCloudOps,
} from './embeddedDesktopDb';
import {
  deduplicateAndMergeWorkspaceBackup,
  type WorkspaceCollectionsSnapshot,
} from './backupDeduplicator';
import {
  gunzipSync,
  gzipSync,
  strFromU8,
  strToU8,
} from 'fflate';
import {
  auth,
  commitOfflineSafe,
  db,
  enableFirestoreSync,
  isFirestoreQuotaPaused,
  isQuotaExceededError,
  markFirestoreQuotaPaused,
} from './firebase';
import { assertNotPhoneReadOnly, isPhoneReadOnlyMode } from './appMode';
import { fetchUnifiedBackupFromRelay } from './realtimeSyncRelay';
import { saveLocalDataMirror } from './localDataMirror';
import { formatSyncTimestamp } from './syncEngine';
import { computePartyMultiCurrencyStatement } from './multiCurrencyStatement';
import { computeBalanceChecksum } from '../utils/balanceEngine';
import {
  Account,
  ACCOUNT_TYPE_LABELS,
  ALL_CURRENCIES,
  AuditLogEntry,
  BackupCounts,
  BackupIntegrityStatus,
  BackupManifestHeader,
  BackupRestoreMode,
  BackupTriggerType,
  CASHBOX_LABELS,
  CATEGORY_LABELS,
  CloudBackupManifest,
  CurrencyCode,
  DEFAULT_SETTINGS,
  FullBackupPayload,
  getEffectiveRates,
  IMEI_STATUS_LABELS,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  INVOICE_TYPE_LABELS,
  isCashboxType,
  LocalBackupSnapshot,
  makeId,
  Party,
  PAYMENT_METHOD_LABELS,
  PRICE_TIER_LABELS,
  Product,
  Quotation,
  REPAIR_CARD_TYPE_LABELS,
  REPAIR_STATUS_LABELS,
  RepairCard,
  RestoreWorkspaceStats,
  RuntimePlatform,
  ShiftCloseRecord,
  todayISO,
  TrashItem,
  triggerSafeBrowserDownload,
  Voucher,
  VOUCHER_TYPE_LABELS,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';

const IDB_NAME = 'AMH_Daily_Backup_Vault_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'snapshots';
const MAX_RECORDS_PER_SECTION = 95;
const MAX_BATCH_OPS = 380;

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function safeNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function safeNonNeg(val: unknown, fallback = 0): number {
  return Math.max(0, safeNum(val, fallback));
}

function safeCurrency(val: unknown, fallback: CurrencyCode = 'YER'): CurrencyCode {
  return ALL_CURRENCIES.includes(val as CurrencyCode) ? (val as CurrencyCode) : fallback;
}

function safeWarehouse(val: unknown): 'main' | 'mohsen' | 'maintenance_parts' | 'showroom' {
  if (val === 'mohsen' || val === 'maintenance_parts' || val === 'showroom') {
    return val;
  }
  return 'main';
}

function safePlatform(val: unknown): RuntimePlatform {
  if (val === 'apk' || val === 'exe' || val === 'web') return val;
  return 'web';
}

function safeDocId(val: unknown, prefix: string): string {
  const cleaned = String(val ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
  return cleaned.length >= 1 ? cleaned : makeId(prefix);
}

/**
 * Recursively strips `undefined`, functions, and Firestore Timestamp objects
 * (converting Timestamps to ISO strings) so native Maps/Lists serialize cleanly
 * for IndexedDB, JSON export, and Firestore cloud backup sections.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  const maybeTs = value as { toDate?: () => Date; seconds?: number };
  if (typeof maybeTs.toDate === 'function') {
    try {
      return maybeTs.toDate().toISOString() as unknown as T;
    } catch {
      return '' as unknown as T;
    }
  }
  if (
    typeof maybeTs.seconds === 'number' &&
    Object.keys(value as Record<string, unknown>).every((k) => k === 'seconds' || k === 'nanoseconds')
  ) {
    return new Date(maybeTs.seconds * 1000).toISOString() as unknown as T;
  }

  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined && typeof item !== 'function')
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined || typeof v === 'function') continue;
    out[k] = stripUndefinedDeep(v);
  }
  return out as T;
}

function cleanRecordsForBackup<
  T extends { createdAt?: unknown; updatedAt?: unknown; isDeleted?: unknown; deleted?: unknown }
>(items: T[]): T[] {
  return items
    .filter((item) => item && item.isDeleted !== true && item.deleted !== true)
    .map((item) => {
      const clone = { ...item };
      delete clone.createdAt;
      delete clone.updatedAt;
      return stripUndefinedDeep(clone);
    });
}

export function computeBackupCounts(data: {
  accounts: unknown[];
  parties: unknown[];
  products: unknown[];
  imeis: unknown[];
  invoices: unknown[];
  repairs: unknown[];
  installments: unknown[];
  vouchers: unknown[];
  shiftCloses?: unknown[];
  quotations?: unknown[];
  auditLogs?: unknown[];
  trashItems?: unknown[];
}): BackupCounts {
  return {
    accounts: data.accounts.length,
    parties: data.parties.length,
    products: data.products.length,
    imeis: data.imeis.length,
    invoices: data.invoices.length,
    repairs: data.repairs.length,
    installments: data.installments.length,
    vouchers: data.vouchers.length,
    ...(Array.isArray(data.shiftCloses) ? { shiftCloses: data.shiftCloses.length } : {}),
    ...(Array.isArray(data.quotations) ? { quotations: data.quotations.length } : {}),
    ...(Array.isArray(data.auditLogs) ? { auditLogs: data.auditLogs.length } : {}),
    ...(Array.isArray(data.trashItems) ? { trashItems: data.trashItems.length } : {}),
  };
}

export function sumBackupCounts(counts: BackupCounts): number {
  return (
    (counts.accounts || 0) +
    (counts.parties || 0) +
    (counts.products || 0) +
    (counts.imeis || 0) +
    (counts.invoices || 0) +
    (counts.repairs || 0) +
    (counts.installments || 0) +
    (counts.vouchers || 0) +
    (counts.shiftCloses || 0) +
    (counts.quotations || 0) +
    (counts.auditLogs || 0) +
    (counts.trashItems || 0)
  );
}

function extractMaxTrailingNumber(items: Array<{ no?: string }>): number {
  let max = 0;
  for (const item of items) {
    const raw = String(item?.no || '');
    const m = raw.match(/(\d+)\s*$/);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

/**
 * Deterministic SHA-256 checksum over canonical backup counts and record IDs/totals
 * (excluding volatile exportedAt timestamps) to verify backup integrity.
 */
export async function computeBackupChecksumSha256(
  payload: FullBackupPayload
): Promise<string> {
  try {
    const sortById = <T extends { id?: string }>(arr: T[] | undefined) =>
      [...(arr || [])]
        .map((x) => String(x?.id || ''))
        .sort()
        .join(',');

    const canonical = JSON.stringify({
      schemaVersion: payload.schemaVersion || 1,
      counts: payload.counts,
      accounts: sortById(payload.accounts),
      parties: sortById(payload.parties),
      products: sortById(payload.products),
      imeis: sortById(payload.imeis),
      invoices: sortById(payload.invoices),
      repairs: sortById(payload.repairs),
      installments: sortById(payload.installments),
      vouchers: sortById(payload.vouchers),
    });

    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const bytes = new TextEncoder().encode(canonical);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    // Lightweight deterministic fallback hash if subtle crypto unavailable
    let h = 2166136261;
    for (let i = 0; i < canonical.length; i++) {
      h ^= canonical.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fnv1a_${(h >>> 0).toString(16).padStart(8, '0')}`;
  } catch {
    return '';
  }
}

export async function verifyBackupIntegrity(
  payload: FullBackupPayload | null | undefined,
  expectedChecksum?: string
): Promise<{
  status: BackupIntegrityStatus;
  computedSha256: string;
  issues: string[];
}> {
  const issues: string[] = [];
  if (!payload || typeof payload !== 'object') {
    return {
      status: 'warning',
      computedSha256: '',
      issues: ['ملف النسخة الاحتياطية فارغ أو غير صالح.'],
    };
  }

  const actualCounts = computeBackupCounts({
    accounts: Array.isArray(payload.accounts) ? payload.accounts : [],
    parties: Array.isArray(payload.parties) ? payload.parties : [],
    products: Array.isArray(payload.products) ? payload.products : [],
    imeis: Array.isArray(payload.imeis) ? payload.imeis : [],
    invoices: Array.isArray(payload.invoices) ? payload.invoices : [],
    repairs: Array.isArray(payload.repairs) ? payload.repairs : [],
    installments: Array.isArray(payload.installments) ? payload.installments : [],
    vouchers: Array.isArray(payload.vouchers) ? payload.vouchers : [],
    ...(Array.isArray(payload.shiftCloses) ? { shiftCloses: payload.shiftCloses } : {}),
    ...(Array.isArray(payload.quotations) ? { quotations: payload.quotations } : {}),
    ...(Array.isArray(payload.auditLogs) ? { auditLogs: payload.auditLogs } : {}),
    ...(Array.isArray(payload.trashItems) ? { trashItems: payload.trashItems } : {}),
  });

  if (payload.counts) {
    const requiredKeys: Array<keyof BackupCounts> = [
      'accounts',
      'parties',
      'products',
      'imeis',
      'invoices',
      'repairs',
      'installments',
      'vouchers',
    ];
    for (const key of requiredKeys) {
      const expected = Number(payload.counts[key] ?? 0);
      const actual = Number(actualCounts[key] ?? 0);
      if (expected !== actual) {
        issues.push(`عدم تطابق عدد السجلات في قسم (${key}): المتوقع ${expected} والموجود ${actual}.`);
      }
    }
    const optionalKeys: Array<keyof BackupCounts> = [
      'shiftCloses',
      'quotations',
      'auditLogs',
      'trashItems',
    ];
    for (const key of optionalKeys) {
      if (payload.counts[key] === undefined) continue;
      const expected = Number(payload.counts[key] ?? 0);
      const actual = Number(actualCounts[key] ?? 0);
      if (expected !== actual) {
        issues.push(`عدم تطابق عدد السجلات في قسم (${key}): المتوقع ${expected} والموجود ${actual}.`);
      }
    }
  } else {
    issues.push('ملخص أعداد السجلات (counts) مفقود من النسخة.');
  }

  const computedSha256 = await computeBackupChecksumSha256(payload);
  const targetChecksum = expectedChecksum || payload.checksumSha256 || '';
  if (targetChecksum && computedSha256 && targetChecksum !== computedSha256) {
    issues.push('بصمة التحقق الرقمية (SHA-256) لا تتطابق مع المحتوى الأصلي للنسخة.');
  }

  const declaredBalanceChecksum =
    payload.balanceChecksum || payload.manifest?.balanceChecksum || '';
  if (declaredBalanceChecksum && payload.settings) {
    try {
      const recomputedBalanceChecksum = computeBalanceChecksum(
        Array.isArray(payload.accounts) ? payload.accounts : [],
        Array.isArray(payload.parties) ? payload.parties : [],
        Array.isArray(payload.invoices) ? payload.invoices : [],
        Array.isArray(payload.vouchers) ? payload.vouchers : [],
        { ...DEFAULT_SETTINGS, ...payload.settings } as WorkspaceSettings
      );
      if (recomputedBalanceChecksum !== declaredBalanceChecksum) {
        issues.push('بصمة تطابق الأرصدة (balanceChecksum) لا تتطابق مع القيود الموجودة في النسخة.');
      }
    } catch {
      // Ignore checksum recompute failure for malformed legacy backups
    }
  }

  return {
    status: issues.length === 0 ? 'verified' : 'warning',
    computedSha256,
    issues,
  };
}

export function buildFullBackupPayload(params: {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  shiftCloses?: ShiftCloseRecord[];
  quotations?: Quotation[];
  auditLogs?: AuditLogEntry[];
  trashItems?: TrashItem[];
  settings: WorkspaceSettings;
  platform: RuntimePlatform;
  deviceName?: string;
  googleEmail?: string;
  appVersion?: string;
}): FullBackupPayload {
  const backupDate = todayISO();
  const createdAt = new Date().toISOString();
  const cleanSettings = { ...params.settings };
  delete cleanSettings.updatedAt;

  const accounts = cleanRecordsForBackup(params.accounts);
  const parties = cleanRecordsForBackup(params.parties);
  const products = cleanRecordsForBackup(params.products);
  const imeis = cleanRecordsForBackup(params.imeis);
  const invoices = cleanRecordsForBackup(params.invoices);
  const repairs = cleanRecordsForBackup(params.repairs);
  const installments = cleanRecordsForBackup(params.installments);
  const vouchers = cleanRecordsForBackup(params.vouchers);
  const shiftCloses = cleanRecordsForBackup(params.shiftCloses || []);
  const quotations = cleanRecordsForBackup(params.quotations || []);
  const auditLogs = cleanRecordsForBackup(params.auditLogs || []);
  const trashItems = cleanRecordsForBackup(params.trashItems || []);

  const counts = computeBackupCounts({
    accounts,
    parties,
    products,
    imeis,
    invoices,
    repairs,
    installments,
    vouchers,
    shiftCloses,
    quotations,
    auditLogs,
    trashItems,
  });

  const resolvedAppVersion: string =
    params.appVersion || params.settings.appVersion || DEFAULT_SETTINGS.appVersion || '2.46.0';

  let balanceChecksum = '';
  try {
    balanceChecksum = computeBalanceChecksum(
      accounts,
      parties,
      invoices,
      vouchers,
      { ...DEFAULT_SETTINGS, ...cleanSettings } as WorkspaceSettings
    );
  } catch {
    balanceChecksum = '';
  }

  const autoTextTemplates: Record<string, string> = {};
  if (cleanSettings.whatsappInvoiceTemplate) {
    autoTextTemplates.whatsappInvoiceTemplate = cleanSettings.whatsappInvoiceTemplate;
  }
  if (cleanSettings.whatsappVoucherTemplate) {
    autoTextTemplates.whatsappVoucherTemplate = cleanSettings.whatsappVoucherTemplate;
  }
  if (cleanSettings.whatsappDebtReminderTemplate) {
    autoTextTemplates.whatsappDebtReminderTemplate = cleanSettings.whatsappDebtReminderTemplate;
  }
  if (cleanSettings.autoSchedule?.smsMessageTemplate) {
    autoTextTemplates.smsMessageTemplate = cleanSettings.autoSchedule.smsMessageTemplate;
  }
  if (cleanSettings.autoSchedule?.autoTextStateJson) {
    autoTextTemplates.autoTextStateJson = cleanSettings.autoSchedule.autoTextStateJson;
  }

  const documentSequences: Record<string, number> = {
    invoiceSale: extractMaxTrailingNumber(
      invoices.filter((i) => i.invoiceType === 'sale').map((i) => ({ no: i.invoiceNo }))
    ),
    invoicePurchase: extractMaxTrailingNumber(
      invoices.filter((i) => i.invoiceType === 'purchase').map((i) => ({ no: i.invoiceNo }))
    ),
    invoiceSaleReturn: extractMaxTrailingNumber(
      invoices.filter((i) => i.invoiceType === 'sale_return').map((i) => ({ no: i.invoiceNo }))
    ),
    invoicePurchaseReturn: extractMaxTrailingNumber(
      invoices.filter((i) => i.invoiceType === 'purchase_return').map((i) => ({ no: i.invoiceNo }))
    ),
    voucherReceipt: extractMaxTrailingNumber(
      vouchers.filter((v) => v.voucherType === 'receipt').map((v) => ({ no: v.voucherNo }))
    ),
    voucherPayment: extractMaxTrailingNumber(
      vouchers.filter((v) => v.voucherType === 'payment').map((v) => ({ no: v.voucherNo }))
    ),
    voucherJournal: extractMaxTrailingNumber(
      vouchers.filter((v) => v.voucherType === 'journal').map((v) => ({ no: v.voucherNo }))
    ),
    repair: extractMaxTrailingNumber(repairs.map((r) => ({ no: r.ticketNo }))),
    installment: extractMaxTrailingNumber(installments.map((c) => ({ no: c.contractNo }))),
    quotation: extractMaxTrailingNumber(quotations.map((q) => ({ no: q.quotationNo }))),
  };

  const manifest: BackupManifestHeader = {
    appVersion: resolvedAppVersion,
    createdAt,
    recordCounts: counts,
    totalRecords: sumBackupCounts(counts),
    balanceChecksum,
    includesAllCollections: true,
  };

  return {
    schemaVersion: 2,
    manifest,
    exportedAt: createdAt,
    backupDate,
    googleEmail: params.googleEmail || '',
    platform: params.platform,
    deviceName: params.deviceName || '',
    appVersion: resolvedAppVersion,
    balanceChecksum,
    counts,
    settings: stripUndefinedDeep(cleanSettings),
    accounts,
    parties,
    products,
    imeis,
    invoices,
    repairs,
    installments,
    vouchers,
    shiftCloses,
    quotations,
    auditLogs,
    trashItems,
    autoTextTemplates,
    documentSequences,
  };
}

// ---------------------------------------------------------------------------
// 1. Local Device Daily Vault (Independent IndexedDB — survives offline & app cache clears)
// ---------------------------------------------------------------------------

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB غير مدعوم في هذا المتصفح'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        const store = idb.createObjectStore(IDB_STORE, { keyPath: 'id' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
        store.createIndex('backupDate', 'backupDate', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح خزنة النسخ المحلية'));
  });
}

export async function saveLocalBackupSnapshot(snapshot: LocalBackupSnapshot): Promise<void> {
  const idb = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(snapshot);
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => {
      idb.close();
      reject(tx.error || new Error('فشل حفظ النسخة المحلية'));
    };
  });
}

export async function listLocalBackupSnapshots(ownerId: string): Promise<LocalBackupSnapshot[]> {
  try {
    const idb = await openVaultDb();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const allRows = (req.result || []) as LocalBackupSnapshot[];
        const owned = allRows.filter((r) => !r.ownerId || r.ownerId === ownerId);
        const rows = owned.length > 0 ? owned : allRows;
        rows.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
        idb.close();
        resolve(rows);
      };
      req.onerror = () => {
        idb.close();
        reject(req.error);
      };
    });
  } catch {
    return [];
  }
}

export async function findRichestLocalBackupSnapshot(
  ownerId?: string
): Promise<LocalBackupSnapshot | null> {
  try {
    const idb = await openVaultDb();
    return await new Promise((resolve) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as LocalBackupSnapshot[];
        idb.close();
        if (rows.length === 0) {
          resolve(null);
          return;
        }
        // Sort newest first so among equal richness we pick the latest snapshot
        rows.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
        let best: LocalBackupSnapshot | null = null;
        let bestScore = 0;
        for (const row of rows) {
          const p = row?.payload;
          if (!p) continue;
          const userRecordScore =
            (p.products?.length || 0) * 10 +
            (p.parties?.length || 0) * 10 +
            (p.invoices?.length || 0) * 10 +
            (p.vouchers?.length || 0) * 10 +
            (p.repairs?.length || 0) * 10 +
            (p.imeis?.length || 0) * 5 +
            (p.installments?.length || 0) * 5;
          if (userRecordScore <= 0) continue;
          const ownerBonus = ownerId && row.ownerId === ownerId ? 5 : 0;
          const totalScore = userRecordScore + ownerBonus;
          if (totalScore > bestScore) {
            bestScore = totalScore;
            best = row;
          }
        }
        resolve(best);
      };
      req.onerror = () => {
        idb.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteLocalBackupSnapshot(id: string): Promise<void> {
  const idb = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(id);
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => {
      idb.close();
      reject(tx.error);
    };
  });
}

export async function markLocalBackupCloudSynced(
  id: string,
  cloudBackupId: string
): Promise<void> {
  const idb = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as LocalBackupSnapshot | undefined;
      if (existing) {
        existing.cloudSynced = true;
        existing.cloudBackupId = cloudBackupId;
        store.put(existing);
      }
    };
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => {
      idb.close();
      reject(tx.error);
    };
  });
}

export async function pruneLocalBackups(ownerId: string, retentionDays: number): Promise<void> {
  const safeKeep = Math.min(90, Math.max(7, Math.round(retentionDays || 30)));
  const all = await listLocalBackupSnapshots(ownerId);
  const autoDaily = all.filter((s) => s.triggerType === 'auto_daily');
  if (autoDaily.length <= safeKeep) return;
  const toRemove = autoDaily.slice(safeKeep);
  for (const snap of toRemove) {
    await deleteLocalBackupSnapshot(snap.id);
  }
}

// ---------------------------------------------------------------------------
// 2. Google Account Cloud Daily Vault (Firestore /backups/{id} + /sections/{sectionId})
// ---------------------------------------------------------------------------

type BackupCollectionKey =
  | 'accounts'
  | 'parties'
  | 'products'
  | 'imeis'
  | 'invoices'
  | 'repairs'
  | 'installments'
  | 'vouchers';

const BACKUP_COLLECTION_KEYS: BackupCollectionKey[] = [
  'accounts',
  'parties',
  'products',
  'imeis',
  'invoices',
  'repairs',
  'installments',
  'vouchers',
];

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    try {
      return new TextEncoder().encode(str).byteLength;
    } catch {
      // fall through
    }
  }
  return str.length * 2;
}

/**
 * Produces a compact settings map for the Firestore backup section so Batch 1
 * (manifest + settings) stays lightweight over HTTP long-polling on slow networks
 * and always well under Firestore's 1 MiB document limit. Full untrimmed settings
 * remain stored in Local IndexedDB, JSON export, Google Drive, and Relay backups.
 */
function compactSettingsForFirestore(
  rawSettings: Record<string, unknown>,
  minimal = false
): Record<string, unknown> {
  const base = stripUndefinedDeep({ ...(rawSettings || {}) }) as Record<string, unknown>;
  if (Array.isArray(base.exchangeRateHistory)) {
    base.exchangeRateHistory = minimal ? [] : base.exchangeRateHistory.slice(-20);
  }
  if (Array.isArray(base.appUpdates)) {
    base.appUpdates = minimal ? [] : base.appUpdates.slice(0, 10);
  }
  if (Array.isArray(base.syncedDevices)) {
    base.syncedDevices = minimal ? [] : base.syncedDevices.slice(0, 10);
  }
  if (minimal) {
    if (typeof base.companyLogo === 'string' && base.companyLogo.length > 0) {
      delete base.companyLogo;
    }
    if (base.autoSchedule && typeof base.autoSchedule === 'object') {
      const sched = { ...(base.autoSchedule as Record<string, unknown>) };
      delete sched.autoTextStateJson;
      base.autoSchedule = sched;
    }
    return base;
  }

  let approxBytes = 0;
  try {
    approxBytes = utf8ByteLength(JSON.stringify(base));
  } catch {
    approxBytes = 200 * 1024;
  }

  // First trim heavy cached auto-text state if settings exceed 100 KB UTF-8
  if (approxBytes > 100 * 1024 && base.autoSchedule && typeof base.autoSchedule === 'object') {
    const sched = { ...(base.autoSchedule as Record<string, unknown>) };
    if (typeof sched.autoTextStateJson === 'string' && utf8ByteLength(sched.autoTextStateJson) > 24 * 1024) {
      delete sched.autoTextStateJson;
      base.autoSchedule = sched;
      try {
        approxBytes = utf8ByteLength(JSON.stringify(base));
      } catch {
        // ignore
      }
    }
  }

  // Next trim oversized inline base64 logo if still above 110 KB UTF-8
  if (approxBytes > 110 * 1024 && typeof base.companyLogo === 'string' && utf8ByteLength(base.companyLogo) > 48 * 1024) {
    delete base.companyLogo;
  }

  return base;
}

export async function uploadCloudBackupSnapshot(params: {
  ownerId: string;
  payload: FullBackupPayload;
  triggerType: BackupTriggerType;
  platform: RuntimePlatform;
  deviceName?: string;
  googleEmail?: string;
  appVersion?: string;
  onProgress?: (info: {
    done: number;
    total: number;
    pct: number;
    batchIndex: number;
    totalBatches: number;
    label: string;
  }) => void;
}): Promise<CloudBackupManifest> {
  assertNotPhoneReadOnly();
  if (isFirestoreQuotaPaused() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    throw new Error('QUOTA_PAUSED');
  }
  // Ensure Firebase Auth has hydrated and Firestore network is enabled (Manual Sync mode calls disableNetwork)
  if (typeof auth.authStateReady === 'function') {
    try {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Non-blocking
    }
  }
  if (!auth.currentUser) {
    throw new Error('FIRESTORE_UNAUTHENTICATED');
  }
  if (auth.currentUser.emailVerified === false) {
    throw new Error('FIRESTORE_EMAIL_NOT_VERIFIED');
  }
  await enableFirestoreSync().catch(() => {});
  const backupDate = params.payload.backupDate || todayISO();
  const nowDate = new Date();
  const backupTime = formatSyncTimestamp(nowDate).slice(11, 19);
  const backupId =
    params.triggerType === 'auto_daily'
      ? `bkp_daily_${backupDate.replace(/-/g, '')}_${Math.random().toString(36).slice(2, 6)}`
      : makeId('bkp');

  interface SectionWrite {
    sectionId: string;
    data: Record<string, unknown>;
  }

  const sectionWrites: SectionWrite[] = [];
  const sectionKeys: string[] = [];

  // Always write compact settings section first so sectionKeys is guaranteed non-empty
  sectionKeys.push('settings');
  sectionWrites.push({
    sectionId: 'settings',
    data: {
      ownerId: params.ownerId,
      backupId,
      collectionName: 'settings',
      pageIndex: 0,
      settingsData: compactSettingsForFirestore(
        (params.payload.settings || {}) as unknown as Record<string, unknown>,
        false
      ),
      createdAt: serverTimestamp(),
    },
  });

  // Chunk each collection into pages of max 95 native Maps (strictly <= 100 in firestore.rules)
  // Keep <= 59 sections total (1 settings + up to 58 data sections) to respect firestore.rules sectionKeys.size() <= 60
  const MAX_FIRESTORE_SECTIONS = 59;
  for (const colKey of BACKUP_COLLECTION_KEYS) {
    const list = (params.payload[colKey] || []) as unknown[];
    if (list.length === 0) continue;

    let pageIndex = 0;
    for (let i = 0; i < list.length; i += MAX_RECORDS_PER_SECTION) {
      if (sectionKeys.length >= MAX_FIRESTORE_SECTIONS || pageIndex > 50) {
        throw new Error('FIRESTORE_BACKUP_LIMIT_EXCEEDED');
      }
      const chunk = list.slice(i, i + MAX_RECORDS_PER_SECTION).map((rec) => stripUndefinedDeep(rec));
      const sectionId = `${colKey}_${pageIndex}`;
      sectionKeys.push(sectionId);
      sectionWrites.push({
        sectionId,
        data: {
          ownerId: params.ownerId,
          backupId,
          collectionName: colKey,
          pageIndex,
          records: chunk,
          createdAt: serverTimestamp(),
        },
      });
      pageIndex += 1;
    }
  }

  const counts = params.payload.counts;
  const totalRecords = sumBackupCounts(counts);

  // Strictly match firestore.rules isValidBackupManifest hasOnly whitelist
  // (do NOT write storageSource/unifiedBackup to Firestore doc — those are client-side view flags)
  const manifestData = {
    ownerId: params.ownerId,
    backupDate: clampStr(backupDate, 32),
    backupTime: clampStr(backupTime, 32),
    triggerType: params.triggerType,
    platform: safePlatform(params.platform),
    deviceName: clampStr(params.deviceName, 80),
    googleEmail: clampStr(params.googleEmail, 120),
    appVersion: clampStr(params.appVersion || DEFAULT_SETTINGS.appVersion, 32),
    ...(params.payload.checksumSha256
      ? { checksumSha256: clampStr(params.payload.checksumSha256, 128) }
      : {}),
    integrityStatus: 'verified' as BackupIntegrityStatus,
    counts: {
      accounts: safeNonNeg(counts.accounts),
      parties: safeNonNeg(counts.parties),
      products: safeNonNeg(counts.products),
      imeis: safeNonNeg(counts.imeis),
      invoices: safeNonNeg(counts.invoices),
      repairs: safeNonNeg(counts.repairs),
      installments: safeNonNeg(counts.installments),
      vouchers: safeNonNeg(counts.vouchers),
    },
    sectionKeys,
    totalRecords,
    status: 'completed' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Write manifest IN THE FIRST BATCH so firestore.rules existsAfter(/backups/{backupId})
  // always passes even when a workspace spans multiple batches.
  // Keep Batch 1 strictly manifest + compact settings (1 section) and cap data batches at
  // ~95 KB UTF-8 (Arabic is 2 bytes/char!) so HTTP long-polling commits reliably on slow networks.
  const MAX_SECTIONS_PER_BATCH = 2;
  const MAX_BATCH_BYTES = 95 * 1024;
  const totalSections = Math.max(1, sectionWrites.length);
  const sectionSizes = sectionWrites.map((sw) => {
    try {
      return utf8ByteLength(JSON.stringify(sw.data));
    } catch {
      return 64 * 1024;
    }
  });
  const sectionBatches: Array<Array<{ sw: SectionWrite; size: number }>> = [];
  for (let i = 0; i < sectionWrites.length; i += 1) {
    const sw = sectionWrites[i];
    const size = sectionSizes[i];
    const current = sectionBatches[sectionBatches.length - 1];
    const currentBytes = current ? current.reduce((sum, item) => sum + item.size, 0) : 0;
    const isFirstBatch = sectionBatches.length === 1;
    // Keep Batch 1 strictly manifest + settings so existsAfter() anchor commits cleanly and fast.
    const batchCap = isFirstBatch ? 1 : MAX_SECTIONS_PER_BATCH;
    if (!current || current.length >= batchCap || (current.length > 0 && currentBytes + size > MAX_BATCH_BYTES)) {
      sectionBatches.push([{ sw, size }]);
    } else {
      current.push({ sw, size });
    }
  }
  const totalBatches = Math.max(1, sectionBatches.length);

  const commitBatchWithRetry = async (
    buildBatch: () => ReturnType<typeof writeBatch>,
    batchNo: number,
    timeoutMs = 35_000,
    maxAttempts = 2
  ) => {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const batch = buildBatch();
        await Promise.race([
          batch.commit(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`FIRESTORE_BATCH_TIMEOUT_${batchNo}`)),
              timeoutMs
            );
          }),
        ]);
        return;
      } catch (err) {
        lastErr = err;
        const isTimeout =
          err instanceof Error && /^FIRESTORE_BATCH_TIMEOUT_/.test(err.message);
        if (!isTimeout || isQuotaExceededError(err) || attempt >= maxAttempts) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    }
    throw lastErr;
  };

  try {
    if (sectionWrites.length === 0) {
      params.onProgress?.({
        done: 0,
        total: 1,
        pct: 10,
        batchIndex: 1,
        totalBatches: 1,
        label: 'جارٍ رفع ترويسة النسخة إلى حساب جوجل (Firestore)...',
      });
      await commitBatchWithRetry(() => {
        const batch = writeBatch(db);
        batch.set(doc(db, 'backups', backupId), manifestData);
        return batch;
      }, 1, 35_000, 3);
      params.onProgress?.({
        done: 1,
        total: 1,
        pct: 100,
        batchIndex: 1,
        totalBatches: 1,
        label: 'تم رفع النسخة إلى حساب جوجل (Firestore) ✓',
      });
    } else {
      let committedCount = 0;
      for (let bIdx = 0; bIdx < sectionBatches.length; bIdx += 1) {
        const batchIndex = bIdx + 1;
        const slice = sectionBatches[bIdx].map((item) => item.sw);
        const includeManifest = bIdx === 0;
        params.onProgress?.({
          done: committedCount,
          total: totalSections,
          pct: Math.round((committedCount / totalSections) * 100),
          batchIndex,
          totalBatches,
          label: `جارٍ رفع الدفعة ${batchIndex} من ${totalBatches} (${committedCount}/${totalSections} قسم)...`,
        });
        try {
          await commitBatchWithRetry(
            () => {
              const batch = writeBatch(db);
              if (includeManifest) {
                batch.set(doc(db, 'backups', backupId), manifestData);
              }
              for (const sw of slice) {
                batch.set(doc(db, 'backups', backupId, 'sections', sw.sectionId), sw.data);
              }
              return batch;
            },
            batchIndex,
            35_000,
            slice.length > 1 ? 1 : 2
          );
          committedCount += slice.length;
        } catch (batchErr) {
          const isTimeout =
            batchErr instanceof Error && /^FIRESTORE_BATCH_TIMEOUT_/.test(batchErr.message);
          if (isTimeout && !isQuotaExceededError(batchErr) && includeManifest && slice.length === 1 && slice[0].sectionId === 'settings') {
            // Retry Batch 1 with ultra-minimal core settings (strips logo & cached history) so slow links succeed
            params.onProgress?.({
              done: committedCount,
              total: totalSections,
              pct: Math.round((committedCount / totalSections) * 100),
              batchIndex,
              totalBatches,
              label: 'إعادة المحاولة بضغط إعدادات الدفعة الأولى لتجاوز بطء الاتصال...',
            });
            const minimalSettingsData = {
              ownerId: params.ownerId,
              backupId,
              collectionName: 'settings',
              pageIndex: 0,
              settingsData: compactSettingsForFirestore(
                (params.payload.settings || {}) as unknown as Record<string, unknown>,
                true
              ),
              createdAt: serverTimestamp(),
            };
            await commitBatchWithRetry(
              () => {
                const batch = writeBatch(db);
                batch.set(doc(db, 'backups', backupId), manifestData);
                batch.set(doc(db, 'backups', backupId, 'sections', 'settings'), minimalSettingsData);
                return batch;
              },
              batchIndex,
              45_000,
              2
            );
            committedCount += 1;
          } else if (!isTimeout || isQuotaExceededError(batchErr) || slice.length <= 1) {
            throw batchErr;
          } else {
            // Automatic per-section split fallback so a slow network finishes reliably instead of timing out
            for (let sIdx = 0; sIdx < slice.length; sIdx += 1) {
              const sw = slice[sIdx];
              const includeManifestHere = includeManifest && sIdx === 0;
              params.onProgress?.({
                done: committedCount,
                total: totalSections,
                pct: Math.round((committedCount / totalSections) * 100),
                batchIndex,
                totalBatches,
                label: `جارٍ رفع القسم ${committedCount + 1}/${totalSections} منفرداً لضمان الاستقرار...`,
              });
              await commitBatchWithRetry(
                () => {
                  const batch = writeBatch(db);
                  if (includeManifestHere) {
                    batch.set(doc(db, 'backups', backupId), manifestData);
                  }
                  batch.set(doc(db, 'backups', backupId, 'sections', sw.sectionId), sw.data);
                  return batch;
                },
                batchIndex,
                50_000,
                2
              );
              committedCount += 1;
            }
          }
        }
        params.onProgress?.({
          done: committedCount,
          total: totalSections,
          pct: Math.round((committedCount / totalSections) * 100),
          batchIndex,
          totalBatches,
          label:
            batchIndex < totalBatches
              ? `تم رفع الدفعة ${batchIndex} من ${totalBatches} (${committedCount}/${totalSections} قسم)`
              : `تم رفع جميع الأقسام (${committedCount}/${totalSections} قسم) إلى حساب جوجل ✓`,
        });
      }
    }
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaPaused();
    }
    throw err;
  }

  return {
    id: backupId,
    ...manifestData,
    storageSource: 'firestore' as const,
    unifiedBackup: true,
  };
}

export async function fetchCloudBackupPayload(
  manifest: CloudBackupManifest
): Promise<FullBackupPayload> {
  // Unified Relay fallback: works instantaneously even when Firestore quota is paused or offline!
  if (manifest.storageSource === 'relay' || manifest.id.startsWith('rlbkp_')) {
    const relayPayload = await fetchUnifiedBackupFromRelay(manifest.ownerId, manifest.id);
    if (relayPayload) {
      return relayPayload as unknown as FullBackupPayload;
    }
    throw new Error('تعذر تنزيل النسخة الموحدة من خادم المزامنة — تأكد من اتصال الإنترنت.');
  }

  const sectionsCol = collection(db, 'backups', manifest.id, 'sections');
  const sectionsQuery = query(sectionsCol, where('ownerId', '==', manifest.ownerId));
  let snap;
  try {
    if (isFirestoreQuotaPaused()) {
      const relayPayload = await fetchUnifiedBackupFromRelay(manifest.ownerId, manifest.id);
      if (relayPayload) {
        return relayPayload as unknown as FullBackupPayload;
      }
      snap = await getDocsFromCache(sectionsCol);
    } else {
      snap = await getDocs(sectionsQuery);
    }
  } catch {
    const relayPayload = await fetchUnifiedBackupFromRelay(manifest.ownerId, manifest.id);
    if (relayPayload) {
      return relayPayload as unknown as FullBackupPayload;
    }
    snap = await getDocsFromCache(sectionsCol);
  }

  const buckets: Record<BackupCollectionKey, unknown[]> = {
    accounts: [],
    parties: [],
    products: [],
    imeis: [],
    invoices: [],
    repairs: [],
    installments: [],
    vouchers: [],
  };
  let settingsData: Partial<WorkspaceSettings> | null = null;

  const docsSorted = snap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .sort((a, b) => Number(a.pageIndex || 0) - Number(b.pageIndex || 0));

  for (const data of docsSorted) {
    const colName = String(data.collectionName || '');
    if (colName === 'settings' && data.settingsData && typeof data.settingsData === 'object') {
      settingsData = data.settingsData as Partial<WorkspaceSettings>;
    } else if (colName in buckets && Array.isArray(data.records)) {
      buckets[colName as BackupCollectionKey].push(...data.records);
    }
  }

  return {
    schemaVersion: 1,
    exportedAt: `${manifest.backupDate}T${manifest.backupTime || '00:00:00'}`,
    backupDate: manifest.backupDate,
    googleEmail: manifest.googleEmail || '',
    platform: manifest.platform,
    deviceName: manifest.deviceName || '',
    appVersion: manifest.appVersion || DEFAULT_SETTINGS.appVersion,
    ...(manifest.checksumSha256 ? { checksumSha256: manifest.checksumSha256 } : {}),
    counts: computeBackupCounts(buckets),
    settings: settingsData,
    accounts: buckets.accounts as Account[],
    parties: buckets.parties as Party[],
    products: buckets.products as Product[],
    imeis: buckets.imeis as ImeiRecord[],
    invoices: buckets.invoices as Invoice[],
    repairs: buckets.repairs as RepairCard[],
    installments: buckets.installments as InstallmentContract[],
    vouchers: buckets.vouchers as Voucher[],
  };
}

export async function deleteCloudBackupSnapshot(manifest: CloudBackupManifest): Promise<void> {
  assertNotPhoneReadOnly();
  if (isFirestoreQuotaPaused() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    throw new Error('العمل حالياً في الوضع المحلي — تعذر حذف النسخة السحابية بدون اتصال أو حصة متاحة.');
  }
  const sectionsQuery = query(
    collection(db, 'backups', manifest.id, 'sections'),
    where('ownerId', '==', manifest.ownerId)
  );
  const snap = await getDocs(sectionsQuery);

  const batch = writeBatch(db);
  for (const d of snap.docs) {
    batch.delete(d.ref);
  }
  batch.delete(doc(db, 'backups', manifest.id));
  try {
    await batch.commit();
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreQuotaPaused();
    }
    throw err;
  }
}

export async function pruneCloudBackups(
  manifests: CloudBackupManifest[],
  retentionDays: number
): Promise<void> {
  if (isPhoneReadOnlyMode()) return;
  const safeKeep = Math.min(90, Math.max(7, Math.round(retentionDays || 30)));
  const autoDaily = manifests
    .filter((m) => m.triggerType === 'auto_daily')
    .sort((a, b) => `${b.backupDate} ${b.backupTime}`.localeCompare(`${a.backupDate} ${a.backupTime}`));

  if (autoDaily.length <= safeKeep) return;
  const toDelete = autoDaily.slice(safeKeep);
  for (const m of toDelete) {
    try {
      await deleteCloudBackupSnapshot(m);
    } catch {
      // Ignore transient prune errors
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Export / Import .amh-backup.json File (for USB / PC / External Storage)
// ---------------------------------------------------------------------------

export function downloadBackupAsJsonFile(
  payload: FullBackupPayload,
  tag = ''
): 'native' | 'share' | 'download' {
  const suffix = tag ? `-${tag}` : '';
  const safeDate = String(payload?.backupDate || todayISO()).replace(/[^0-9-]/g, '') || todayISO();
  const filename = `AMH-Backup-${safeDate}${suffix}.amh-backup.json`;
  const cleanPayload = stripUndefinedDeep(payload);
  const json = JSON.stringify(cleanPayload, null, 2);
  return triggerSafeBrowserDownload(filename, json, 'application/json');
}

/**
 * Exports a compact gzip-compressed daily local backup (`.json.gz`, ~0.8–1.2MB for 3,000+ docs)
 * using the browser's built-in CompressionStream API — ideal for syncing via Google Drive folder `محاسب AMH`.
 */
export async function downloadBackupAsGzipJsonFile(
  payload: FullBackupPayload,
  tag = 'daily'
): Promise<{ method: 'native' | 'share' | 'download'; rawBytes: number; compressedBytes: number }> {
  const suffix = tag ? `-${tag}` : '';
  const safeDate = String(payload?.backupDate || todayISO()).replace(/[^0-9-]/g, '') || todayISO();
  const cleanPayload = stripUndefinedDeep(payload);
  const json = JSON.stringify(cleanPayload);
  const rawBytes = new TextEncoder().encode(json).byteLength;

  if (typeof CompressionStream !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
      const gzBlob = await new Response(stream).blob();
      const filename = `AMH-Backup-${safeDate}${suffix}.amh-backup.json.gz`;
      const method = triggerSafeBrowserDownload(filename, gzBlob, 'application/gzip');
      return { method, rawBytes, compressedBytes: gzBlob.size };
    } catch {
      // Fall back to fflate / JSON
    }
  }
  try {
    const gzBytes = gzipSync(strToU8(json), { level: 6 });
    const gzBlob = new Blob([gzBytes], { type: 'application/gzip' });
    const filename = `AMH-Backup-${safeDate}${suffix}.amh-backup.json.gz`;
    const method = triggerSafeBrowserDownload(filename, gzBlob, 'application/gzip');
    return { method, rawBytes, compressedBytes: gzBlob.size };
  } catch {
    // Fall back to standard JSON file
  }
  const fallbackName = `AMH-Backup-${safeDate}${suffix}.amh-backup.json`;
  const method = triggerSafeBrowserDownload(fallbackName, json, 'application/json');
  return { method, rawBytes, compressedBytes: rawBytes };
}

export async function shareBackupAsJsonFile(
  payload: FullBackupPayload,
  tag = ''
): Promise<'shared' | 'downloaded'> {
  const suffix = tag ? `-${tag}` : '';
  const safeDate = String(payload?.backupDate || todayISO()).replace(/[^0-9-]/g, '') || todayISO();
  const filename = `AMH-Backup-${safeDate}${suffix}.amh-backup.json`;
  const cleanPayload = stripUndefinedDeep(payload);
  const json = JSON.stringify(cleanPayload, null, 2);

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([json], filename, { type: 'application/json' });
      const navShare = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (!navShare.canShare || navShare.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: filename,
          text: `نسخة احتياطية كاملة لنظام AMH للمحاسبة (${safeDate})`,
        });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }
  triggerSafeBrowserDownload(filename, json, 'application/json');
  return 'downloaded';
}

/**
 * Exports a comprehensive, organized, multi-sheet RTL Arabic Excel (.xlsx) workbook
 * containing every business section so the user has an off-site human-readable archive
 * outside Google Cloud (PC / USB / Google Drive).
 */
export async function downloadBackupAsExcelFile(
  payload: FullBackupPayload,
  tag = ''
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const settings: WorkspaceSettings = {
    ...DEFAULT_SETTINGS,
    ...(payload.settings || {}),
    ownerId: payload.settings?.ownerId || '',
  };
  const baseCur = settings.baseCurrency || 'YER';
  const rates = getEffectiveRates(settings);

  const appendRtlSheet = (sheetName: string, rows: Record<string, string | number>[]) => {
    const safeRows =
      rows.length > 0 ? rows : [{ ملاحظة: 'لا توجد سجلات مسجلة في هذا القسم حالياً' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    const headers = Object.keys(safeRows[0]);
    ws['!cols'] = headers.map((h) => {
      const maxCell = safeRows.reduce((max, r) => {
        const len = String(r[h] ?? '').length;
        return len > max ? len : max;
      }, h.length);
      return { wch: Math.min(44, Math.max(12, maxCell + 4)) };
    });
    (ws as Record<string, unknown>)['!views'] = [{ rightToLeft: true }];
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  };

  const customers = payload.parties.filter((p) => p.partyType !== 'supplier');
  const suppliers = payload.parties.filter((p) => p.partyType !== 'customer');
  const totalReceivables = Number(
    customers.reduce((s, p) => s + Math.max(0, safeNum(p.balance)), 0).toFixed(2)
  );
  const totalPayables = Number(
    suppliers.reduce((s, p) => s + Math.max(0, -safeNum(p.balance)), 0).toFixed(2)
  );
  const totalStockCost = Number(
    payload.products
      .reduce((s, p) => s + Math.max(0, safeNum(p.stockQty)) * safeNum(p.costPrice), 0)
      .toFixed(2)
  );
  const totalStockRetail = Number(
    payload.products
      .reduce((s, p) => s + Math.max(0, safeNum(p.stockQty)) * safeNum(p.retailPrice), 0)
      .toFixed(2)
  );

  // 1. Summary Sheet
  appendRtlSheet('ملخص النسخة', [
    { البند: 'اسم النشاط / المنشأة', القيمة: settings.companyName || 'AMH للمحاسبة' },
    { البند: 'تاريخ النسخة الاحتياطية', القيمة: payload.backupDate || todayISO() },
    { البند: 'وقت الإنشاء', القيمة: payload.exportedAt || '' },
    { البند: 'العملة الأساسية', القيمة: baseCur },
    {
      البند: 'أسعار الصرف المعتمدة',
      القيمة: `الدولار (USD): ${rates.USD} | السعودي (SAR): ${rates.SAR} | اليمني (YER): ${rates.YER}`,
    },
    { البند: 'عدد العملاء', القيمة: customers.length },
    { البند: 'عدد الموردين', القيمة: suppliers.length },
    { البند: 'إجمالي ديون العملاء (بالعملة الأساسية)', القيمة: totalReceivables },
    { البند: 'إجمالي مستحقات الموردين (بالعملة الأساسية)', القيمة: totalPayables },
    { البند: 'عدد أصناف المخزون', القيمة: payload.products.length },
    { البند: 'إجمالي قيمة المخزون بالتكلفة', القيمة: totalStockCost },
    { البند: 'إجمالي قيمة المخزون بسعر البيع', القيمة: totalStockRetail },
    { البند: 'عدد أرقام IMEI المسجلة', القيمة: payload.imeis.length },
    { البند: 'عدد الفواتير', القيمة: payload.invoices.length },
    { البند: 'عدد بطاقات الصيانة', القيمة: payload.repairs.length },
    { البند: 'عدد عقود الأقساط', القيمة: payload.installments.length },
    { البند: 'عدد السندات والقيود', القيمة: payload.vouchers.length },
    { البند: 'عدد حسابات الدليل المحاسبي', القيمة: payload.accounts.length },
  ]);

  // 2. Customers Sheet
  const mapPartyRow = (p: Party) => ({
    الاسم: p.name || '',
    النوع: p.partyType === 'both' ? 'عميل ومورد' : p.partyType === 'supplier' ? 'مورد' : 'عميل',
    التصنيف: p.category || '',
    'رقم الهاتف': p.phone || '',
    'البريد الإلكتروني': p.email || '',
    العنوان: p.address || '',
    'فئة السعر': PRICE_TIER_LABELS[p.priceTier] || p.priceTier || '',
    [`الرصيد الحالي (${baseCur})`]: safeNum(p.balance),
    'افتتاحي يمني (YER)': safeNum(p.openingBalances?.YER),
    'افتتاحي سعودي (SAR)': safeNum(p.openingBalances?.SAR),
    'افتتاحي دولار (USD)': safeNum(p.openingBalances?.USD),
    'الحد الائتماني': safeNum(p.creditLimit),
    'سقف يمني (YER)': safeNum(p.creditLimits?.YER),
    'سقف سعودي (SAR)': safeNum(p.creditLimits?.SAR),
    'سقف دولار (USD)': safeNum(p.creditLimits?.USD),
    'نقاط الولاء': safeNum(p.loyaltyPoints),
    'التذكير التلقائي': p.debtReminderEnabled ? 'مفعّل' : 'متوقف',
    'موعد المتابعة القادم': p.nextReminderDate || '',
    ملاحظات: p.notes || '',
  });
  appendRtlSheet('العملاء', customers.map(mapPartyRow));

  // 3. Suppliers Sheet
  appendRtlSheet('الموردون', suppliers.map(mapPartyRow));

  // 4. Inventory Sheet
  appendRtlSheet(
    'المخزون',
    payload.products.map((p) => ({
      'رمز الصنف (SKU)': p.sku || '',
      الباركود: p.barcode || '',
      'اسم الصنف': p.name || '',
      التصنيف: CATEGORY_LABELS[p.category] || p.category || '',
      الماركة: p.brand || '',
      المخزن: WAREHOUSE_LABELS[p.warehouse] || p.warehouse || '',
      الوحدة: p.unit || 'قطعة',
      'الكمية المتوفرة': safeNum(p.stockQty),
      'الحد الأدنى': safeNum(p.minStock),
      'سعر التكلفة': safeNum(p.costPrice),
      'سعر التجزئة': safeNum(p.retailPrice),
      'نصف الجملة': safeNum(p.semiWholesalePrice),
      'سعر الجملة': safeNum(p.wholesalePrice),
      'إجمالي قيمة التكلفة': Number((Math.max(0, safeNum(p.stockQty)) * safeNum(p.costPrice)).toFixed(2)),
      'إجمالي قيمة البيع': Number((Math.max(0, safeNum(p.stockQty)) * safeNum(p.retailPrice)).toFixed(2)),
      'يتطلب IMEI': p.requiresImei ? 'نعم' : 'لا',
      'الضمان (شهر)': safeNum(p.warrantyMonths),
      المورد: p.supplierName || '',
    }))
  );

  // 5. IMEI Sheet
  appendRtlSheet(
    'أرقام IMEI',
    payload.imeis.map((r) => ({
      'IMEI الأساسي': r.imei || '',
      'IMEI 2': r.imei2 || '',
      الصنف: r.productName || '',
      الماركة: r.brand || '',
      اللون: r.color || '',
      السعة: r.storage || '',
      الحالة: IMEI_STATUS_LABELS[r.status] || r.status || '',
      المورد: r.supplierName || '',
      'فاتورة الشراء': r.purchaseInvoiceNo || '',
      'تاريخ الشراء': r.purchaseDate || '',
      'سعر الشراء': safeNum(r.purchasePrice),
      العميل: r.customerName || '',
      'فاتورة البيع': r.saleInvoiceNo || '',
      'تاريخ البيع': r.saleDate || '',
      'سعر البيع': safeNum(r.salePrice),
      'نهاية الضمان': r.warrantyExpiry || '',
      ملاحظات: r.notes || '',
    }))
  );

  // 6. Invoices Sheet
  appendRtlSheet(
    'الفواتير',
    payload.invoices.map((inv) => ({
      'رقم الفاتورة': inv.invoiceNo || '',
      التاريخ: inv.date || '',
      النوع: INVOICE_TYPE_LABELS[inv.invoiceType] || inv.invoiceType || '',
      'طريقة الدفع': PAYMENT_METHOD_LABELS[inv.paymentMethod] || inv.paymentMethod || '',
      'العميل / المورد': inv.partyName || '',
      الهاتف: inv.partyPhone || '',
      المخزن: WAREHOUSE_LABELS[inv.warehouse] || inv.warehouse || '',
      الصندوق: inv.cashbox ? CASHBOX_LABELS[inv.cashbox] || inv.cashbox : '',
      العملة: inv.currency || baseCur,
      'سعر الصرف': safeNum(inv.exchangeRate, 1),
      'المجموع الفرعي': safeNum(inv.subtotal),
      الخصم: safeNum(inv.discount),
      الضريبة: safeNum(inv.tax),
      الإجمالي: safeNum(inv.total),
      المدفوع: safeNum(inv.paidAmount),
      المتبقي: safeNum(inv.remainingAmount),
      الحالة: inv.status === 'posted' ? 'مرحّلة' : inv.status === 'cancelled' ? 'ملغاة' : 'مسودة',
      'عدد الأصناف': Array.isArray(inv.items) ? inv.items.length : 0,
      'تفاصيل الأصناف': (inv.items || [])
        .map((it) => `${it.name} (${it.qty}×${it.unitPrice})`)
        .join(' | '),
      المستخدم: inv.recordedBy || '',
      ملاحظات: inv.notes || '',
    }))
  );

  // 7. Repair Cards Sheet
  appendRtlSheet(
    'بطاقات الصيانة',
    payload.repairs.map((r) => ({
      'رقم البطاقة': r.ticketNo || '',
      'نوع البطاقة': REPAIR_CARD_TYPE_LABELS[r.cardType] || r.cardType || '',
      الحالة: REPAIR_STATUS_LABELS[r.status] || r.status || '',
      العميل: r.customerName || '',
      الهاتف: r.customerPhone || '',
      الماركة: r.deviceBrand || '',
      الموديل: r.deviceModel || '',
      IMEI: r.imei || '',
      'العطل / الخدمة': r.reportedFault || '',
      'التشخيص الفني': r.technicalDiagnosis || '',
      الفني: r.technicianName || '',
      'تكلفة القطع': safeNum(r.partsCost),
      'أجور الصيانة': safeNum(r.laborCost),
      الإجمالي: safeNum(r.totalCost),
      'المدفوع / العربون': safeNum(r.advancePaid),
      المتبقي: safeNum(r.remainingAmount),
      العملة: r.currency || 'YER',
      'سعر الصرف': r.exchangeRate || 1,
      'الضمان (يوم)': safeNum(r.warrantyDays),
      'تاريخ التسليم المتوقع': r.expectedDeliveryDate || '',
      'تاريخ التسليم الفعلي': r.deliveredAt || '',
      'القطع المستبدلة': (r.partsUsed || [])
        .map((p) => `${p.name} (${p.qty}×${p.price})`)
        .join(' | '),
      المستخدم: r.recordedBy || '',
      ملاحظات: r.notes || '',
    }))
  );

  // 8. Installments Sheet
  appendRtlSheet(
    'عقود الأقساط',
    payload.installments.map((c) => ({
      'رقم العقد': c.contractNo || '',
      'رقم الفاتورة': c.invoiceNo || '',
      العميل: c.customerName || '',
      'هاتف العميل': c.customerPhone || '',
      الكفيل: c.guarantorName || '',
      'هاتف الكفيل': c.guarantorPhone || '',
      الجهاز: c.deviceName || '',
      IMEI: c.imei || '',
      'إجمالي السعر': safeNum(c.totalPrice),
      'الدفعة المقدمة': safeNum(c.downPayment),
      'المبلغ المموّل': safeNum(c.financedAmount),
      'عدد الأشهر': safeNum(c.monthsCount),
      'القسط الشهري': safeNum(c.monthlyAmount),
      'إجمالي المدفوع': safeNum(c.paidTotal),
      المتبقي: safeNum(c.remainingTotal),
      'تاريخ الاستحقاق القادم': c.nextDueDate || '',
      الحالة: c.status === 'completed' ? 'مكتمل' : c.status === 'overdue' ? 'متأخر' : 'نشط',
    }))
  );

  // 9. Vouchers Sheet
  appendRtlSheet(
    'السندات',
    payload.vouchers.map((v) => ({
      'رقم السند': v.voucherNo || '',
      التاريخ: v.date || '',
      النوع: VOUCHER_TYPE_LABELS[v.voucherType] || v.voucherType || '',
      المصدر: v.sourceModule || '',
      المرجع: v.sourceRef || '',
      الصندوق: CASHBOX_LABELS[v.cashbox] || v.cashbox || '',
      'الطرف / الحساب': v.partyName || '',
      الهاتف: v.partyPhone || '',
      العملة: v.currency || baseCur,
      المبلغ: safeNum(v.totalAmount),
      الحالة: v.status === 'reversed' ? 'معكوس' : 'مرحّل',
      البيان: v.description || '',
      'أطراف القيد المحاسبي': (v.lines || [])
        .map(
          (l) =>
            `[${l.accountCode}] ${l.accountName}: ${
              safeNum(l.debit) > 0 ? `مدين ${safeNum(l.debit)}` : `دائن ${safeNum(l.credit)}`
            }`
        )
        .join(' | '),
      المستخدم: v.recordedBy || '',
    }))
  );

  // 10. Chart of Accounts Sheet
  appendRtlSheet(
    'دليل الحسابات',
    payload.accounts
      .slice()
      .sort((a, b) => (a.code || '').localeCompare(b.code || ''))
      .map((a) => ({
        'رمز الحساب': a.code || '',
        'اسم الحساب': a.name || '',
        'الحساب الأب': a.parentCode || '',
        التصنيف: ACCOUNT_TYPE_LABELS[a.type] || a.type || '',
        'نوع الحساب': a.isGroup ? 'حساب رئيسي (تجميعي)' : 'حساب فرعي (حركي)',
        العملة: a.currency || baseCur,
        [`الرصيد الحالي (${baseCur})`]: safeNum(a.balance),
        'افتتاحي يمني (YER)': safeNum(a.openingBalances?.YER),
        'افتتاحي سعودي (SAR)': safeNum(a.openingBalances?.SAR),
        'افتتاحي دولار (USD)': safeNum(a.openingBalances?.USD),
      }))
  );

  // 11. Account Statements Sheet (Unmixed Multi-Currency Summary per Party)
  const statementRows: Record<string, string | number>[] = [];
  for (const party of payload.parties) {
    const stmt = computePartyMultiCurrencyStatement(
      party,
      payload.invoices,
      payload.vouchers,
      settings
    );
    const activeSummaries = stmt.currencySummaries.filter(
      (s) =>
        s.movementsCount > 0 ||
        Math.abs(s.openingBalance) > 0.009 ||
        Math.abs(s.closingBalance) > 0.009
    );
    const rowsToEmit = activeSummaries.length > 0 ? activeSummaries : [stmt.primarySummary];
    for (const s of rowsToEmit) {
      statementRows.push({
        'اسم الطرف': party.name || '',
        النوع:
          party.partyType === 'both'
            ? 'عميل ومورد'
            : party.partyType === 'supplier'
            ? 'مورد'
            : 'عميل',
        الهاتف: party.phone || '',
        العملة: s.currency,
        'الرصيد الافتتاحي': safeNum(s.openingBalance),
        'إجمالي المدين (عليه)': safeNum(s.totalDebit),
        'إجمالي الدائن (له)': safeNum(s.totalCredit),
        'الرصيد الختامي': safeNum(s.closingBalance),
        'اتجاه الرصيد':
          s.closingBalance > 0.009
            ? 'عليه (مدين)'
            : s.closingBalance < -0.009
            ? 'له (دائن)'
            : 'متزن (صفر)',
        'عدد الحركات': safeNum(s.movementsCount),
      });
    }
  }
  appendRtlSheet('كشوفات الحساب', statementRows);

  const suffix = tag ? `-${tag}` : '';
  const safeDate = String(payload?.backupDate || todayISO()).replace(/[^0-9-]/g, '') || todayISO();
  const filename = `AMH-Backup-${safeDate}${suffix}.xlsx`;
  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([wbout], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerSafeBrowserDownload(
    filename,
    blob,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export async function parseImportedBackupFile(file: File): Promise<FullBackupPayload> {
  let text = '';
  const buf = await file.arrayBuffer();
  const rawBytes = new Uint8Array(buf);
  const hasGzipMagic = rawBytes.byteLength >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
  const isGzip =
    hasGzipMagic ||
    /\.gz$/i.test(file.name || '') ||
    (file.type || '').toLowerCase().includes('gzip');
  if (isGzip) {
    let decompressed = false;
    if (typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('gzip');
        const writer = ds.writable.getWriter();
        await writer.write(rawBytes);
        await writer.close();
        text = await new Response(ds.readable).text();
        decompressed = true;
      } catch {
        // Fallback to fflate below (handles Android System WebView quirks)
      }
    }
    if (!decompressed) {
      try {
        text = strFromU8(gunzipSync(rawBytes));
        decompressed = true;
      } catch {
        if (!hasGzipMagic) {
          // Some Bluetooth/WhatsApp apps rename plain JSON with .gz or mime gzip
          text = new TextDecoder('utf-8').decode(rawBytes);
          decompressed = true;
        }
      }
    }
    if (!decompressed) {
      throw new Error('ملف النسخة المضغوطة (.json.gz) تالف أو غير صالح.');
    }
  } else {
    text = new TextDecoder('utf-8').decode(rawBytes);
  }
  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('ملف النسخة الاحتياطية تالف أو ليس بصيغة JSON صالحة.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('بنية ملف النسخة الاحتياطية غير صالحة.');
  }

  const obj = parsed as Record<string, unknown>;
  const accounts = Array.isArray(obj.accounts) ? (obj.accounts as Account[]) : [];
  const parties = Array.isArray(obj.parties) ? (obj.parties as Party[]) : [];
  const products = Array.isArray(obj.products) ? (obj.products as Product[]) : [];
  const imeis = Array.isArray(obj.imeis) ? (obj.imeis as ImeiRecord[]) : [];
  const invoices = Array.isArray(obj.invoices) ? (obj.invoices as Invoice[]) : [];
  const repairs = Array.isArray(obj.repairs) ? (obj.repairs as RepairCard[]) : [];
  const installments = Array.isArray(obj.installments)
    ? (obj.installments as InstallmentContract[])
    : [];
  const vouchers = Array.isArray(obj.vouchers) ? (obj.vouchers as Voucher[]) : [];
  const shiftCloses = Array.isArray(obj.shiftCloses) ? (obj.shiftCloses as ShiftCloseRecord[]) : undefined;
  const quotations = Array.isArray(obj.quotations) ? (obj.quotations as Quotation[]) : undefined;
  const auditLogs = Array.isArray(obj.auditLogs) ? (obj.auditLogs as AuditLogEntry[]) : undefined;
  const trashItems = Array.isArray(obj.trashItems) ? (obj.trashItems as TrashItem[]) : undefined;
  const settings =
    obj.settings && typeof obj.settings === 'object'
      ? (obj.settings as Partial<WorkspaceSettings>)
      : null;

  const counts = computeBackupCounts({
    accounts,
    parties,
    products,
    imeis,
    invoices,
    repairs,
    installments,
    vouchers,
    ...(shiftCloses ? { shiftCloses } : {}),
    ...(quotations ? { quotations } : {}),
    ...(auditLogs ? { auditLogs } : {}),
    ...(trashItems ? { trashItems } : {}),
  });

  if (sumBackupCounts(counts) === 0 && !settings) {
    throw new Error('الملف لا يحتوي على أي بيانات AMH للمحاسبة.');
  }

  return {
    schemaVersion: Number(obj.schemaVersion) || 1,
    ...(obj.manifest && typeof obj.manifest === 'object'
      ? { manifest: obj.manifest as BackupManifestHeader }
      : {}),
    exportedAt: clampStr(obj.exportedAt || new Date().toISOString(), 40),
    backupDate: clampStr(obj.backupDate || todayISO(), 32),
    googleEmail: clampStr(obj.googleEmail, 120),
    platform: safePlatform(obj.platform),
    deviceName: clampStr(obj.deviceName, 80),
    appVersion: clampStr(obj.appVersion || DEFAULT_SETTINGS.appVersion, 32),
    ...(typeof obj.checksumSha256 === 'string' && obj.checksumSha256
      ? { checksumSha256: obj.checksumSha256 }
      : {}),
    ...(typeof obj.balanceChecksum === 'string' && obj.balanceChecksum
      ? { balanceChecksum: obj.balanceChecksum }
      : {}),
    counts,
    settings,
    accounts,
    parties,
    products,
    imeis,
    invoices,
    repairs,
    installments,
    vouchers,
    ...(shiftCloses ? { shiftCloses } : {}),
    ...(quotations ? { quotations } : {}),
    ...(auditLogs ? { auditLogs } : {}),
    ...(trashItems ? { trashItems } : {}),
    ...(obj.autoTextTemplates && typeof obj.autoTextTemplates === 'object'
      ? { autoTextTemplates: obj.autoTextTemplates as Record<string, string> }
      : {}),
    ...(obj.documentSequences && typeof obj.documentSequences === 'object'
      ? { documentSequences: obj.documentSequences as Record<string, number> }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// 4. Full Disaster-Recovery Restore (Strict firestore.rules-Compliant Sanitization)
// ---------------------------------------------------------------------------

async function commitBatchedOps(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<boolean> {
  if (isPhoneReadOnlyMode()) return false;
  if (isFirestoreQuotaPaused() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return false;
  }
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    if (isFirestoreQuotaPaused()) return false;
    const slice = ops.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (const op of slice) {
      op(batch);
    }
    try {
      const ok = await commitOfflineSafe(batch.commit(), 5000);
      if (!ok) return false;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaPaused();
        return false;
      }
      throw err;
    }
  }
  return true;
}

export async function restoreFullWorkspaceFromBackup(params: {
  ownerId: string;
  payload: FullBackupPayload;
  existingIds: Record<BackupCollectionKey, string[]>;
  mode?: BackupRestoreMode;
  currentData?: WorkspaceCollectionsSnapshot;
  deviceId?: string;
  allowMobileRestore?: boolean;
}): Promise<RestoreWorkspaceStats> {
  const mobileReadOnly = isPhoneReadOnlyMode();
  if (mobileReadOnly && !params.allowMobileRestore) {
    assertNotPhoneReadOnly();
  }
  const { ownerId, payload, existingIds, mode = 'smart_merge', currentData, deviceId = '' } = params;
  const restoreEpochMs = Date.now();
  const restoreEpochStr = String(restoreEpochMs);
  const restoreDeleteToken = restoreEpochMs.toString(36);
  const effectiveSyncStamp = clampStr(
    `${formatSyncTimestamp(new Date(restoreEpochMs))}.000|d${restoreDeleteToken}`,
    40
  );

  // Step 0: Deduplicate and smart-merge Phone backup against existing Computer data (prevents ALL duplication!)
  const currentSnapshot: WorkspaceCollectionsSnapshot = currentData || {
    accounts: [],
    parties: [],
    products: [],
    imeis: [],
    invoices: [],
    repairs: [],
    installments: [],
    vouchers: [],
    settings: null,
  };

  const isVerbatim = mode === 'replace_verbatim';
  const ensureUniqueVerbatimIds = <T extends { id?: string }>(
    list: T[] | undefined,
    prefix: string
  ): T[] => {
    const seen = new Set<string>();
    return (list || []).map((item) => {
      const baseId = safeDocId(item?.id, prefix);
      let finalId = baseId;
      if (seen.has(finalId)) {
        let idx = 2;
        while (seen.has(`${baseId}__dup${idx}`)) idx += 1;
        finalId = `${baseId}__dup${idx}`;
      }
      seen.add(finalId);
      return { ...item, id: finalId, ownerId };
    });
  };

  let merged: WorkspaceCollectionsSnapshot;
  let obsoleteIds: Record<BackupCollectionKey, string[]>;
  let stats: RestoreWorkspaceStats;

  if (isVerbatim) {
    const accounts = ensureUniqueVerbatimIds(payload.accounts, 'acc');
    const parties = ensureUniqueVerbatimIds(payload.parties, 'pty');
    const products = ensureUniqueVerbatimIds(payload.products, 'prd');
    const imeis = ensureUniqueVerbatimIds(payload.imeis, 'imei');
    const invoices = ensureUniqueVerbatimIds(payload.invoices, 'inv');
    const repairs = ensureUniqueVerbatimIds(payload.repairs, 'rep');
    const installments = ensureUniqueVerbatimIds(payload.installments, 'ins');
    const vouchers = ensureUniqueVerbatimIds(payload.vouchers, 'vch');
    const settings: WorkspaceSettings | null = payload.settings
      ? ({ ...DEFAULT_SETTINGS, ...payload.settings, ownerId } as WorkspaceSettings)
      : currentSnapshot.settings;
    const totalFinalRecords =
      accounts.length +
      parties.length +
      products.length +
      imeis.length +
      invoices.length +
      repairs.length +
      installments.length +
      vouchers.length;

    merged = {
      accounts,
      parties,
      products,
      imeis,
      invoices,
      repairs,
      installments,
      vouchers,
      settings,
    };
    obsoleteIds = {
      accounts: [],
      parties: [],
      products: [],
      imeis: [],
      invoices: [],
      repairs: [],
      installments: [],
      vouchers: [],
    };
    stats = {
      mode: 'replace_verbatim',
      addedRecords: totalFinalRecords,
      updatedRecords: 0,
      skippedDuplicates: 0,
      renumberedConflicts: 0,
      removedDuplicatesCount: 0,
      totalFinalRecords,
    };
  } else {
    const dedupResult = deduplicateAndMergeWorkspaceBackup({
      ownerId,
      current: currentSnapshot,
      incoming: payload,
      mode,
    });
    merged = dedupResult.merged;
    obsoleteIds = dedupResult.obsoleteIds;
    stats = dedupResult.stats;
  }

  if (merged.settings) {
    merged.settings = {
      ...merged.settings,
      ownerId,
      lastCloudSyncAt: effectiveSyncStamp,
      lastBackupRestoreAt: restoreEpochStr,
      lastBackupRestoreBy: clampStr(deviceId, 80),
    };
  }

  // Step 1: Apply clean deduplicated workspace to Primary IndexedDB & Local Mirror immediately
  const toCollectionEntries = <T extends { id?: string }>(
    list: T[] | undefined,
    prefix: string
  ): Array<{ id: string; data: Record<string, unknown> }> =>
    (list || []).map((item) => {
      const id = safeDocId(item?.id, prefix);
      return {
        id,
        data: { ...(item as unknown as Record<string, unknown>), id, ownerId },
      };
    });

  const primaryApplied = await applyBackupSnapshotToPrimaryDb({
    uid: ownerId,
    mode: 'replace',
    collections: {
      accounts: toCollectionEntries(merged.accounts, 'acc'),
      parties: toCollectionEntries(merged.parties, 'pty'),
      products: toCollectionEntries(merged.products, 'prd'),
      imeis: toCollectionEntries(merged.imeis, 'imei'),
      invoices: toCollectionEntries(merged.invoices, 'inv'),
      repairs: toCollectionEntries(merged.repairs, 'rep'),
      installments: toCollectionEntries(merged.installments, 'ins'),
      vouchers: toCollectionEntries(merged.vouchers, 'vch'),
      ...(isVerbatim
        ? Array.isArray(payload.shiftCloses)
        : Array.isArray(payload.shiftCloses) && payload.shiftCloses.length > 0)
        ? { shiftCloses: toCollectionEntries(payload.shiftCloses, 'shf') }
        : {},
      ...(isVerbatim
        ? Array.isArray(payload.quotations)
        : Array.isArray(payload.quotations) && payload.quotations.length > 0)
        ? { quotations: toCollectionEntries(payload.quotations, 'quo') }
        : {},
      ...(isVerbatim
        ? Array.isArray(payload.auditLogs)
        : Array.isArray(payload.auditLogs) && payload.auditLogs.length > 0)
        ? { auditLogs: toCollectionEntries(payload.auditLogs, 'aud') }
        : {},
      ...(isVerbatim
        ? Array.isArray(payload.trashItems)
        : Array.isArray(payload.trashItems) && payload.trashItems.length > 0)
        ? { trashItems: toCollectionEntries(payload.trashItems, 'trs') }
        : {},
    },
    settings: merged.settings
      ? ({ ...DEFAULT_SETTINGS, ...merged.settings, ownerId } as unknown as Record<string, unknown>)
      : null,
  });

  await saveLocalDataMirror({
    uid: ownerId,
    updatedAt: restoreEpochMs,
    accounts: merged.accounts.map((a) => ({ ...a, ownerId })),
    parties: merged.parties.map((p) => ({ ...p, ownerId })),
    products: merged.products.map((p) => ({ ...p, ownerId })),
    imeis: merged.imeis.map((im) => ({ ...im, ownerId })),
    invoices: merged.invoices.map((inv) => ({ ...inv, ownerId })),
    repairs: merged.repairs.map((r) => ({ ...r, ownerId })),
    installments: merged.installments.map((ins) => ({ ...ins, ownerId })),
    vouchers: merged.vouchers.map((v) => ({ ...v, ownerId })),
    settings: merged.settings
      ? ({ ...DEFAULT_SETTINGS, ...merged.settings, ownerId } as WorkspaceSettings)
      : null,
  });

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`amh_last_seen_restore_at_${ownerId}`, restoreEpochStr);
      window.localStorage.setItem(`amh_local_delete_epoch_${ownerId}`, restoreDeleteToken);
      window.localStorage.setItem(`amh_last_remote_delete_stamp_${ownerId}`, restoreDeleteToken);
      window.localStorage.setItem(`amh_last_remote_sync_stamp_${ownerId}`, effectiveSyncStamp);
    } catch {
      // Ignore storage quota errors
    }
  }

  // Step 2 & 3: Sync deletes/writes to Firestore ONLY when restoring from PC/Master (never from Mobile read-only mode)
  let cloudDeletesOk = true;
  if (!mobileReadOnly) {
    const finalIdsByCol: Record<BackupCollectionKey, Set<string>> = {
      accounts: new Set(merged.accounts.map((x) => safeDocId(x.id, 'acc'))),
      parties: new Set(merged.parties.map((x) => safeDocId(x.id, 'pty'))),
      products: new Set(merged.products.map((x) => safeDocId(x.id, 'prd'))),
      imeis: new Set(merged.imeis.map((x) => safeDocId(x.id, 'imei'))),
      invoices: new Set(merged.invoices.map((x) => safeDocId(x.id, 'inv'))),
      repairs: new Set(merged.repairs.map((x) => safeDocId(x.id, 'rep'))),
      installments: new Set(merged.installments.map((x) => safeDocId(x.id, 'ins'))),
      vouchers: new Set(merged.vouchers.map((x) => safeDocId(x.id, 'vch'))),
    };

    const deleteOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const colKey of BACKUP_COLLECTION_KEYS) {
      const deleteIdSet = new Set<string>(obsoleteIds[colKey] || []);
      for (const id of existingIds[colKey] || []) {
        if (id && !finalIdsByCol[colKey].has(id)) {
          deleteIdSet.add(id);
        }
      }
      for (const id of deleteIdSet) {
        if (!id) continue;
        deleteOps.push((batch) => batch.delete(doc(db, colKey, id)));
      }
    }
    if (deleteOps.length > 0) {
      cloudDeletesOk = await commitBatchedOps(deleteOps);
    }
  }

  // Step 3: Write all clean deduplicated documents strictly sanitized to match firestore.rules
  const writeOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const baseCurrency = safeCurrency(merged.settings?.baseCurrency, DEFAULT_SETTINGS.baseCurrency);

  for (const a of merged.accounts) {
    const id = safeDocId(a.id, 'acc');
    const code = clampStr(a.code, 32).replace(/[^0-9A-Za-z-]/g, '') || '1000';
    const type = ['asset', 'liability', 'equity', 'revenue', 'expense'].includes(a.type)
      ? a.type
      : 'asset';
    const openingBalances = a.openingBalances
      ? {
          YER: safeNum(a.openingBalances.YER, 0),
          SAR: safeNum(a.openingBalances.SAR, 0),
          USD: safeNum(a.openingBalances.USD, 0),
        }
      : undefined;
    const creditLimits = a.creditLimits
      ? {
          YER: safeNonNeg(a.creditLimits.YER, 0),
          SAR: safeNonNeg(a.creditLimits.SAR, 0),
          USD: safeNonNeg(a.creditLimits.USD, 0),
        }
      : undefined;
    writeOps.push((batch) =>
      batch.set(doc(db, 'accounts', id), {
        ownerId,
        code,
        name: clampStr(a.name || code, 120) || code,
        parentCode: clampStr(a.parentCode, 32),
        type,
        isGroup: Boolean(a.isGroup),
        currency: safeCurrency(a.currency, baseCurrency),
        balance: safeNum(a.balance, 0),
        ...(openingBalances ? { openingBalances } : {}),
        ...(creditLimits ? { creditLimits } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const p of merged.parties) {
    const id = safeDocId(p.id, 'pty');
    const partyType = ['customer', 'supplier', 'both'].includes(p.partyType)
      ? p.partyType
      : 'customer';
    const priceTier = ['retail', 'semi_wholesale', 'wholesale'].includes(p.priceTier)
      ? p.priceTier
      : 'retail';
    const freq = ['none', 'daily', 'every_2_days', 'weekly', 'monthly'].includes(
      p.debtReminderFrequency || 'none'
    )
      ? p.debtReminderFrequency || 'none'
      : 'none';
    const chan = ['whatsapp', 'sms', 'both'].includes(p.debtReminderChannel || 'whatsapp')
      ? p.debtReminderChannel || 'whatsapp'
      : 'whatsapp';

    const openingBalances = p.openingBalances
      ? {
          YER: safeNum(p.openingBalances.YER, 0),
          SAR: safeNum(p.openingBalances.SAR, 0),
          USD: safeNum(p.openingBalances.USD, 0),
        }
      : undefined;

    const creditLimits = p.creditLimits
      ? {
          YER: safeNonNeg(p.creditLimits.YER, 0),
          SAR: safeNonNeg(p.creditLimits.SAR, 0),
          USD: safeNonNeg(p.creditLimits.USD, 0),
        }
      : undefined;

    writeOps.push((batch) =>
      batch.set(doc(db, 'parties', id), {
        ownerId,
        name: clampStr(p.name || 'عميل', 120) || 'عميل',
        partyType,
        category: clampStr(p.category || 'عام', 80),
        phone: clampStr(p.phone, 40),
        email: clampStr(p.email, 120),
        address: clampStr(p.address, 200),
        accountCode: clampStr(p.accountCode, 32),
        priceTier,
        creditLimit: safeNonNeg(p.creditLimit, 0),
        ...(creditLimits ? { creditLimits } : {}),
        loyaltyPoints: safeNonNeg(p.loyaltyPoints, 0),
        balance: safeNum(p.balance, 0),
        ...(openingBalances ? { openingBalances } : {}),
        notes: clampStr(p.notes, 500),
        debtReminderEnabled: Boolean(p.debtReminderEnabled),
        debtReminderFrequency: freq,
        debtReminderChannel: chan,
        debtNotifyStaff: Boolean(p.debtNotifyStaff),
        nextReminderDate: clampStr(p.nextReminderDate, 32),
        lastReminderSentAt: clampStr(p.lastReminderSentAt, 40),
        debtReminderNote: clampStr(p.debtReminderNote, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const pr of merged.products) {
    const id = safeDocId(pr.id, 'prd');
    const category = ['smartphone', 'electronics', 'spare_part', 'accessory'].includes(pr.category)
      ? pr.category
      : 'electronics';
    writeOps.push((batch) =>
      batch.set(doc(db, 'products', id), {
        ownerId,
        sku: clampStr(pr.sku || id, 64) || id,
        barcode: clampStr(pr.barcode, 64),
        name: clampStr(pr.name || 'صنف', 160) || 'صنف',
        category,
        brand: clampStr(pr.brand, 80),
        warehouse: safeWarehouse(pr.warehouse),
        unit: clampStr(pr.unit || 'قطعة', 32),
        supplierId: clampStr(pr.supplierId, 128),
        supplierName: clampStr(pr.supplierName, 120),
        requiresImei: Boolean(pr.requiresImei),
        costPrice: safeNonNeg(pr.costPrice, 0),
        retailPrice: safeNonNeg(pr.retailPrice, 0),
        semiWholesalePrice: safeNonNeg(pr.semiWholesalePrice, 0),
        wholesalePrice: safeNonNeg(pr.wholesalePrice, 0),
        stockQty: safeNum(pr.stockQty, 0),
        minStock: safeNonNeg(pr.minStock, 0),
        warrantyMonths: safeNonNeg(pr.warrantyMonths, 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const im of merged.imeis) {
    const id = safeDocId(im.id, 'imei');
    const imeiStr = clampStr(im.imei, 40);
    if (imeiStr.length < 4) continue;
    const status = ['in_stock', 'sold', 'in_repair', 'returned', 'defective'].includes(im.status)
      ? im.status
      : 'in_stock';
    writeOps.push((batch) =>
      batch.set(doc(db, 'imeis', id), {
        ownerId,
        imei: imeiStr,
        imei2: clampStr(im.imei2, 40),
        productId: clampStr(im.productId || 'unknown', 128) || 'unknown',
        productName: clampStr(im.productName || 'جهاز', 160) || 'جهاز',
        brand: clampStr(im.brand, 80),
        color: clampStr(im.color, 40),
        storage: clampStr(im.storage, 40),
        status,
        supplierName: clampStr(im.supplierName, 120),
        purchaseInvoiceNo: clampStr(im.purchaseInvoiceNo, 40),
        purchaseDate: clampStr(im.purchaseDate, 32),
        purchasePrice: safeNonNeg(im.purchasePrice, 0),
        customerName: clampStr(im.customerName, 120),
        saleInvoiceNo: clampStr(im.saleInvoiceNo, 40),
        saleDate: clampStr(im.saleDate, 32),
        salePrice: safeNonNeg(im.salePrice, 0),
        warrantyExpiry: clampStr(im.warrantyExpiry, 32),
        notes: clampStr(im.notes, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const inv of merged.invoices) {
    const id = safeDocId(inv.id, 'inv');
    const items = Array.isArray(inv.items) && inv.items.length > 0
      ? inv.items.slice(0, 150).map((it) => stripUndefinedDeep(it))
      : [{ productId: 'item', name: 'بند مستعاد', sku: '', qty: 1, unitPrice: 0, costPrice: 0, imei: '', total: 0 }];
    const invoiceType = ['sale', 'purchase', 'sale_return', 'purchase_return'].includes(
      inv.invoiceType
    )
      ? inv.invoiceType
      : 'sale';
    const paymentMethod = ['cash', 'card', 'credit', 'installment'].includes(inv.paymentMethod)
      ? inv.paymentMethod
      : 'cash';
    const cashbox = isCashboxType(inv.cashbox) ? inv.cashbox : 'main';
    const templateStyle = ['crystal', 'classic', 'modern', 'thermal'].includes(
      inv.templateStyle || 'crystal'
    )
      ? inv.templateStyle || 'crystal'
      : 'crystal';
    const status = ['posted', 'draft', 'cancelled'].includes(inv.status) ? inv.status : 'posted';
    const exchangeRate = safeNum(inv.exchangeRate, 1) > 0 ? safeNum(inv.exchangeRate, 1) : 1;

    writeOps.push((batch) =>
      batch.set(doc(db, 'invoices', id), {
        ownerId,
        invoiceNo: clampStr(inv.invoiceNo || id, 40) || id,
        invoiceType,
        paymentMethod,
        partyId: clampStr(inv.partyId, 128),
        partyName: clampStr(inv.partyName || 'عميل نقدي', 120) || 'عميل نقدي',
        partyPhone: clampStr(inv.partyPhone, 40),
        partyEmail: clampStr(inv.partyEmail, 120),
        warehouse: safeWarehouse(inv.warehouse),
        cashbox,
        currency: safeCurrency(inv.currency, baseCurrency),
        exchangeRate,
        items,
        subtotal: safeNonNeg(inv.subtotal ?? inv.total, 0),
        discount: safeNonNeg(inv.discount, 0),
        taxRate: safeNonNeg(inv.taxRate, 0),
        tax: safeNonNeg(inv.tax, 0),
        total: safeNonNeg(inv.total, 0),
        paidAmount: safeNonNeg(inv.paidAmount, 0),
        remainingAmount: safeNonNeg(inv.remainingAmount, 0),
        templateStyle,
        emailSentAt: clampStr(inv.emailSentAt, 40),
        whatsappSentAt: clampStr(inv.whatsappSentAt, 40),
        status,
        ...(inv.sourcePlatform ? { sourcePlatform: safePlatform(inv.sourcePlatform) } : {}),
        ...(inv.originalNo ? { originalNo: clampStr(inv.originalNo, 40) } : {}),
        ...(inv.renumberedAt ? { renumberedAt: clampStr(inv.renumberedAt, 40) } : {}),
        ...(inv.recordedBy ? { recordedBy: clampStr(inv.recordedBy, 80) } : {}),
        notes: clampStr(inv.notes, 500),
        date: clampStr(inv.date || todayISO(), 32) || todayISO(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const r of merged.repairs) {
    const id = safeDocId(r.id, 'rep');
    const cardType = ['device', 'part', 'warranty_return'].includes(r.cardType)
      ? r.cardType
      : 'device';
    const status = [
      'received',
      'diagnosing',
      'waiting_parts',
      'in_progress',
      'ready',
      'delivered',
      'unrepairable',
    ].includes(r.status)
      ? r.status
      : 'received';

    writeOps.push((batch) =>
      batch.set(doc(db, 'repairs', id), {
        ownerId,
        ticketNo: clampStr(r.ticketNo || id, 40) || id,
        cardType,
        customerId: clampStr(r.customerId, 128),
        customerName: clampStr(r.customerName || 'عميل', 120) || 'عميل',
        customerPhone: clampStr(r.customerPhone, 40),
        deviceBrand: clampStr(r.deviceBrand, 80),
        deviceModel: clampStr(r.deviceModel || 'جهاز', 120) || 'جهاز',
        imei: clampStr(r.imei, 40),
        passcode: clampStr(r.passcode, 40),
        accessoriesReceived: clampStr(r.accessoriesReceived, 200),
        reportedFault: clampStr(r.reportedFault || 'صيانة', 500) || 'صيانة',
        technicalDiagnosis: clampStr(r.technicalDiagnosis, 500),
        technicianName: clampStr(r.technicianName, 80),
        status,
        estimatedCost: safeNonNeg(r.estimatedCost, 0),
        partsCost: safeNonNeg(r.partsCost, 0),
        laborCost: safeNonNeg(r.laborCost, 0),
        totalCost: safeNonNeg(r.totalCost, 0),
        advancePaid: safeNonNeg(r.advancePaid, 0),
        remainingAmount: safeNonNeg(r.remainingAmount, 0),
        currency: (['YER', 'SAR', 'USD'].includes(String(r.currency || ''))
          ? r.currency
          : 'YER') as CurrencyCode,
        exchangeRate:
          typeof r.exchangeRate === 'number' && Number.isFinite(r.exchangeRate) && r.exchangeRate > 0
            ? r.exchangeRate
            : 1,
        warrantyDays: safeNonNeg(r.warrantyDays, 0),
        partsUsed: Array.isArray(r.partsUsed)
          ? r.partsUsed.slice(0, 20).map((p) => stripUndefinedDeep(p))
          : [],
        expectedDeliveryDate: clampStr(r.expectedDeliveryDate, 32),
        deliveredAt: clampStr(r.deliveredAt, 32),
        parentTicketNo: clampStr(r.parentTicketNo, 40),
        smsNotified: Boolean(r.smsNotified),
        ...(r.recordedBy ? { recordedBy: clampStr(r.recordedBy, 80) } : {}),
        notes: clampStr(r.notes, 500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const ins of merged.installments) {
    const id = safeDocId(ins.id, 'ins');
    const schedule =
      Array.isArray(ins.schedule) && ins.schedule.length > 0
        ? ins.schedule.slice(0, 48).map((s) => stripUndefinedDeep(s))
        : [{ index: 1, dueDate: todayISO(), amount: 0, paidAmount: 0, status: 'pending', paidDate: '' }];
    const status = ['active', 'completed', 'overdue'].includes(ins.status) ? ins.status : 'active';
    const monthsCount = Math.min(48, Math.max(1, Math.round(safeNum(ins.monthsCount, schedule.length))));

    writeOps.push((batch) =>
      batch.set(doc(db, 'installments', id), {
        ownerId,
        contractNo: clampStr(ins.contractNo || id, 40) || id,
        invoiceNo: clampStr(ins.invoiceNo, 40),
        customerId: clampStr(ins.customerId, 128),
        customerName: clampStr(ins.customerName || 'عميل', 120) || 'عميل',
        customerPhone: clampStr(ins.customerPhone, 40),
        guarantorName: clampStr(ins.guarantorName, 120),
        guarantorPhone: clampStr(ins.guarantorPhone, 40),
        deviceName: clampStr(ins.deviceName || 'جهاز', 160) || 'جهاز',
        imei: clampStr(ins.imei, 40),
        totalPrice: safeNonNeg(ins.totalPrice, 0),
        downPayment: safeNonNeg(ins.downPayment, 0),
        financedAmount: safeNonNeg(ins.financedAmount, 0),
        monthsCount,
        monthlyAmount: safeNonNeg(ins.monthlyAmount, 0),
        paidTotal: safeNonNeg(ins.paidTotal, 0),
        remainingTotal: safeNonNeg(ins.remainingTotal, 0),
        nextDueDate: clampStr(ins.nextDueDate, 32),
        status,
        schedule,
        ...(ins.recordedBy ? { recordedBy: clampStr(ins.recordedBy, 80) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const v of merged.vouchers) {
    const id = safeDocId(v.id, 'vch');
    const voucherType = ['receipt', 'payment', 'journal', 'opening'].includes(v.voucherType)
      ? v.voucherType
      : 'journal';
    const sourceModule = ['manual', 'invoice', 'repair', 'installment'].includes(v.sourceModule)
      ? v.sourceModule
      : 'manual';
    const cashbox = isCashboxType(v.cashbox) ? v.cashbox : 'main';
    const status = ['posted', 'reversed'].includes(v.status) ? v.status : 'posted';
    const lines =
      Array.isArray(v.lines) && v.lines.length > 0
        ? v.lines.slice(0, 200).map((l) => stripUndefinedDeep(l))
        : [{ accountCode: '1101', accountName: 'الصندوق', debit: 0, credit: 0, memo: '' }];

    writeOps.push((batch) =>
      batch.set(doc(db, 'vouchers', id), {
        ownerId,
        voucherNo: clampStr(v.voucherNo || id, 40) || id,
        voucherType,
        sourceModule,
        sourceRef: clampStr(v.sourceRef, 64),
        date: clampStr(v.date || todayISO(), 32) || todayISO(),
        currency: safeCurrency(v.currency, baseCurrency),
        totalAmount: safeNonNeg(v.totalAmount, 0),
        nativeAmount: safeNonNeg(v.nativeAmount ?? v.totalAmount, 0),
        description: clampStr(v.description || 'قيد مستعاد', 400) || 'قيد مستعاد',
        cashbox,
        ...(v.partyId ? { partyId: clampStr(v.partyId, 128) } : {}),
        partyName: clampStr(v.partyName, 120),
        partyPhone: clampStr(v.partyPhone, 40),
        whatsappSentAt: clampStr(v.whatsappSentAt, 40),
        lines,
        status,
        ...(v.sourcePlatform ? { sourcePlatform: safePlatform(v.sourcePlatform) } : {}),
        ...(v.originalNo ? { originalNo: clampStr(v.originalNo, 40) } : {}),
        ...(v.renumberedAt ? { renumberedAt: clampStr(v.renumberedAt, 40) } : {}),
        ...(v.recordedBy ? { recordedBy: clampStr(v.recordedBy, 80) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  // Always write WorkspaceSettings with restore timestamp so other devices (e.g. Phone) pull clean deduplicated data instead of re-pushing duplicates
  const settingsBase = merged.settings || { ...DEFAULT_SETTINGS, ownerId };
  {
    const s = { ...DEFAULT_SETTINGS, ...settingsBase };
    const cleanBase = safeCurrency(s.baseCurrency, DEFAULT_SETTINGS.baseCurrency);
    const rates = getEffectiveRates({ baseCurrency: cleanBase, exchangeRates: s.exchangeRates });
    const tpl = ['crystal', 'classic', 'modern', 'thermal'].includes(s.invoiceTemplate)
      ? s.invoiceTemplate
      : 'crystal';

    writeOps.push((batch) =>
      batch.set(doc(db, 'settings', ownerId), {
        ownerId,
        companyName: clampStr(s.companyName || DEFAULT_SETTINGS.companyName, 120) || 'AMH للمحاسبة',
        companyLogo: clampStr(s.companyLogo, 150000),
        companyPhone: clampStr(s.companyPhone, 40),
        companyEmail: clampStr(s.companyEmail, 120),
        companyAddress: clampStr(s.companyAddress, 200),
        taxNumber: clampStr(s.taxNumber, 60),
        baseCurrency: cleanBase,
        exchangeRates: {
          YER: cleanBase === 'YER' ? 1 : rates.YER,
          SAR: cleanBase === 'SAR' ? 1 : rates.SAR,
          USD: cleanBase === 'USD' ? 1 : rates.USD,
        },
        exchangeRatesUpdatedAt: clampStr(s.exchangeRatesUpdatedAt, 32),
        exchangeRateHistory: Array.isArray(s.exchangeRateHistory)
          ? s.exchangeRateHistory.slice(0, 60).map((h) => stripUndefinedDeep(h))
          : [],
        taxRate: Math.min(50, Math.max(0, safeNum(s.taxRate, 0))),
        warrantyTerms: clampStr(s.warrantyTerms, 600),
        invoiceTemplate: tpl,
        invoiceHeaderNote: clampStr(s.invoiceHeaderNote, 300),
        invoiceFooterNote: clampStr(s.invoiceFooterNote, 300),
        invoiceAccentColor: clampStr(s.invoiceAccentColor || '#0369A1', 20),
        showTaxOnInvoice: s.showTaxOnInvoice ?? true,
        showImeiOnInvoice: s.showImeiOnInvoice ?? true,
        technicians: Array.isArray(s.technicians)
          ? s.technicians.slice(0, 20).map((t) => clampStr(t, 80)).filter(Boolean)
          : [],
        separateMaintenanceCashbox: Boolean(s.separateMaintenanceCashbox),
        whatsappAutoSendInvoices: s.whatsappAutoSendInvoices ?? true,
        whatsappAutoSendVouchers: s.whatsappAutoSendVouchers ?? true,
        whatsappAutoSendRepairReady: s.whatsappAutoSendRepairReady ?? true,
        whatsappCountryCode: clampStr((s.whatsappCountryCode || '967').replace(/\D/g, ''), 10) || '967',
        whatsappFallbackPhone: clampStr(s.whatsappFallbackPhone, 40),
        whatsappInvoiceTemplate: clampStr(s.whatsappInvoiceTemplate, 1500),
        whatsappVoucherTemplate: clampStr(s.whatsappVoucherTemplate, 1500),
        whatsappDebtReminderTemplate: clampStr(s.whatsappDebtReminderTemplate, 1500),
        managerReminderPhone: clampStr(s.managerReminderPhone, 40),
        staffReminderPhones: Array.isArray(s.staffReminderPhones)
          ? s.staffReminderPhones.slice(0, 10).map((p) => clampStr(p, 40)).filter(Boolean)
          : [],
        apkDownloadUrl: clampStr(s.apkDownloadUrl, 500),
        exeDownloadUrl: clampStr(s.exeDownloadUrl, 500),
        appVersion: clampStr(s.appVersion || DEFAULT_SETTINGS.appVersion, 32),
        appUpdates: Array.isArray(s.appUpdates)
          ? s.appUpdates.slice(0, 30).map((u) => stripUndefinedDeep(u))
          : [],
        autoSyncEnabled: s.autoSyncEnabled ?? true,
        autoSyncApk: s.autoSyncApk ?? true,
        autoSyncExe: s.autoSyncExe ?? true,
        autoSyncOfflineCache: s.autoSyncOfflineCache ?? true,
        autoSyncIntervalSec: Math.min(3600, Math.max(0, safeNum(s.autoSyncIntervalSec, 0))),
        lastCloudSyncAt: effectiveSyncStamp,
        syncedDevices: Array.isArray(s.syncedDevices)
          ? s.syncedDevices.slice(0, 15).map((d) => stripUndefinedDeep(d))
          : [],
        customerCategories: Array.isArray(s.customerCategories)
          ? s.customerCategories.slice(0, 30).map((c) => clampStr(c, 80)).filter(Boolean)
          : DEFAULT_SETTINGS.customerCategories || ['عام'],
        supplierCategories: Array.isArray(s.supplierCategories)
          ? s.supplierCategories.slice(0, 30).map((c) => clampStr(c, 80)).filter(Boolean)
          : DEFAULT_SETTINGS.supplierCategories || ['عام'],
        autoDailyBackupEnabled: s.autoDailyBackupEnabled ?? true,
        autoDailyBackupRetentionDays: Math.min(
          90,
          Math.max(7, Math.round(safeNum(s.autoDailyBackupRetentionDays, 30)))
        ),
        lastDailyBackupDate: clampStr(s.lastDailyBackupDate, 32),
        lastDailyBackupAt: clampStr(s.lastDailyBackupAt, 40),
        pinnedDateEnabled: Boolean(s.pinnedDateEnabled),
        pinnedDate: clampStr(s.pinnedDate, 32),
        dailyAutoExpenses: Array.isArray(s.dailyAutoExpenses)
          ? s.dailyAutoExpenses.slice(0, 40).map((r) => stripUndefinedDeep(r))
          : DEFAULT_SETTINGS.dailyAutoExpenses || [],
        autoBackupToWhatsAppGroup: s.autoBackupToWhatsAppGroup ?? true,
        backupWhatsAppGroupJid: clampStr(s.backupWhatsAppGroupJid, 80),
        supervisorAlertsEnabled: s.supervisorAlertsEnabled ?? true,
        supervisorAlertMaxDiscountPct: Math.min(
          100,
          Math.max(0, safeNum(s.supervisorAlertMaxDiscountPct, 5))
        ),
        supervisorAlertOnDelete: s.supervisorAlertOnDelete ?? true,
        supervisorAlertOnBelowCost: s.supervisorAlertOnBelowCost ?? true,
        supervisorAlertOnOpeningBalance: s.supervisorAlertOnOpeningBalance ?? true,
        supervisorAlertToGroup: s.supervisorAlertToGroup ?? false,
        autoMirrorOperationsToGroup: s.autoMirrorOperationsToGroup ?? false,
        lastSelfAuditAt: clampStr(s.lastSelfAuditAt, 40),
        lastBackupRestoreAt: clampStr(restoreEpochStr, 40),
        lastBackupRestoreBy: clampStr(deviceId, 80),
        updatedAt: serverTimestamp(),
      })
    );
  }

  let cloudWritesOk = true;
  if (!mobileReadOnly && writeOps.length > 0) {
    cloudWritesOk = await commitBatchedOps(writeOps);
  }

  if ((mobileReadOnly || (cloudDeletesOk && cloudWritesOk)) && (mobileReadOnly || cloudWritesOk)) {
    clearPendingCloudOps(ownerId, [
      ...primaryApplied.deletedPaths,
      ...primaryApplied.upsertedPaths,
    ]);
    if (mobileReadOnly && (mode === 'replace' || mode === 'replace_verbatim') && typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(`amh_mobile_voucher_outbox_v1_${ownerId}`);
      } catch {
        // ignore storage errors
      }
    }
  }

  const balanceChecksumBefore =
    payload.balanceChecksum || payload.manifest?.balanceChecksum || '';
  let balanceChecksumAfter = '';
  try {
    balanceChecksumAfter = computeBalanceChecksum(
      merged.accounts,
      merged.parties,
      merged.invoices,
      merged.vouchers,
      { ...DEFAULT_SETTINGS, ...(merged.settings || {}) } as WorkspaceSettings
    );
  } catch {
    balanceChecksumAfter = '';
  }
  const balanceChecksumMatched =
    (mode === 'replace' || mode === 'replace_verbatim') &&
    balanceChecksumBefore &&
    balanceChecksumAfter
      ? balanceChecksumBefore === balanceChecksumAfter
      : Boolean(balanceChecksumAfter);

  return {
    ...stats,
    balanceChecksumBefore: balanceChecksumBefore || undefined,
    balanceChecksumAfter: balanceChecksumAfter || undefined,
    balanceChecksumMatched,
  };
}
