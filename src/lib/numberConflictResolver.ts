import { doc, increment, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  commitOfflineSafe,
  db,
  isFirestoreQuotaPaused,
  isQuotaExceededError,
  markFirestoreQuotaPaused,
} from './firebase';
import {
  type EmbeddedBatchOp,
  enqueuePendingCloudOps,
  getEmbeddedLocalModeUid,
  getPrimaryDoc,
  localCommitBatch,
} from './embeddedDesktopDb';
import { enqueueRelayPush, type SyncRelayOp } from './realtimeSyncRelay';
import { isPhoneReadOnlyMode } from './appMode';
import { formatSyncTimestamp, getOrCreateDeviceIdentity } from './syncEngine';
import {
  Account,
  convertToBase,
  formatMoney,
  ImeiRecord,
  Invoice,
  NumberConflictEvent,
  Party,
  Product,
  RuntimePlatform,
  Voucher,
} from '../types/amh';

function clampStr(val: string | undefined, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function normalizeDocNo(no: string | undefined): string {
  return (no ?? '').trim().toUpperCase();
}

function atomicIncrementCompat(delta: number) {
  const num = Number((Number(delta) || 0).toFixed(2));
  const fv = increment(num) as unknown as Record<string, unknown>;
  if (fv && typeof fv === 'object' && typeof fv._operand !== 'number') {
    try {
      fv._operand = num;
    } catch {
      // Frozen object in some runtimes
    }
  }
  return fv as unknown as ReturnType<typeof increment>;
}

function stripUndefinedPlain(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(stripUndefinedPlain).filter((x) => x !== undefined);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v === undefined) continue;
    const cleaned = stripUndefinedPlain(v);
    if (cleaned !== undefined) out[k] = cleaned;
  }
  return out;
}

function extractCreatedAtMs(val: unknown): number {
  if (!val) return Number.MAX_SAFE_INTEGER;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      try {
        return obj.toMillis();
      } catch {
        return Number.MAX_SAFE_INTEGER;
      }
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1e6);
    }
  }
  return Number.MAX_SAFE_INTEGER;
}

/**
 * Priority: Computer (Windows EXE / Web / Legacy Desktop) ALWAYS keeps the original number (0).
 * Phone (Android APK / Mobile) gets renumbered on conflict during sync (1).
 */
export function getDeviceConflictPriority(sourcePlatform?: RuntimePlatform): number {
  return sourcePlatform === 'apk' ? 1 : 0;
}

function compareConflictPriority(
  a: { id: string; sourcePlatform?: RuntimePlatform; createdAt?: unknown; date?: string },
  b: { id: string; sourcePlatform?: RuntimePlatform; createdAt?: unknown; date?: string }
): number {
  const pa = getDeviceConflictPriority(a.sourcePlatform);
  const pb = getDeviceConflictPriority(b.sourcePlatform);
  if (pa !== pb) return pa - pb; // Desktop (0) ALWAYS before Mobile (1)

  const ta = extractCreatedAtMs(a.createdAt);
  const tb = extractCreatedAtMs(b.createdAt);
  if (ta !== tb) return ta - tb; // Earlier record keeps original number

  const da = a.date || '';
  const dbStr = b.date || '';
  if (da !== dbStr) return da.localeCompare(dbStr);

  return a.id.localeCompare(b.id);
}

/**
 * Computes the next unique invoice number for a given prefix and year,
 * scanning all existing invoice numbers to avoid collisions even after deletions.
 */
export function getNextUniqueInvoiceNo(
  invoices: Pick<Invoice, 'invoiceNo'>[],
  prefix: string,
  year: number = new Date().getFullYear()
): string {
  const used = new Set(invoices.map((i) => normalizeDocNo(i.invoiceNo)));
  const pattern = new RegExp(`^${prefix}-${year}-(\\d+)$`, 'i');
  let maxSeq = 1000;

  for (const inv of invoices) {
    const m = (inv.invoiceNo || '').trim().match(pattern);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }

  let candidateSeq = Math.max(maxSeq + 1, invoices.length + 1001);
  let candidate = `${prefix}-${year}-${candidateSeq}`;
  while (used.has(normalizeDocNo(candidate))) {
    candidateSeq += 1;
    candidate = `${prefix}-${year}-${candidateSeq}`;
  }
  return candidate;
}

