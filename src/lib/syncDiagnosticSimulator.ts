import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromCache,
  getDocsFromServer,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  isFirestoreQuotaPaused,
  isQuotaExceededError,
} from './firebase';
import {
  getDeltaWatermark,
  getPendingCloudOps,
  hydrateEmbeddedDesktopDb,
  readEmbeddedWorkspaceData,
  scanOtherOwnerRecordsInLocalDb,
} from './embeddedDesktopDb';
import {
  getStoredRelaySeq,
  pullRelaySince,
  type RelayPeerSummary,
} from './realtimeSyncRelay';
import {
  getDeviceSyncRole,
  getOrCreateDeviceIdentity,
  formatSyncTimestamp,
} from './syncEngine';
import { listLocalBackupSnapshots } from './backupEngine';
import { extractTimestampMs } from './docSorting';
import { LATEST_APP_VERSION, todayISO, realTodayISO } from '../types/amh';

export type DiagnosticSeverity = 'ok' | 'warning' | 'critical';

export interface DiagnosticCheckItem {
  id: string;
  title: string;
  status: DiagnosticSeverity;
  summary: string;
  details: string[];
}

export interface DiagnosticDocSample {
  id: string;
  col: 'invoices' | 'vouchers';
  docNo: string;
  date: string;
  amount: number;
  currency: string;
  partyName: string;
  sourcePlatform?: string;
  recordedBy?: string;
  updatedAtText: string;
  reason?: string;
}

export interface RulesViolationItem {
  col: 'invoices' | 'vouchers' | 'parties' | 'accounts';
  id: string;
  docNo: string;
  date: string;
  issues: string[];
}

export interface RecentWindowComparison {
  daysWindow: number;
  cutoffDate: string;
  localCount: number;
  cacheCount: number;
  cloudCount: number | null;
  relayCount: number | null;
  localAllCount: number;
  cloudAllCount: number | null;
  latestLocalNo: string;
  latestLocalDate: string;
  latestCloudNo: string;
  latestCloudDate: string;
  missingInLocal: DiagnosticDocSample[];
  missingInCloud: DiagnosticDocSample[];
  inPendingQueue: DiagnosticDocSample[];
  futureDated: DiagnosticDocSample[];
}

export interface SyncDiagnosticReport {
  ranAt: string;
  appVersion: string;
  platform: string;
  deviceRole: string;
  uid: string;
  email: string;
  overallStatus: DiagnosticSeverity;
  rootCauses: Array<{ severity: DiagnosticSeverity; title: string; detail: string }>;
  checks: DiagnosticCheckItem[];
  invoicesWindow: RecentWindowComparison;
  vouchersWindow: RecentWindowComparison;
  rulesViolations: RulesViolationItem[];
  relayInfo: {
    reachable: boolean;
    httpError?: string;
    latestSeq: number;
    clientSeq: number;
    peerSummary?: RelayPeerSummary | null;
  };
  otherOwnerDocs: {
    total: number;
    invoices: number;
    vouchers: number;
    otherOwnerIds: string[];
  };
  pendingCount: number;
  rawTextReport: string;
}