/**
 * Computes the next unique voucher number for a given year,
 * scanning all existing voucher numbers to avoid collisions even after deletions.
 */
export function getNextUniqueVoucherNo(
  vouchers: Pick<Voucher, 'voucherNo'>[],
  year: number = new Date().getFullYear()
): string {
  const used = new Set(vouchers.map((v) => normalizeDocNo(v.voucherNo)));
  const pattern = new RegExp(`^VCH-${year}-(\\d+)$`, 'i');
  let maxSeq = 0;

  for (const v of vouchers) {
    const m = (v.voucherNo || '').trim().match(pattern);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }

  let candidateSeq = Math.max(maxSeq + 1, vouchers.length + 1);
  let candidate = `VCH-${year}-${String(candidateSeq).padStart(3, '0')}`;
  while (used.has(normalizeDocNo(candidate))) {
    candidateSeq += 1;
    candidate = `VCH-${year}-${String(candidateSeq).padStart(3, '0')}`;
  }
  return candidate;
}

/**
 * Allocates a guaranteed unique new number matching the same prefix/year format
 * when a phone document conflicts with a computer document on sync.
 */
export function allocateDifferentSequentialNo(
  conflictingNo: string,
  usedNormalized: Set<string>,
  kind: 'invoice' | 'voucher'
): string {
  const trimmed = (conflictingNo || '').trim();
  const match = trimmed.match(/^(.*?)(\d+)$/);

  if (match) {
    const basePrefix = match[1];
    const digits = match[2];
    const padLen = digits.length;

    // Scan usedNormalized for highest numeric suffix sharing the exact same prefix
    let maxNum = Number(digits) || (kind === 'invoice' ? 1000 : 0);
    const upperPrefix = basePrefix.toUpperCase();
    for (const existing of usedNormalized) {
      if (existing.startsWith(upperPrefix)) {
        const rest = existing.slice(upperPrefix.length);
        if (/^\d+$/.test(rest)) {
          const val = Number(rest);
          if (Number.isFinite(val) && val > maxNum) maxNum = val;
        }
      }
    }

    let nextNum = maxNum + 1;
    let candidate = `${basePrefix}${String(nextNum).padStart(padLen, '0')}`;
    while (usedNormalized.has(normalizeDocNo(candidate))) {
      nextNum += 1;
      candidate = `${basePrefix}${String(nextNum).padStart(padLen, '0')}`;
    }
    const finalNo = candidate.slice(0, 40);
    usedNormalized.add(normalizeDocNo(finalNo));
    return finalNo;
  }

  // Fallback for non-numeric custom reference numbers
  let suffix = 1;
  let candidate = `${trimmed.slice(0, 34)}-M${suffix}`;
  while (usedNormalized.has(normalizeDocNo(candidate))) {
    suffix += 1;
    candidate = `${trimmed.slice(0, 34)}-M${suffix}`;
  }
  usedNormalized.add(normalizeDocNo(candidate));
  return candidate;
}

export interface InvoiceConflictPlan {
  invoice: Invoice;
  oldNo: string;
  newNo: string;
  keeperPlatform: RuntimePlatform;
}

export interface VoucherConflictPlan {
  voucher: Voucher;
  oldNo: string;
  newNo: string;
  keeperPlatform: RuntimePlatform;
}

export interface NumberConflictReversalContext {
  accounts?: Account[];
  parties?: Party[];
  products?: Product[];
  ownerId?: string;
  operatorLabel?: string;
  onMutationsCommitted?: (summary: {
    uid: string;
    hadDelete: boolean;
    deletedPaths: string[];
    confirmedCloud: boolean;
  }) => void;
}

export function detectNumberConflicts(
  invoices: Invoice[],
  vouchers: Voucher[]
): {
  invoicePlans: InvoiceConflictPlan[];
  voucherPlans: VoucherConflictPlan[];
  duplicateInvoiceIds: string[];
  duplicateVoucherIds: string[];
  duplicateInvoiceKeeperByDupId: Record<string, string>;
} {
  const invoicePlans: InvoiceConflictPlan[] = [];
  const voucherPlans: VoucherConflictPlan[] = [];
  const duplicateInvoiceIds: string[] = [];
  const duplicateVoucherIds: string[] = [];
  const duplicateInvoiceKeeperByDupId: Record<string, string> = {};

  const buildInvoiceItemsSig = (inv: Invoice): string =>
    (inv.items || [])
      .map(
        (it) =>
          `${String(it.productId || '').trim()}|${String(it.name || '').trim().toLowerCase()}|${Number(it.qty) || 0}|${Number(it.unitPrice || 0).toFixed(2)}|${String(it.imei || '').trim()}`
      )
      .sort()
      .join('||');

  const isExactInvoiceDuplicate = (a: Invoice, b: Invoice): boolean => {
    if (
      a.invoiceType !== b.invoiceType ||
      a.paymentMethod !== b.paymentMethod ||
      String(a.date || '') !== String(b.date || '') ||
      Math.abs((Number(a.total) || 0) - (Number(b.total) || 0)) > 0.02 ||
      String(a.partyName || '').trim().toLowerCase() !==
        String(b.partyName || '').trim().toLowerCase()
    ) {
      return false;
    }
    if (buildInvoiceItemsSig(a) !== buildInvoiceItemsSig(b)) {
      return false;
    }
    const ta = extractCreatedAtMs(a.createdAt);
    const tb = extractCreatedAtMs(b.createdAt);
    if (ta === Number.MAX_SAFE_INTEGER || tb === Number.MAX_SAFE_INTEGER) {
      return false;
    }
    return Math.abs(ta - tb) <= 120_000;
  };

  const isExactVoucherDuplicate = (a: Voucher, b: Voucher): boolean => {
    if (
      a.voucherType !== b.voucherType ||
      String(a.date || '') !== String(b.date || '') ||
      a.currency !== b.currency ||
      a.cashbox !== b.cashbox ||
      Math.abs((Number(a.totalAmount) || 0) - (Number(b.totalAmount) || 0)) > 0.02 ||
      String(a.partyName || '').trim().toLowerCase() !==
        String(b.partyName || '').trim().toLowerCase() ||
      String(a.description || '').trim().toLowerCase() !==
        String(b.description || '').trim().toLowerCase()
    ) {
      return false;
    }
    const refA = String(a.sourceRef || '').trim();
    const refB = String(b.sourceRef || '').trim();
    if (refA && refB && refA === refB) {
      return true;
    }
    const ta = extractCreatedAtMs(a.createdAt);
    const tb = extractCreatedAtMs(b.createdAt);
    if (ta === Number.MAX_SAFE_INTEGER || tb === Number.MAX_SAFE_INTEGER) {
      return false;
    }
    return Math.abs(ta - tb) <= 120_000;
  };

  // 1. Check Invoices (active posted/draft invoices)
  const usedInvoiceNos = new Set(invoices.map((i) => normalizeDocNo(i.invoiceNo)));
  const invGroups = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    if (inv.status === 'cancelled') continue;
    const key = normalizeDocNo(inv.invoiceNo);
    if (!key) continue;
    const list = invGroups.get(key) || [];
    list.push(inv);
    invGroups.set(key, list);
  }

  for (const group of invGroups.values()) {
    if (group.length <= 1) continue;
    const sorted = [...group].sort(compareConflictPriority);
    const keeper = sorted[0];
    const keeperPlatform: RuntimePlatform = keeper.sourcePlatform || 'exe';

    for (let i = 1; i < sorted.length; i += 1) {
      const target = sorted[i];
      if (isExactInvoiceDuplicate(keeper, target)) {
        duplicateInvoiceIds.push(target.id);
        duplicateInvoiceKeeperByDupId[target.id] = keeper.id;
        continue;
      }
      const newNo = allocateDifferentSequentialNo(target.invoiceNo, usedInvoiceNos, 'invoice');
      invoicePlans.push({
        invoice: target,
        oldNo: target.invoiceNo,
        newNo,
        keeperPlatform,
      });
    }
  }

  // 2. Check Vouchers (active posted vouchers)
  const usedVoucherNos = new Set(vouchers.map((v) => normalizeDocNo(v.voucherNo)));
  const vchGroups = new Map<string, Voucher[]>();
  for (const vch of vouchers) {
    if (vch.status === 'reversed') continue;
    const key = normalizeDocNo(vch.voucherNo);
    if (!key) continue;
    const list = vchGroups.get(key) || [];
    list.push(vch);
    vchGroups.set(key, list);
  }

  for (const group of vchGroups.values()) {
    if (group.length <= 1) continue;
    const sorted = [...group].sort(compareConflictPriority);
    const keeper = sorted[0];
    const keeperPlatform: RuntimePlatform = keeper.sourcePlatform || 'exe';

    for (let i = 1; i < sorted.length; i += 1) {
      const target = sorted[i];
      if (isExactVoucherDuplicate(keeper, target)) {
        duplicateVoucherIds.push(target.id);
        continue;
      }
      const newNo = allocateDifferentSequentialNo(target.voucherNo, usedVoucherNos, 'voucher');
      voucherPlans.push({
        voucher: target,
        oldNo: target.voucherNo,
        newNo,
        keeperPlatform,
      });
    }
  }

  return {
    invoicePlans,
    voucherPlans,
    duplicateInvoiceIds,
    duplicateVoucherIds,
    duplicateInvoiceKeeperByDupId,
  };
}