const VALID_CURRENCIES = new Set(['YER', 'SAR', 'USD']);
const VALID_WAREHOUSES = new Set(['main', 'mohsen', 'maintenance_parts', 'showroom']);
const VALID_CASHBOXES = new Set([
  'main',
  'jeeb',
  'jawali',
  'jawali_customer',
  'onecash',
  'flousak',
  'abuomar',
  'kuraimi',
  'maintenance',
  'bank',
]);
const VALID_PLATFORMS = new Set(['web', 'apk', 'exe']);
const VALID_INV_TYPES = new Set(['sale', 'purchase', 'sale_return', 'purchase_return']);
const VALID_PAY_METHODS = new Set(['cash', 'card', 'credit', 'installment']);
const VALID_INV_STATUS = new Set(['posted', 'draft', 'cancelled']);
const VALID_VCH_TYPES = new Set(['receipt', 'payment', 'journal', 'opening']);
const VALID_VCH_MODULES = new Set(['manual', 'invoice', 'repair', 'installment']);
const VALID_VCH_STATUS = new Set(['posted', 'reversed']);

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`انتهت مهلة ${label} (${Math.round(ms / 1000)} ث)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function getCutoffDateIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTsShort(val: unknown): string {
  const ms = extractTimestampMs(val);
  if (!ms) return 'بدون طابع زمني';
  return formatSyncTimestamp(new Date(ms));
}

function isOptStrInvalid(rec: Record<string, unknown>, key: string, maxLen: number): string | null {
  if (!(key in rec) || rec[key] === undefined) return null;
  const v = rec[key];
  if (typeof v !== 'string') return `${key} ليس نصاً`;
  if (v.length > maxLen) return `${key} أطول من الحد (${v.length} > ${maxLen})`;
  return null;
}

function validateInvoiceForRules(
  rec: Record<string, unknown>,
  docId: string,
  expectedUid: string
): string[] {
  const issues: string[] = [];
  if (rec.ownerId !== expectedUid) {
    issues.push(`ownerId مختلف (${String(rec.ownerId || 'فارغ')} ≠ ${expectedUid.slice(0, 8)}...)`);
  }
  const reqStr = (key: string, maxLen: number) => {
    const v = rec[key];
    if (typeof v !== 'string' || v.trim().length < 1 || v.length > maxLen) {
      issues.push(`${key} غير صالح أو فارغ/طويل`);
    }
  };
  reqStr('invoiceNo', 40);
  reqStr('partyName', 120);
  reqStr('date', 32);
  if (!VALID_INV_TYPES.has(String(rec.invoiceType || ''))) issues.push(`invoiceType غير مدعوم: ${String(rec.invoiceType)}`);
  if (!VALID_PAY_METHODS.has(String(rec.paymentMethod || ''))) issues.push(`paymentMethod غير مدعوم: ${String(rec.paymentMethod)}`);
  if (!VALID_WAREHOUSES.has(String(rec.warehouse || ''))) issues.push(`warehouse غير مدعوم: ${String(rec.warehouse)}`);
  if (rec.cashbox !== undefined && !VALID_CASHBOXES.has(String(rec.cashbox))) issues.push(`cashbox غير مدعوم: ${String(rec.cashbox)}`);
  if (!VALID_CURRENCIES.has(String(rec.currency || ''))) issues.push(`currency غير مدعوم: ${String(rec.currency)}`);
  if (rec.exchangeRate !== undefined && (!(Number(rec.exchangeRate) > 0) || !Number.isFinite(Number(rec.exchangeRate)))) {
    issues.push(`exchangeRate يجب أن يكون > 0 (الحالي: ${String(rec.exchangeRate)})`);
  }
  if (!Array.isArray(rec.items) || rec.items.length < 1 || rec.items.length > 150) {
    issues.push(`items يجب أن يكون بين 1 و 150 بند (الحالي: ${Array.isArray(rec.items) ? rec.items.length : 'ليس قائمة'})`);
  }
  for (const field of ['total', 'paidAmount', 'remainingAmount'] as const) {
    const n = Number(rec[field]);
    if (!Number.isFinite(n) || n < 0) issues.push(`${field} رقم غير صالح (${String(rec[field])})`);
  }
  if (!VALID_INV_STATUS.has(String(rec.status || ''))) issues.push(`status غير مدعوم: ${String(rec.status)}`);
  if (rec.sourcePlatform !== undefined && !VALID_PLATFORMS.has(String(rec.sourcePlatform))) {
    issues.push(`sourcePlatform غير مدعوم: ${String(rec.sourcePlatform)}`);
  }
  for (const [k, maxLen] of [
    ['partyId', 128],
    ['partyPhone', 40],
    ['partyEmail', 120],
    ['notes', 500],
    ['recordedBy', 80],
    ['originalNo', 40],
    ['renumberedAt', 40],
    ['emailSentAt', 40],
    ['whatsappSentAt', 40],
    ['lastEditedByDeviceId', 80],
  ] as const) {
    const err = isOptStrInvalid(rec, k, maxLen);
    if (err) issues.push(err);
  }
  if (!docId || docId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(docId)) {
    issues.push(`معرف المستند غير مطابق لقواعد isValidId: ${docId}`);
  }
  return issues;
}

function validateVoucherForRules(
  rec: Record<string, unknown>,
  docId: string,
  expectedUid: string
): string[] {
  const issues: string[] = [];
  if (rec.ownerId !== expectedUid) {
    issues.push(`ownerId مختلف (${String(rec.ownerId || 'فارغ')} ≠ ${expectedUid.slice(0, 8)}...)`);
  }
  const reqStr = (key: string, maxLen: number) => {
    const v = rec[key];
    if (typeof v !== 'string' || v.trim().length < 1 || v.length > maxLen) {
      issues.push(`${key} غير صالح أو فارغ/طويل`);
    }
  };
  reqStr('voucherNo', 40);
  reqStr('date', 32);
  reqStr('description', 400);
  if (!VALID_VCH_TYPES.has(String(rec.voucherType || ''))) issues.push(`voucherType غير مدعوم: ${String(rec.voucherType)}`);
  if (!VALID_VCH_MODULES.has(String(rec.sourceModule || ''))) issues.push(`sourceModule غير مدعوم: ${String(rec.sourceModule)}`);
  if (!VALID_CURRENCIES.has(String(rec.currency || ''))) issues.push(`currency غير مدعوم: ${String(rec.currency)}`);
  if (!VALID_CASHBOXES.has(String(rec.cashbox || ''))) issues.push(`cashbox غير مدعوم: ${String(rec.cashbox)}`);
  const tot = Number(rec.totalAmount);
  if (!Number.isFinite(tot) || tot < 0) issues.push(`totalAmount غير صالح (${String(rec.totalAmount)})`);
  if (rec.nativeAmount !== undefined) {
    const nat = Number(rec.nativeAmount);
    if (!Number.isFinite(nat) || nat < 0) issues.push(`nativeAmount غير صالح (${String(rec.nativeAmount)})`);
  }
  if (!Array.isArray(rec.lines) || rec.lines.length < 1 || rec.lines.length > 200) {
    issues.push(`lines يجب أن يكون بين 1 و 200 سطر (الحالي: ${Array.isArray(rec.lines) ? rec.lines.length : 'ليس قائمة'})`);
  }
  if (!VALID_VCH_STATUS.has(String(rec.status || ''))) issues.push(`status غير مدعوم: ${String(rec.status)}`);
  if (rec.sourcePlatform !== undefined && !VALID_PLATFORMS.has(String(rec.sourcePlatform))) {
    issues.push(`sourcePlatform غير مدعوم: ${String(rec.sourcePlatform)}`);
  }
  for (const [k, maxLen] of [
    ['sourceRef', 64],
    ['partyId', 128],
    ['partyName', 120],
    ['partyPhone', 40],
    ['whatsappSentAt', 40],
    ['originalNo', 40],
    ['renumberedAt', 40],
    ['recordedBy', 80],
  ] as const) {
    const err = isOptStrInvalid(rec, k, maxLen);
    if (err) issues.push(err);
  }
  if (!docId || docId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(docId)) {
    issues.push(`معرف المستند غير مطابق لقواعد isValidId: ${docId}`);
  }
  return issues;
}

function estimateLocalStorageKb(): { usedKb: number; quotaPauseRaw: string | null } {
  if (typeof window === 'undefined') return { usedKb: 0, quotaPauseRaw: null };
  let chars = 0;
  let quotaPauseRaw: string | null = null;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i) || '';
      const v = window.localStorage.getItem(k) || '';
      chars += k.length + v.length;
      if (k === 'amh_firestore_quota_pause_v1') quotaPauseRaw = v;
    }
  } catch {
    // ignore
  }
  return { usedKb: Math.round((chars * 2) / 1024), quotaPauseRaw };
}

function toSample(
  col: 'invoices' | 'vouchers',
  id: string,
  rec: Record<string, unknown>,
  reason?: string
): DiagnosticDocSample {
  return {
    id,
    col,
    docNo: String((col === 'invoices' ? rec.invoiceNo : rec.voucherNo) || id),
    date: String(rec.date || ''),
    amount: Number(col === 'invoices' ? rec.total : rec.totalAmount) || 0,
    currency: String(rec.currency || 'YER'),
    partyName: String(rec.partyName || rec.description || '-').slice(0, 48),
    sourcePlatform: typeof rec.sourcePlatform === 'string' ? rec.sourcePlatform : undefined,
    recordedBy: typeof rec.recordedBy === 'string' ? rec.recordedBy : undefined,
    updatedAtText: formatTsShort(rec.updatedAt || rec.createdAt),
    reason,
  };
}

function extractTrailingNum(code?: string): number {
  const m = String(code || '').match(/(\d+)(?!.*\d)/);
  return m ? Number(m[1]) || 0 : 0;
}

function sortDocsLatest<T extends { id: string }>(
  list: Array<{ id: string; data: Record<string, unknown> }>,
  col: 'invoices' | 'vouchers'
): Array<{ id: string; data: Record<string, unknown> }> {
  return [...list].sort((a, b) => {
    const da = String(a.data.date || '');
    const dbDate = String(b.data.date || '');
    if (da !== dbDate) return dbDate.localeCompare(da);
    const tsa = extractTimestampMs(a.data.createdAt) || extractTimestampMs(a.data.updatedAt);
    const tsb = extractTimestampMs(b.data.createdAt) || extractTimestampMs(b.data.updatedAt);
    if (tsa !== tsb) return tsb - tsa;
    const noA = String((col === 'invoices' ? a.data.invoiceNo : a.data.voucherNo) || '');
    const noB = String((col === 'invoices' ? b.data.invoiceNo : b.data.voucherNo) || '');
    return extractTrailingNum(noB) - extractTrailingNum(noA);
  });
}

function isInLastDays(rec: Record<string, unknown>, cutoffIso: string, cutoffMs: number): boolean {
  const d = String(rec.date || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d >= cutoffIso) return true;
  const ts = Math.max(extractTimestampMs(rec.updatedAt), extractTimestampMs(rec.createdAt));
  return ts >= cutoffMs;
}

function buildWindowComparison(
  col: 'invoices' | 'vouchers',
  daysWindow: number,
  cutoffIso: string,
  cutoffMs: number,
  todayStr: string,
  localRows: Array<{ id: string; data: Record<string, unknown> }>,
  cacheRows: Array<{ id: string; data: Record<string, unknown> }>,
  cloudRows: Array<{ id: string; data: Record<string, unknown> }> | null,
  relayRows: Array<{ id: string; data: Record<string, unknown> }> | null,
  pendingPathsSet: Set<string>
): RecentWindowComparison {
  const localRecent = localRows.filter((r) => isInLastDays(r.data, cutoffIso, cutoffMs));
  const cacheRecent = cacheRows.filter((r) => isInLastDays(r.data, cutoffIso, cutoffMs));
  const cloudRecent = cloudRows ? cloudRows.filter((r) => isInLastDays(r.data, cutoffIso, cutoffMs)) : null;
  const relayRecent = relayRows ? relayRows.filter((r) => isInLastDays(r.data, cutoffIso, cutoffMs)) : null;

  const localMap = new Map(localRows.map((r) => [r.id, r.data]));
  const cloudMap = cloudRows ? new Map(cloudRows.map((r) => [r.id, r.data])) : null;

  const missingInLocal: DiagnosticDocSample[] = [];
  if (cloudRecent) {
    for (const row of sortDocsLatest(cloudRecent, col)) {
      if (!localMap.has(row.id)) {
        missingInLocal.push(toSample(col, row.id, row.data, 'موجود بالسحابة وغير موجود بهذا الجهاز'));
      }
    }
  }

  const missingInCloud: DiagnosticDocSample[] = [];
  if (cloudMap) {
    for (const row of sortDocsLatest(localRecent, col)) {
      if (!cloudMap.has(row.id)) {
        const isPending = pendingPathsSet.has(`${col}/${row.id}`);
        missingInCloud.push(
          toSample(
            col,
            row.id,
            row.data,
            isPending
              ? 'موجود محلياً داخل طابور الرفع ولم يصل للسحابة بعد'
              : 'موجود محلياً فقط وخارج طابور الرفع (لن يُرفع تلقائياً!)'
          )
        );
      }
    }
  }

  const inPendingQueue: DiagnosticDocSample[] = [];
  for (const row of sortDocsLatest(localRows, col)) {
    if (pendingPathsSet.has(`${col}/${row.id}`)) {
      inPendingQueue.push(toSample(col, row.id, row.data, 'بانتظار الرفع السحابي'));
    }
  }

  const futureDated: DiagnosticDocSample[] = [];
  for (const row of localRows) {
    const d = String(row.data.date || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > todayStr) {
      futureDated.push(toSample(col, row.id, row.data, `تاريخ مستقبلي (${d} > ${todayStr}) قد يدفن الفواتير الحديثة`));
    }
  }

  const latestLocal = sortDocsLatest(localRows, col)[0];
  const latestCloud = cloudRows ? sortDocsLatest(cloudRows, col)[0] : undefined;

  return {
    daysWindow,
    cutoffDate: cutoffIso,
    localCount: localRecent.length,
    cacheCount: cacheRecent.length,
    cloudCount: cloudRecent ? cloudRecent.length : null,
    relayCount: relayRecent ? relayRecent.length : null,
    localAllCount: localRows.length,
    cloudAllCount: cloudRows ? cloudRows.length : null,
    latestLocalNo: latestLocal ? String((col === 'invoices' ? latestLocal.data.invoiceNo : latestLocal.data.voucherNo) || latestLocal.id) : '-',
    latestLocalDate: latestLocal ? String(latestLocal.data.date || '-') : '-',
    latestCloudNo: latestCloud ? String((col === 'invoices' ? latestCloud.data.invoiceNo : latestCloud.data.voucherNo) || latestCloud.id) : '-',
    latestCloudDate: latestCloud ? String(latestCloud.data.date || '-') : '-',
    missingInLocal: missingInLocal.slice(0, 30),
    missingInCloud: missingInCloud.slice(0, 30),
    inPendingQueue: inPendingQueue.slice(0, 30),
    futureDated: futureDated.slice(0, 10),
  };
}

export async function runFullSyncDiagnosticSimulator(params: {
  uid?: string | null;
  onProgress?: (stepLabel: string, pct: number) => void;
}): Promise<SyncDiagnosticReport> {
  const onProgress = params.onProgress || (() => {});
  const identity = getOrCreateDeviceIdentity();
  const deviceRole = getDeviceSyncRole(identity.platform);
  const authUser = auth.currentUser;
  const uid = params.uid || authUser?.uid || '';
  const email = authUser?.email || '';
  const daysWindow = 4; // covers full last 3 days + timezone buffer
  const cutoffIso = getCutoffDateIso(daysWindow);
  const cutoffMs = Date.now() - daysWindow * 24 * 60 * 60 * 1000;
  const todayStr = realTodayISO();

  const checks: DiagnosticCheckItem[] = [];
  const rootCauses: SyncDiagnosticReport['rootCauses'] = [];

  onProgress('1/8 فحص هوية الحساب والاتصال...', 12);
  await hydrateEmbeddedDesktopDb();
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const isAuthedMatch = Boolean(uid && authUser && authUser.uid === uid);
  let idTokenOk = false;
  let idTokenErr = '';
  if (authUser && isOnline) {
    try {
      const tok = await withTimeout(authUser.getIdToken(), 7000, 'جلب رمز الدخول');
      idTokenOk = Boolean(tok && tok.length > 40);
    } catch (e) {
      idTokenErr = e instanceof Error ? e.message : String(e);
    }
  }
  checks.push({
    id: 'auth',
    title: 'هوية حساب Google ورمز الدخول',
    status: !isOnline ? 'critical' : !isAuthedMatch || !idTokenOk ? 'critical' : 'ok',
    summary: !isOnline
      ? 'الجهاز غير متصل بالإنترنت'
      : !isAuthedMatch
      ? 'الجلسة غير مربوطة بنفس حساب السحابة'
      : !idTokenOk
      ? 'تعذر تجديد رمز الدخول (Firebase ID Token)'
      : `متصل وموثّق (${email || uid.slice(0, 8)})`,
    details: [
      `الإصدار: v${LATEST_APP_VERSION} · المنصة: ${identity.platform} (${deviceRole === 'pc_primary' ? 'كمبيوتر' : 'هاتف'})`,
      `UID: ${uid || 'غير متوفر'}`,
      `حالة الشبكة: ${isOnline ? 'متصل' : 'غير متصل'}`,
      idTokenErr ? `خطأ رمز الدخول: ${idTokenErr}` : `رمز التوثيق للـ Relay: ${idTokenOk ? 'سليم ✓' : 'غير جاهز'}`,
    ],
  });
  if (!isOnline) {
    rootCauses.push({
      severity: 'critical',
      title: 'الجهاز غير متصل بالإنترنت',
      detail: 'لا يمكن سحب أو رفع فواتير آخر 3 أيام بدون إنترنت.',
    });
  } else if (!isAuthedMatch) {
    rootCauses.push({
      severity: 'critical',
      title: 'عدم تطابق حساب Google مع مساحة العمل',
      detail: 'الحساب المفتوح يعمل محلياً أو بحساب مختلف عن حساب السحابة، لذلك لا يتصل بقاعدة البيانات المشتركة.',
    });
  }

  onProgress('2/8 فحص حصة السحابة ومساحة التخزين...', 25);
  const { usedKb, quotaPauseRaw } = estimateLocalStorageKb();
  const quotaPaused = isFirestoreQuotaPaused();
  checks.push({
    id: 'quota',
    title: 'حالة حصة Firestore ومساحة المتصفح',
    status: quotaPaused ? 'critical' : usedKb > 4000 ? 'warning' : 'ok',
    summary: quotaPaused
      ? 'اتصال Firestore موقوف مؤقتاً بسبب قفل الحصة اليومية'
      : `Firestore نشط · localStorage: ${usedKb} KB`,
    details: [
      `حالة القفل (isFirestoreQuotaPaused): ${quotaPaused ? 'مقفول ⛔' : 'مفتوح ✓'}`,
      quotaPauseRaw ? `بيانات القفل المحفوظة: ${quotaPauseRaw}` : 'لا يوجد قفل محفوظ',
      `استخدام localStorage التقريبي: ${usedKb} KB`,
    ],
  });
  if (quotaPaused) {
    rootCauses.push({
      severity: 'critical',
      title: 'Firestore موقوف بسبب قفل الحصة اليومية',
      detail: 'المزامنة كانت تُظهر «تمت» اعتماداً على الـ Relay فقط بينما قراءة/كتابة Firestore متوقفة تماماً.',
    });
  }

  onProgress('3/8 فحص ساعة الجهاز والتاريخ المثبّت والـ Watermarks...', 38);
  const localSnap = uid ? readEmbeddedWorkspaceData(uid) : null;
  const pinnedEnabled = Boolean(localSnap?.settings?.pinnedDateEnabled);
  const pinnedDate = String(localSnap?.settings?.pinnedDate || '');
  const nowMs = Date.now();
  const invWatermark = uid ? getDeltaWatermark(uid, 'invoices') : 0;
  const vchWatermark = uid ? getDeltaWatermark(uid, 'vouchers') : 0;
  const watermarkFuture = invWatermark > nowMs + 5 * 60_000 || vchWatermark > nowMs + 5 * 60_000;
  const activeUiDate = todayISO();

  let remoteSettingsInfo = 'لم يُفحص';
  let remoteSyncStamp = '';
  let remoteRestoreAt = '';
  let serverQuotaErrorHit = false;
  let serverProbeError = '';
  if (isOnline && isAuthedMatch && uid) {
    try {
      const sSnap = await withTimeout(getDocFromServer(doc(db, 'settings', uid)), 9000, 'settings');
      if (sSnap.exists()) {
        const sData = sSnap.data() as Record<string, unknown>;
        remoteSyncStamp = String(sData.lastCloudSyncAt || '');
        remoteRestoreAt = String(sData.lastBackupRestoreAt || '');
        const srvUpdMs = extractTimestampMs(sData.updatedAt);
        const clockDiffMin = srvUpdMs ? Math.round((nowMs - srvUpdMs) / 60_000) : 0;
        remoteSettingsInfo = `آخر بصمة مزامنة: ${remoteSyncStamp || 'فارغة'} · فرق الساعة عن آخر تحديث: ${clockDiffMin} دقيقة`;
      } else {
        remoteSettingsInfo = 'مستند الإعدادات غير موجود في السحابة';
      }
    } catch (e) {
      if (isQuotaExceededError(e)) {
        serverQuotaErrorHit = true;
        serverProbeError = 'بلغ الخادم حد الحصة اليومية المجانية (resource-exhausted)';
      } else {
        serverProbeError = e instanceof Error ? e.message : String(e);
      }
      remoteSettingsInfo = `تعذر قراءة settings: ${serverProbeError}`;
    }
  }

  checks.push({
    id: 'clock_watermarks',
    title: 'ساعة الجهاز والتاريخ المثبّت ومؤشرات المزامنة (Watermarks)',
    status: watermarkFuture || serverQuotaErrorHit ? 'critical' : pinnedEnabled ? 'warning' : 'ok',
    summary: watermarkFuture
      ? 'مؤشر المزامنة (Watermark) مضبوط على وقت مستقبلي — يخفي العمليات الجديدة!'
      : pinnedEnabled
      ? `تنبيه: التاريخ المثبّت مفعّل على (${pinnedDate || activeUiDate})`
      : `ساعة الجهاز: ${todayStr} · مؤشرات المزامنة طبيعية`,
    details: [
      `تاريخ النظام الحقيقي: ${todayStr} · تاريخ الفواتير النشط: ${activeUiDate}`,
      `التاريخ المثبّت: ${pinnedEnabled ? `مفعّل (${pinnedDate})` : 'غير مفعّل'}`,
      `Watermark الفواتير: ${invWatermark ? formatSyncTimestamp(new Date(invWatermark)) : 'غير مضبوط (0)'}`,
      `Watermark السندات: ${vchWatermark ? formatSyncTimestamp(new Date(vchWatermark)) : 'غير مضبوط (0)'}`,
      remoteSettingsInfo,
      remoteRestoreAt ? `آخر استعادة نسخة احتياطية بالسحابة: ${remoteRestoreAt}` : 'لا يوجد ختم استعادة سابق',
    ],
  });
  if (watermarkFuture) {
    rootCauses.push({
      severity: 'critical',
      title: 'مؤشر المزامنة (Watermark) في المستقبل',
      detail: 'استعلامات الدلتا تبحث عن مستندات أحدث من هذا التاريخ المستقبلي، لذا تتجاهل فواتير وسندات آخر 3 أيام! اضغط زر «إعادة ضبط ومزامنة شاملة آمنة».',
    });
  }
  if (pinnedEnabled) {
    rootCauses.push({
      severity: 'warning',
      title: `التاريخ المثبّت مفعّل على (${pinnedDate || activeUiDate})`,
      detail: 'قد تكون الفواتير أو السندات الجديدة قد حُفظت تحت هذا التاريخ بدلاً من تاريخ اليوم، فراجع ذلك التاريخ أو أطفئ التثبيت.',
    });
  }
  if (serverQuotaErrorHit) {
    rootCauses.push({
      severity: 'critical',
      title: 'رفض خادم Firestore بسبب بلوغ الحصة اليومية المجانية',
      detail: 'قاعدة البيانات أرجعت resource-exhausted. تتجدد الحصة يومياً منتصف الليل بتوقيت المحيط الهادئ أو بالترقية.',
    });
  }

  onProgress('4/8 مقارنة فواتير وسندات آخر 3 أيام (محلي / كاش / سحابة)...', 52);
  const localInvRows = (localSnap?.invoices || []).map((inv) => ({
    id: inv.id,
    data: inv as unknown as Record<string, unknown>,
  }));
  const localVchRows = (localSnap?.vouchers || []).map((v) => ({
    id: v.id,
    data: v as unknown as Record<string, unknown>,
  }));

  let cacheInvRows: Array<{ id: string; data: Record<string, unknown> }> = [];
  let cacheVchRows: Array<{ id: string; data: Record<string, unknown> }> = [];
  if (uid) {
    try {
      const cInv = await withTimeout(getDocsFromCache(query(collection(db, 'invoices'), where('ownerId', '==', uid))), 6000, 'cache:invoices');
      cacheInvRows = cInv.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
    } catch { /* ignore */ }
    try {
      const cVch = await withTimeout(getDocsFromCache(query(collection(db, 'vouchers'), where('ownerId', '==', uid))), 6000, 'cache:vouchers');
      cacheVchRows = cVch.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
    } catch { /* ignore */ }
  }

  let cloudInvRows: Array<{ id: string; data: Record<string, unknown> }> | null = null;
  let cloudVchRows: Array<{ id: string; data: Record<string, unknown> }> | null = null;
  let cloudReadErr = '';
  if (isOnline && isAuthedMatch && uid && !serverQuotaErrorHit) {
    try {
      const [sInv, sVch] = await Promise.all([
        withTimeout(getDocsFromServer(query(collection(db, 'invoices'), where('ownerId', '==', uid))), 18_000, 'server:invoices'),
        withTimeout(getDocsFromServer(query(collection(db, 'vouchers'), where('ownerId', '==', uid))), 18_000, 'server:vouchers'),
      ]);
      cloudInvRows = sInv.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
      cloudVchRows = sVch.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
    } catch (e) {
      cloudReadErr = e instanceof Error ? e.message : String(e);
      if (isQuotaExceededError(e)) {
        serverQuotaErrorHit = true;
      }
    }
  }

  onProgress('5/8 فحص قناة المزامنة المباشرة (Relay)...', 68);
  let relayReachable = false;
  let relayHttpError: string | undefined;
  let relayLatestSeq = 0;
  let relayPeerSummary: RelayPeerSummary | null = null;
  let relayInvRows: Array<{ id: string; data: Record<string, unknown> }> | null = null;
  let relayVchRows: Array<{ id: string; data: Record<string, unknown> }> | null = null;
  const clientSeq = uid ? getStoredRelaySeq(uid) : 0;

  if (isOnline && isAuthedMatch && uid) {
    try {
      const rRes = await withTimeout(pullRelaySince(uid, 0, undefined, true), 9000, 'Relay');
      if (rRes && rRes.ok) {
        relayReachable = true;
        relayLatestSeq = rRes.latestSeq || 0;
        relayPeerSummary = rRes.peerSummary || null;
        if (rRes.collections) {
          relayInvRows = (rRes.collections.invoices || [])
            .filter((it) => it.op !== 'delete' && it.data)
            .map((it) => ({ id: it.id, data: it.data }));
          relayVchRows = (rRes.collections.vouchers || [])
            .filter((it) => it.op !== 'delete' && it.data)
            .map((it) => ({ id: it.id, data: it.data }));
        } else {
          relayInvRows = [];
          relayVchRows = [];
        }
      } else {
        relayHttpError = 'استجابة فارغة أو غير مصرح بها من خادم الـ Relay (تحقق من النشر أو التوكن)';
      }
    } catch (e) {
      relayHttpError = e instanceof Error ? e.message : String(e);
    }
  }

  const colCountsSummary = relayPeerSummary?.collectionCounts
    ? Object.entries(relayPeerSummary.collectionCounts)
        .filter(([, cnt]) => Number(cnt) > 0)
        .map(([col, cnt]) => `${col}:${cnt}`)
        .join(' · ')
    : '';
  const relayLagDetected =
    relayReachable &&
    relayPeerSummary &&
    (relayInvRows?.length || 0) === 0 &&
    (localInvRows.length > 0 || (cloudInvRows?.length || 0) > 0);

  checks.push({
    id: 'relay',
    title: 'قناة المزامنة المباشرة (Relay /api/sync)',
    status: !relayReachable ? 'warning' : relayLatestSeq === 0 || relayLagDetected ? 'warning' : 'ok',
    summary: !relayReachable
      ? 'تعذر الوصول لقناة الـ Relay'
      : relayLagDetected
      ? `متصلة · ولكن فواتير الـ Relay ناقصة (${relayInvRows?.length ?? 0}) مقابل (${Math.max(localInvRows.length, cloudInvRows?.length || 0)})`
      : `متصلة ✓ · seq=${relayLatestSeq} (جهازك=${clientSeq})`,
    details: [
      relayHttpError ? `سبب التعذر: ${relayHttpError}` : `حالة الاتصال: متصلة`,
      `الكمبيوتر: ${relayPeerSummary?.pcOnlineNow ? 'متصل الآن ✓' : 'غير متصل حالياً'} (${relayPeerSummary?.pcCaughtUp ? 'مواكب ✓' : 'غير مواكب'})`,
      `الهاتف: ${relayPeerSummary?.mobileOnlineNow ? 'متصل الآن ✓' : 'غير متصل حالياً'} (${relayPeerSummary?.mobileCaughtUp ? 'مواكب ✓' : 'متأخر'})`,
      `سجلات محفوظة داخل الـ Relay: ${relayPeerSummary?.businessDocsCount ?? 0}`,
      `فواتير الـ Relay: ${relayInvRows ? relayInvRows.length : '-'} · سندات الـ Relay: ${relayVchRows ? relayVchRows.length : '-'}`,
      colCountsSummary ? `توزيع المجموعات بالـ Relay: ${colCountsSummary}` : 'توزيع المجموعات بالـ Relay: فارغ',
    ],
  });
  if (relayLagDetected) {
    rootCauses.push({
      severity: 'warning',
      title: 'خادم الترحيل المباشر (Relay) لا يحتوي على الفواتير بعد',
      detail: 'افتح النظام على الكمبيوتر واضغط «مزامنة الآن» ليتم ضخ كامل الفواتير والأصناف والسندات عبر القناة المباشرة ليتمكن الهاتف من جلبها فوراً.',
    });
  }

  const pendingOps = uid ? getPendingCloudOps(uid) : [];
  const pendingPathsSet = new Set(pendingOps.map((p) => p.path));

  const invoicesWindow = buildWindowComparison(
    'invoices',
    daysWindow,
    cutoffIso,
    cutoffMs,
    todayStr,
    localInvRows,
    cacheInvRows,
    cloudInvRows,
    relayInvRows,
    pendingPathsSet
  );
  const vouchersWindow = buildWindowComparison(
    'vouchers',
    daysWindow,
    cutoffIso,
    cutoffMs,
    todayStr,
    localVchRows,
    cacheVchRows,
    cloudVchRows,
    relayVchRows,
    pendingPathsSet
  );

  const missingCloudTotal = invoicesWindow.missingInLocal.length + vouchersWindow.missingInLocal.length;
  const unpushedLocalTotal = invoicesWindow.missingInCloud.length + vouchersWindow.missingInCloud.length;
  const unqueuedMissingTotal =
    invoicesWindow.missingInCloud.filter((d) => !pendingPathsSet.has(`invoices/${d.id}`)).length +
    vouchersWindow.missingInCloud.filter((d) => !pendingPathsSet.has(`vouchers/${d.id}`)).length;

  checks.push({
    id: 'compare_3days',
    title: `مقارنة فواتير وسندات آخر ${daysWindow} أيام (منذ ${cutoffIso})`,
    status: cloudReadErr
      ? 'critical'
      : missingCloudTotal > 0 || unpushedLocalTotal > 0
      ? 'critical'
      : 'ok',
    summary: cloudReadErr
      ? `فشلت قراءة السحابة مباشرة: ${cloudReadErr.slice(0, 80)}`
      : missingCloudTotal > 0
      ? `يوجد ${invoicesWindow.missingInLocal.length} فاتورة و ${vouchersWindow.missingInLocal.length} سند في السحابة غير ظاهرة بالجهاز!`
      : unpushedLocalTotal > 0
      ? `يوجد ${invoicesWindow.missingInCloud.length} فاتورة و ${vouchersWindow.missingInCloud.length} سند بهذا الجهاز ولم تصل للسحابة!`
      : `تطابق كامل في السجلات الحديثة (${invoicesWindow.localCount} فاتورة · ${vouchersWindow.localCount} سند)`,
    details: [
      `الفواتير (الإجمالي): الجهاز ${invoicesWindow.localAllCount} · السحابة ${invoicesWindow.cloudAllCount ?? '?'} · آخر فاتورة محلياً ${invoicesWindow.latestLocalNo} (${invoicesWindow.latestLocalDate}) · سحابياً ${invoicesWindow.latestCloudNo} (${invoicesWindow.latestCloudDate})`,
      `السندات (الإجمالي): الجهاز ${vouchersWindow.localAllCount} · السحابة ${vouchersWindow.cloudAllCount ?? '?'} · آخر سند محلياً ${vouchersWindow.latestLocalNo} (${vouchersWindow.latestLocalDate}) · سحابياً ${vouchersWindow.latestCloudNo} (${vouchersWindow.latestCloudDate})`,
      `معلّق في طابور الرفع الآن: ${pendingOps.length} عملية`,
    ],
  });

  if (missingCloudTotal > 0) {
    rootCauses.push({
      severity: 'critical',
      title: `توجد عمليات حديثة في السحابة لم تنزل لهذا الجهاز (${invoicesWindow.missingInLocal.length} فاتورة · ${vouchersWindow.missingInLocal.length} سند)`,
      detail: 'هذا يؤكد أن البيانات موجودة بالسحابة لكن المزامنة لم تسحبها بسبب Watermark أو قفل الحصة أو كاش قديم. اضغط «إعادة سحب ومزامنة شاملة آمنة».',
    });
  }
  if (unpushedLocalTotal > 0) {
    rootCauses.push({
      severity: 'critical',
      title: `توجد عمليات محلية لم تُرفع للسحابة بعد (${invoicesWindow.missingInCloud.length} فاتورة · ${vouchersWindow.missingInCloud.length} سند)`,
      detail:
        unqueuedMissingTotal > 0
          ? `منها ${unqueuedMissingTotal} سجل خارج طابور الرفع تماماً (لن يُرفع إلا بالزر أدناه «رفع السجلات المفقودة للسحابة»)!`
          : 'موجودة داخل طابور الرفع بانتظار رفع ناجح للسحابة.',
    });
  }
  if (
    invoicesWindow.localCount === 0 &&
    (invoicesWindow.cloudCount ?? 0) === 0 &&
    vouchersWindow.localCount === 0 &&
    (vouchersWindow.cloudCount ?? 0) === 0 &&
    !cloudReadErr &&
    !quotaPaused
  ) {
    rootCauses.push({
      severity: 'warning',
      title: 'السحابة وهذا الجهاز كلاهما لا يحتويان على فواتير أو سندات بتاريخ آخر 3 أيام',
      detail: 'هذا يعني أن الفواتير والسندات إما ما زالت محلياً على الجهاز الآخر ولم تُرفع منه بعد، أو حُفظت تحت حساب Google آخر، أو تحت تاريخ مختلف (مثل التاريخ المثبّت). شغّل هذا المحاكي على الجهاز الذي أُدخلت فيه العمليات!',
    });
  }

  onProgress('6/8 فحص مطابقة السجلات لقواعد أمان Firestore...', 80);
  const rulesViolations: RulesViolationItem[] = [];
  if (uid) {
    const checkCutoffIso = getCutoffDateIso(14);
    const checkCutoffMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
    for (const r of localInvRows) {
      if (!isInLastDays(r.data, checkCutoffIso, checkCutoffMs) && !pendingPathsSet.has(`invoices/${r.id}`)) continue;
      const issues = validateInvoiceForRules(r.data, r.id, uid);
      if (issues.length > 0) {
        rulesViolations.push({
          col: 'invoices',
          id: r.id,
          docNo: String(r.data.invoiceNo || r.id),
          date: String(r.data.date || ''),
          issues,
        });
      }
    }
    for (const r of localVchRows) {
      if (!isInLastDays(r.data, checkCutoffIso, checkCutoffMs) && !pendingPathsSet.has(`vouchers/${r.id}`)) continue;
      const issues = validateVoucherForRules(r.data, r.id, uid);
      if (issues.length > 0) {
        rulesViolations.push({
          col: 'vouchers',
          id: r.id,
          docNo: String(r.data.voucherNo || r.id),
          date: String(r.data.date || ''),
          issues,
        });
      }
    }
  }
  checks.push({
    id: 'rules_dry_run',
    title: 'محاكي قواعد أمان Firestore (فحص سبب رفض الرفع)',
    status: rulesViolations.length > 0 ? 'critical' : 'ok',
    summary:
      rulesViolations.length > 0
        ? `تم اكتشاف ${rulesViolations.length} مستند سيُرفض من Firestore Rules!`
        : 'جميع الفواتير والسندات الحديثة مطابقة لقواعد Firestore ✓',
    details:
      rulesViolations.length > 0
        ? rulesViolations.slice(0, 8).map((v) => `${v.col === 'invoices' ? 'فاتورة' : 'سند'} ${v.docNo}: ${v.issues.join(' | ')}`)
        : ['تم فحص الحقول الإلزامية، أطوال النصوص، العملات، الصناديق، sourcePlatform، و recordedBy.'],
  });
  if (rulesViolations.length > 0) {
    rootCauses.push({
      severity: 'critical',
      title: `توجد ${rulesViolations.length} عملية ترفضها قواعد أمان السحابة`,
      detail: `أول مثال: ${rulesViolations[0].docNo} — ${rulesViolations[0].issues.join(' · ')}`,
    });
  }

  onProgress('7/8 فحص الحسابات الأخرى والنسخ الاحتياطية...', 92);
  const otherScan = uid
    ? await scanOtherOwnerRecordsInLocalDb(uid)
    : { otherOwnerIds: [], invoices: 0, vouchers: 0, parties: 0, products: 0, repairs: 0, installments: 0, total: 0 };
  let latestLocalBackupInfo = 'لا توجد نسخ محلية';
  if (uid) {
    try {
      const snaps = await listLocalBackupSnapshots(uid);
      if (snaps.length > 0) {
        const s = snaps[0];
        latestLocalBackupInfo = `آخر نسخة محلية: ${s.backupDate} ${s.backupTime} (${s.counts?.invoices ?? 0} فاتورة · ${s.counts?.vouchers ?? 0} سند)`;
      }
    } catch { /* ignore */ }
  }
  checks.push({
    id: 'other_owners',
    title: 'فحص وجود بيانات تحت حساب Google آخر في نفس الجهاز',
    status: otherScan.total > 0 ? 'warning' : 'ok',
    summary:
      otherScan.total > 0
        ? `تم العثور على ${otherScan.invoices} فاتورة و ${otherScan.vouchers} سند تحت حساب مختلف!`
        : 'لا توجد سجلات معزولة تحت حساب آخر ✓',
    details: [
      otherScan.total > 0
        ? `معرفات الحسابات الأخرى: ${otherScan.otherOwnerIds.join(', ')}`
        : 'كل السجلات المحلية تتبع نفس الحساب الحالي.',
      latestLocalBackupInfo,
    ],
  });
  if (otherScan.total > 0) {
    rootCauses.push({
      severity: 'warning',
      title: 'توجد فواتير/سندات محفوظة محلياً تحت حساب Google مختلف',
      detail: `${otherScan.invoices} فاتورة و ${otherScan.vouchers} سند مخزنة تحت UID آخر في هذا الجهاز ولا تظهر في الحساب الحالي.`,
    });
  }

  const futureTotal = invoicesWindow.futureDated.length + vouchersWindow.futureDated.length;
  checks.push({
    id: 'future_dates',
    title: 'فحص التواريخ المستقبلية التي قد تخفي أحدث العمليات',
    status: futureTotal > 0 ? 'warning' : 'ok',
    summary:
      futureTotal > 0
        ? `يوجد ${futureTotal} مستند بتاريخ مستقبلي يتصدر القائمة`
        : 'لا توجد مستندات بتواريخ مستقبلية ✓',
    details:
      futureTotal > 0
        ? [...invoicesWindow.futureDated, ...vouchersWindow.futureDated]
            .slice(0, 6)
            .map((d) => `${d.docNo} (${d.date})`)
        : ['ترتيب الفواتير والسندات يظهر الأحدث بشكل صحيح.'],
  });

  if (rootCauses.length === 0) {
    rootCauses.push({
      severity: 'ok',
      title: 'لم يُرصد عطل في المزامنة على هذا الجهاز ✓',
      detail: 'الحساب والاتصال والسحابة متطابقة. إذا ما زالت فواتير آخر 3 أيام غير ظاهرة، افتح هذا المحاكي على الجهاز الآخر الذي أُدخلت منه الفواتير للتأكد من أنها رُفعت من هناك.',
    });
  }

  const overallStatus: DiagnosticSeverity = rootCauses.some((c) => c.severity === 'critical')
    ? 'critical'
    : rootCauses.some((c) => c.severity === 'warning')
    ? 'warning'
    : 'ok';

  const ranAt = formatSyncTimestamp(new Date());
  const rawLines = [
    `=== تقرير محاكي فحص المزامنة الشامل (AMH v${LATEST_APP_VERSION}) ===`,
    `الوقت: ${ranAt} | المنصة: ${identity.platform} (${deviceRole}) | البريد: ${email || '-'}`,
    `UID: ${uid || '-'} | الحالة العامة: ${overallStatus.toUpperCase()}`,
    '',
    '--- الأسباب الجذرية المكتشفة ---',
    ...rootCauses.map((c, i) => `${i + 1}. [${c.severity.toUpperCase()}] ${c.title}: ${c.detail}`),
    '',
    `--- مقارنة آخر ${daysWindow} أيام (منذ ${cutoffIso}) ---`,
    `الفواتير: محلي=${invoicesWindow.localCount}/${invoicesWindow.localAllCount} | كاش=${invoicesWindow.cacheCount} | سحابة=${invoicesWindow.cloudCount ?? '?'}/${invoicesWindow.cloudAllCount ?? '?'} | Relay=${invoicesWindow.relayCount ?? '?'} | آخر محلي=${invoicesWindow.latestLocalNo} (${invoicesWindow.latestLocalDate}) | آخر سحابي=${invoicesWindow.latestCloudNo} (${invoicesWindow.latestCloudDate})`,
    `السندات: محلي=${vouchersWindow.localCount}/${vouchersWindow.localAllCount} | كاش=${vouchersWindow.cacheCount} | سحابة=${vouchersWindow.cloudCount ?? '?'}/${vouchersWindow.cloudAllCount ?? '?'} | Relay=${vouchersWindow.relayCount ?? '?'} | آخر محلي=${vouchersWindow.latestLocalNo} (${vouchersWindow.latestLocalDate}) | آخر سحابي=${vouchersWindow.latestCloudNo} (${vouchersWindow.latestCloudDate})`,
    `غير موجود محلياً: ${missingCloudTotal} | غير مرفوع للسحابة: ${unpushedLocalTotal} | طابور الرفع المعلّق: ${pendingOps.length}`,
    '',
    '--- تفاصيل الفحوصات ---',
    ...checks.flatMap((ch) => [`[${ch.status.toUpperCase()}] ${ch.title}: ${ch.summary}`, ...ch.details.map((d) => `   - ${d}`)]),
  ];

  onProgress('اكتمل الفحص الشامل ✓', 100);

  return {
    ranAt,
    appVersion: LATEST_APP_VERSION,
    platform: identity.platform,
    deviceRole,
    uid,
    email,
    overallStatus,
    rootCauses,
    checks,
    invoicesWindow,
    vouchersWindow,
    rulesViolations,
    relayInfo: {
      reachable: relayReachable,
      httpError: relayHttpError,
      latestSeq: relayLatestSeq,
      clientSeq,
      peerSummary: relayPeerSummary,
    },
    otherOwnerDocs: {
      total: otherScan.total,
      invoices: otherScan.invoices,
      vouchers: otherScan.vouchers,
      otherOwnerIds: otherScan.otherOwnerIds,
    },
    pendingCount: pendingOps.length,
    rawTextReport: rawLines.join('\n'),
  };
}