/**
 * Automatically resolves any conflicting invoice or voucher numbers in Firestore upon sync:
 * Computer keeps its original number, Phone's conflicting distinct invoice/voucher is saved under
 * a new unique sequential number (while exact duplicate copies are safely archived & reversed instead of doubled).
 */
export async function resolveNumberConflictsInFirestore(
  invoices: Invoice[],
  vouchers: Voucher[],
  imeis: ImeiRecord[],
  context?: NumberConflictReversalContext
): Promise<NumberConflictEvent[]> {
  if (isPhoneReadOnlyMode()) return [];
  const {
    invoicePlans,
    voucherPlans,
    duplicateInvoiceIds,
    duplicateVoucherIds,
    duplicateInvoiceKeeperByDupId,
  } = detectNumberConflicts(invoices, vouchers);
  if (
    invoicePlans.length === 0 &&
    voucherPlans.length === 0 &&
    duplicateInvoiceIds.length === 0 &&
    duplicateVoucherIds.length === 0
  ) {
    return [];
  }

  const now = serverTimestamp();
  const stamp = formatSyncTimestamp(new Date());
  const nowMs = Date.now();
  const expiresAtMs = nowMs + 30 * 86400 * 1000;
  const deletedAtIso = new Date(nowMs).toISOString().slice(0, 19).replace('T', ' ');
  const events: NumberConflictEvent[] = [];

  // Track voucher updates to merge if a voucher BOTH needs a new voucherNo AND a new sourceRef
  const voucherUpdateMap = new Map<
    string,
    {
      voucherNo?: string;
      originalNo?: string;
      renumberedAt?: string;
      sourceRef?: string;
      description?: string;
    }
  >();

  const batch = writeBatch(db);
  const localOps: EmbeddedBatchOp[] = [];
  const pendingCloudOps: Array<{ path: string; type: 'upsert' | 'delete' }> = [];
  let opCount = 0;

  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const voucherById = new Map(vouchers.map((v) => [v.id, v]));
  const accountsByCode = new Map<string, Account>();
  for (const acc of context?.accounts || []) {
    if (acc?.code && !acc.isGroup) accountsByCode.set(acc.code, acc);
  }
  const partiesList = context?.parties || [];
  const productsById = new Map<string, Product>();
  for (const pr of context?.products || []) {
    if (pr?.id) productsById.set(pr.id, pr);
  }

  const resolvedOwnerId =
    context?.ownerId ||
    getEmbeddedLocalModeUid() ||
    invoices[0]?.ownerId ||
    vouchers[0]?.ownerId ||
    '';
  const deletedByLabel = clampStr(context?.operatorLabel || 'مزامنة التضارب التلقائي', 80);

  const accountReverseDeltas = new Map<string, number>();
  const partyReverseDeltas = new Map<string, number>();
  const productStockReverseDeltas = new Map<string, number>();
  const deletedVoucherIdSet = new Set<string>();

  const accumulateVoucherReversal = (v: Voucher, reverseParty: boolean) => {
    for (const line of v.lines || []) {
      const acc = accountsByCode.get(line.accountCode);
      if (acc) {
        const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
        const lineDebit = Number(line.debit) || 0;
        const lineCredit = Number(line.credit) || 0;
        const postedEffect = isDebitNormal ? lineDebit - lineCredit : lineCredit - lineDebit;
        accountReverseDeltas.set(
          line.accountCode,
          Number(((accountReverseDeltas.get(line.accountCode) || 0) - postedEffect).toFixed(2))
        );
      }
    }
    if (!reverseParty || partiesList.length === 0) return;
    const linesWithParty = (v.lines || []).filter((l) => Boolean(l.partyId || l.partyName));
    if (linesWithParty.length > 0) {
      for (const l of linesWithParty) {
        const matched = l.partyId
          ? partiesList.find((p) => p.id === l.partyId)
          : partiesList.find((p) => String(p?.name || '').trim() === String(l.partyName || '').trim());
        if (!matched) continue;
        const signedEffect = Number(((Number(l.debit) || 0) - (Number(l.credit) || 0)).toFixed(2));
        partyReverseDeltas.set(
          matched.id,
          Number(((partyReverseDeltas.get(matched.id) || 0) - signedEffect).toFixed(2))
        );
      }
    } else if ((v.voucherType === 'receipt' || v.voucherType === 'payment') && v.partyName) {
      const matched = partiesList.find(
        (p) => String(p?.name || '').trim() === String(v.partyName || '').trim()
      );
      if (matched) {
        const totalDebitBase = Number(
          (v.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2)
        );
        const reverseDelta = v.voucherType === 'receipt' ? totalDebitBase : -totalDebitBase;
        partyReverseDeltas.set(
          matched.id,
          Number(((partyReverseDeltas.get(matched.id) || 0) + reverseDelta).toFixed(2))
        );
      }
    }
  };

  const archiveTrashDoc = (
    entityType: 'invoice' | 'voucher',
    originalId: string,
    title: string,
    subtitle: string,
    amountSummary: string,
    rawDoc: Record<string, unknown>
  ) => {
    if (!resolvedOwnerId || opCount >= 460) return;
    const trashId = `tr_${entityType}_${originalId}`.slice(0, 120);
    const cleanedPayload = stripUndefinedPlain(rawDoc) as Record<string, unknown>;
    delete cleanedPayload.createdAt;
    delete cleanedPayload.updatedAt;
    const trashData: Record<string, unknown> = {
      ownerId: resolvedOwnerId,
      entityType,
      originalId: clampStr(originalId, 120),
      title: clampStr(title, 200),
      subtitle: clampStr(subtitle, 240),
      amountSummary: clampStr(amountSummary, 120),
      deletedBy: deletedByLabel,
      deletedAt: deletedAtIso,
      expiresAtMs,
      payload: cleanedPayload,
      createdAt: now,
      updatedAt: now,
    };
    batch.set(doc(db, 'trashItems', trashId), trashData);
    localOps.push({ type: 'set', path: `trashItems/${trashId}`, data: trashData });
    pendingCloudOps.push({ path: `trashItems/${trashId}`, type: 'upsert' });
    opCount += 1;
  };

  // Reserve one auto-voucher per keeper invoice so pruning duplicate invoices never removes the keeper's voucher
  const reservedKeeperVoucherIds = new Set<string>();
  for (const keeperId of Object.values(duplicateInvoiceKeeperByDupId)) {
    const keeper = invoiceById.get(keeperId);
    if (!keeper) continue;
    const byId = vouchers.find(
      (v) => v.status !== 'reversed' && v.sourceModule === 'invoice' && String(v.sourceRef || '').trim() === keeper.id
    );
    if (byId) {
      reservedKeeperVoucherIds.add(byId.id);
      continue;
    }
    const keeperNo = String(keeper.invoiceNo || '').trim();
    if (keeperNo) {
      const byNo = vouchers.find(
        (v) =>
          v.status !== 'reversed' &&
          !reservedKeeperVoucherIds.has(v.id) &&
          v.sourceModule === 'invoice' &&
          String(v.sourceRef || '').trim() === keeperNo
      );
      if (byNo) reservedKeeperVoucherIds.add(byNo.id);
    }
  }

  for (const dupInvId of duplicateInvoiceIds) {
    if (opCount >= 400) break;
    const dupInv = invoiceById.get(dupInvId);
    if (dupInv) {
      archiveTrashDoc(
        'invoice',
        dupInv.id,
        `فاتورة مكررة ${dupInv.invoiceNo} — ${dupInv.partyName || 'عميل'}`,
        `الطرف: ${dupInv.partyName || '—'} · التاريخ: ${dupInv.date} (تضارب رقم تلقائي)`,
        formatMoney(dupInv.total, dupInv.currency),
        dupInv as unknown as Record<string, unknown>
      );

      // Reverse stock impact on products
      const origSign = dupInv.invoiceType === 'sale' || dupInv.invoiceType === 'purchase_return' ? -1 : 1;
      for (const item of dupInv.items || []) {
        if (!item.productId || !productsById.has(item.productId)) continue;
        const qty = Number(item.qty) || 0;
        if (qty === 0) continue;
        productStockReverseDeltas.set(
          item.productId,
          Number(((productStockReverseDeltas.get(item.productId) || 0) - origSign * qty).toFixed(4))
        );
      }

      // Reverse party balance
      if (dupInv.partyId && partiesList.some((p) => p.id === dupInv.partyId)) {
        const fx = Number(dupInv.exchangeRate) > 0 ? Number(dupInv.exchangeRate) : 1;
        const invTotal = Number(dupInv.total) || 0;
        const invPaid = Number(dupInv.paidAmount) || 0;
        const baseTotal = convertToBase(invTotal, fx) || 0;
        const basePaid = convertToBase(invPaid, fx) || 0;
        const baseRemaining =
          dupInv.remainingAmount !== undefined
            ? convertToBase(Number(dupInv.remainingAmount) || 0, fx) || 0
            : Number(Math.max(0, baseTotal - basePaid).toFixed(2));
        let balanceDelta = 0;
        if (dupInv.invoiceType === 'sale' || dupInv.invoiceType === 'purchase_return') {
          balanceDelta = -baseRemaining;
        } else if (dupInv.invoiceType === 'purchase' || dupInv.invoiceType === 'sale_return') {
          balanceDelta = baseRemaining;
        }
        if (Math.abs(balanceDelta) >= 0.005) {
          partyReverseDeltas.set(
            dupInv.partyId,
            Number(((partyReverseDeltas.get(dupInv.partyId) || 0) + balanceDelta).toFixed(2))
          );
        }
      }

      // Prune redundant auto-voucher created specifically for this duplicate invoice
      const dupNoTrim = String(dupInv.invoiceNo || '').trim();
      const linkedDupVouchers = vouchers.filter((v) => {
        if (v.status === 'reversed' || deletedVoucherIdSet.has(v.id) || reservedKeeperVoucherIds.has(v.id)) {
          return false;
        }
        if (v.sourceModule !== 'invoice') return false;
        const ref = String(v.sourceRef || '').trim();
        return ref === dupInv.id || (dupNoTrim && ref === dupNoTrim);
      });
      const voucherToPrune =
        linkedDupVouchers.find((v) => String(v.sourceRef || '').trim() === dupInv.id) ||
        linkedDupVouchers[0];
      if (voucherToPrune && opCount < 420) {
        deletedVoucherIdSet.add(voucherToPrune.id);
        archiveTrashDoc(
          'voucher',
          voucherToPrune.id,
          `سند آلي مكرر ${voucherToPrune.voucherNo} (${voucherToPrune.description})`,
          `مرتبط بفاتورة مكررة ${dupInv.invoiceNo} · التاريخ: ${voucherToPrune.date}`,
          formatMoney(voucherToPrune.totalAmount, voucherToPrune.currency),
          voucherToPrune as unknown as Record<string, unknown>
        );
        batch.delete(doc(db, 'vouchers', voucherToPrune.id));
        localOps.push({ type: 'delete', path: `vouchers/${voucherToPrune.id}` });
        pendingCloudOps.push({ path: `vouchers/${voucherToPrune.id}`, type: 'delete' });
        opCount += 1;
        accumulateVoucherReversal(voucherToPrune, false);
      }
    }

    batch.delete(doc(db, 'invoices', dupInvId));
    localOps.push({ type: 'delete', path: `invoices/${dupInvId}` });
    pendingCloudOps.push({ path: `invoices/${dupInvId}`, type: 'delete' });
    opCount += 1;
  }

  for (const dupVchId of duplicateVoucherIds) {
    if (opCount >= 440) break;
    if (deletedVoucherIdSet.has(dupVchId)) continue;
    deletedVoucherIdSet.add(dupVchId);
    const dupVch = voucherById.get(dupVchId);
    if (dupVch) {
      archiveTrashDoc(
        'voucher',
        dupVch.id,
        `سند مكرر ${dupVch.voucherNo} (${dupVch.description})`,
        `الطرف: ${dupVch.partyName || '—'} · التاريخ: ${dupVch.date} (تضارب رقم تلقائي)`,
        formatMoney(dupVch.totalAmount, dupVch.currency),
        dupVch as unknown as Record<string, unknown>
      );
      accumulateVoucherReversal(dupVch, true);
    }
    batch.delete(doc(db, 'vouchers', dupVchId));
    localOps.push({ type: 'delete', path: `vouchers/${dupVchId}` });
    pendingCloudOps.push({ path: `vouchers/${dupVchId}`, type: 'delete' });
    opCount += 1;
  }

  for (const [code, delta] of accountReverseDeltas.entries()) {
    if (opCount >= 465 || Math.abs(delta) < 0.005) continue;
    const acc = accountsByCode.get(code);
    if (!acc) continue;
    const patch = { balance: atomicIncrementCompat(delta), updatedAt: now };
    batch.update(doc(db, 'accounts', acc.id), patch);
    localOps.push({ type: 'update', path: `accounts/${acc.id}`, data: patch });
    pendingCloudOps.push({ path: `accounts/${acc.id}`, type: 'upsert' });
    opCount += 1;
  }

  for (const [pId, delta] of partyReverseDeltas.entries()) {
    if (opCount >= 475 || Math.abs(delta) < 0.005) continue;
    const patch = { balance: atomicIncrementCompat(delta), updatedAt: now };
    batch.update(doc(db, 'parties', pId), patch);
    localOps.push({ type: 'update', path: `parties/${pId}`, data: patch });
    pendingCloudOps.push({ path: `parties/${pId}`, type: 'upsert' });
    opCount += 1;
  }

  for (const [prodId, delta] of productStockReverseDeltas.entries()) {
    if (opCount >= 485 || Math.abs(delta) < 0.0001) continue;
    const patch = { stockQty: atomicIncrementCompat(delta), updatedAt: now };
    batch.update(doc(db, 'products', prodId), patch);
    localOps.push({ type: 'update', path: `products/${prodId}`, data: patch });
    pendingCloudOps.push({ path: `products/${prodId}`, type: 'upsert' });
    opCount += 1;
  }

  for (const plan of invoicePlans) {
    if (opCount >= 400) break;
    const inv = plan.invoice;
    const origNo = inv.originalNo || plan.oldNo;
    const invPatch = {
      invoiceNo: clampStr(plan.newNo, 40),
      originalNo: clampStr(origNo, 40),
      renumberedAt: clampStr(stamp, 40),
      updatedAt: now,
    };

    batch.update(doc(db, 'invoices', inv.id), invPatch);
    localOps.push({ type: 'update', path: `invoices/${inv.id}`, data: invPatch });
    pendingCloudOps.push({ path: `invoices/${inv.id}`, type: 'upsert' });
    opCount += 1;

    events.push({
      id: `cnf_inv_${inv.id}_${Date.now()}`,
      entityType: 'invoice',
      docId: inv.id,
      oldNo: plan.oldNo,
      newNo: plan.newNo,
      sourcePlatform: inv.sourcePlatform || 'apk',
      resolvedAt: stamp,
    });

    // Keep ALL linked auto-posted vouchers (created on same device/party/date) pointing to newNo
    const matchingVouchers = vouchers.filter(
      (v) =>
        v.status !== 'reversed' &&
        v.sourceModule === 'invoice' &&
        v.sourceRef === plan.oldNo &&
        (v.sourcePlatform === inv.sourcePlatform ||
          (v.partyName === inv.partyName && v.date === inv.date))
    );
    for (const matchingVoucher of matchingVouchers) {
      if (duplicateVoucherIds.includes(matchingVoucher.id) || deletedVoucherIdSet.has(matchingVoucher.id)) {
        continue;
      }
      const prev = voucherUpdateMap.get(matchingVoucher.id) || {};
      prev.sourceRef = clampStr(plan.newNo, 64);
      if (matchingVoucher.description.includes(plan.oldNo)) {
        prev.description = clampStr(
          matchingVoucher.description.replace(plan.oldNo, plan.newNo),
          400
        );
      }
      voucherUpdateMap.set(matchingVoucher.id, prev);
    }

    // Keep linked IMEIs referencing this specific invoice's items synced to newNo
    const itemImeis = new Set(
      (inv.items || []).map((it) => (it.imei || '').trim()).filter(Boolean)
    );
    if (itemImeis.size > 0) {
      for (const rec of imeis) {
        if (!itemImeis.has(rec.imei)) continue;
        if (inv.invoiceType === 'sale' && rec.saleInvoiceNo === plan.oldNo && opCount < 450) {
          const imeiPatch = {
            saleInvoiceNo: clampStr(plan.newNo, 40),
            updatedAt: now,
          };
          batch.update(doc(db, 'imeis', rec.id), imeiPatch);
          localOps.push({ type: 'update', path: `imeis/${rec.id}`, data: imeiPatch });
          pendingCloudOps.push({ path: `imeis/${rec.id}`, type: 'upsert' });
          opCount += 1;
        } else if (
          inv.invoiceType === 'purchase' &&
          rec.purchaseInvoiceNo === plan.oldNo &&
          opCount < 450
        ) {
          const imeiPatch = {
            purchaseInvoiceNo: clampStr(plan.newNo, 40),
            updatedAt: now,
          };
          batch.update(doc(db, 'imeis', rec.id), imeiPatch);
          localOps.push({ type: 'update', path: `imeis/${rec.id}`, data: imeiPatch });
          pendingCloudOps.push({ path: `imeis/${rec.id}`, type: 'upsert' });
          opCount += 1;
        }
      }
    }
  }

  for (const plan of voucherPlans) {
    const vch = plan.voucher;
    const origNo = vch.originalNo || plan.oldNo;
    const prev = voucherUpdateMap.get(vch.id) || {};
    prev.voucherNo = clampStr(plan.newNo, 40);
    prev.originalNo = clampStr(origNo, 40);
    prev.renumberedAt = clampStr(stamp, 40);
    voucherUpdateMap.set(vch.id, prev);

    events.push({
      id: `cnf_vch_${vch.id}_${Date.now()}`,
      entityType: 'voucher',
      docId: vch.id,
      oldNo: plan.oldNo,
      newNo: plan.newNo,
      sourcePlatform: vch.sourcePlatform || 'apk',
      resolvedAt: stamp,
    });
  }

  for (const [vchId, patch] of voucherUpdateMap.entries()) {
    if (opCount >= 480) break;
    const vchPatch = {
      ...patch,
      updatedAt: now,
    };
    batch.update(doc(db, 'vouchers', vchId), vchPatch);
    localOps.push({ type: 'update', path: `vouchers/${vchId}`, data: vchPatch });
    pendingCloudOps.push({ path: `vouchers/${vchId}`, type: 'upsert' });
    opCount += 1;
  }

  if (opCount > 0) {
    await localCommitBatch(localOps);
    const uid = getEmbeddedLocalModeUid();
    if (uid && pendingCloudOps.length > 0) {
      const nowRelayMs = Date.now();
      const relayOps: SyncRelayOp[] = [];
      for (const op of pendingCloudOps) {
        const parts = op.path.split('/');
        if (parts.length < 2) continue;
        const col = parts[0];
        const docId = parts.slice(1).join('/');
        if (op.type === 'delete') {
          relayOps.push({
            collection: col,
            docId,
            op: 'delete',
            updatedAtMs: nowRelayMs,
          });
        } else {
          const fullLocalDoc = getPrimaryDoc(op.path);
          if (fullLocalDoc) {
            relayOps.push({
              collection: col,
              docId,
              op: 'upsert',
              data: fullLocalDoc,
              updatedAtMs: nowRelayMs,
            });
          }
        }
      }
      if (relayOps.length > 0) {
        enqueueRelayPush(uid, relayOps, getOrCreateDeviceIdentity().platform);
      }
    }
    let confirmed = false;
    if (!isFirestoreQuotaPaused() && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        confirmed = await commitOfflineSafe(batch.commit(), 2500);
      } catch (err) {
        if (isQuotaExceededError(err)) {
          markFirestoreQuotaPaused();
        }
        confirmed = false;
      }
    }
    if (!confirmed && uid) {
      enqueuePendingCloudOps(uid, pendingCloudOps);
    }
    if (uid && context?.onMutationsCommitted) {
      const deletedPaths = pendingCloudOps
        .filter((op) => op.type === 'delete')
        .map((op) => op.path);
      try {
        context.onMutationsCommitted({
          uid,
          hadDelete: deletedPaths.length > 0,
          deletedPaths,
          confirmedCloud: confirmed,
        });
      } catch {
        // Non-blocking sync-stamp notification
      }
    }
  }

  return events;
}
