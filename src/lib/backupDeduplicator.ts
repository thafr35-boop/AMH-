import {
  allocateDifferentSequentialNo,
  getDeviceConflictPriority,
} from './numberConflictResolver';
import { formatSyncTimestamp } from './syncEngine';
import {
  Account,
  BackupRestoreMode,
  convertToBase,
  CurrencyCode,
  DEFAULT_SETTINGS,
  FullBackupPayload,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  makeId,
  Party,
  Product,
  RepairCard,
  RestoreWorkspaceStats,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

export interface WorkspaceCollectionsSnapshot {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  settings: WorkspaceSettings | null;
}

export interface DeduplicatedMergeResult {
  merged: WorkspaceCollectionsSnapshot;
  obsoleteIds: {
    accounts: string[];
    parties: string[];
    products: string[];
    imeis: string[];
    invoices: string[];
    repairs: string[];
    installments: string[];
    vouchers: string[];
  };
  stats: RestoreWorkspaceStats;
}

function normText(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normNo(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toUpperCase();
}

function normPhone(val: unknown): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  if (digits.length >= 9) return digits.slice(-9);
  return digits;
}

function approxEqual(a: unknown, b: unknown, eps = 0.02): boolean {
  const na = Number(a) || 0;
  const nb = Number(b) || 0;
  return Math.abs(na - nb) <= eps;
}

function extractTsMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      try {
        return obj.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds || 0) / 1e6);
    }
  }
  return 0;
}

function invoiceItemsSignature(inv: Invoice): string {
  const items = Array.isArray(inv.items) ? inv.items : [];
  return items
    .map((it) => {
      const n = normText(it?.name || it?.sku || '');
      const q = Number(it?.qty) || 0;
      const p = Number(it?.unitPrice) || 0;
      const im = normNo(it?.imei);
      return `${n}|${q}|${p.toFixed(2)}|${im}`;
    })
    .sort()
    .join(';');
}

function invoiceImeis(inv: Invoice): string[] {
  const out: string[] = [];
  for (const it of inv.items || []) {
    const im = normNo(it?.imei);
    if (im.length >= 6) out.push(im);
  }
  return out;
}

function isSameInvoiceOperation(a: Invoice, b: Invoice): boolean {
  if (a.id && b.id && a.id === b.id) return true;

  const aNos = [normNo(a.invoiceNo), normNo(a.originalNo)].filter(Boolean);
  const bNos = [normNo(b.invoiceNo), normNo(b.originalNo)].filter(Boolean);
  const sharesNo = aNos.some((no) => bNos.includes(no));

  const sameCore =
    a.invoiceType === b.invoiceType &&
    String(a.date || '') === String(b.date || '') &&
    approxEqual(a.total, b.total) &&
    normText(a.partyName || 'عميل نقدي') === normText(b.partyName || 'عميل نقدي');

  if (sharesNo && sameCore) {
    return true;
  }

  // Serialized IMEI guard: same IMEI sold/purchased/returned on same date & type to same party is a duplicate
  if (sameCore && a.currency === b.currency && approxEqual(a.paidAmount, b.paidAmount)) {
    const imeisA = invoiceImeis(a);
    const imeisB = invoiceImeis(b);
    if (imeisA.length > 0 && imeisB.length > 0 && imeisA.some((im) => imeisB.includes(im))) {
      return true;
    }

    // Also detect re-imported clone from the same platform (or within 10s createdAt) with exact identical line items
    const sigA = invoiceItemsSignature(a);
    const sigB = invoiceItemsSignature(b);
    if (sigA && sigA === sigB) {
      const samePlatform =
        Boolean(a.sourcePlatform) &&
        Boolean(b.sourcePlatform) &&
        a.sourcePlatform === b.sourcePlatform;
      const ta = extractTsMs(a.createdAt);
      const tb = extractTsMs(b.createdAt);
      const closeTime = ta > 0 && tb > 0 && Math.abs(ta - tb) <= 10_000;
      if (samePlatform || closeTime) {
        return true;
      }
    }
  }

  return false;
}

function isSameVoucherOperation(
  a: Voucher,
  b: Voucher,
  mappedSourceRefB?: string
): boolean {
  if (a.id && b.id && a.id === b.id) return true;

  // Same auto-generated voucher for the same source invoice/repair/installment
  if (
    a.status !== 'reversed' &&
    b.status !== 'reversed' &&
    a.sourceModule &&
    a.sourceModule !== 'manual' &&
    a.sourceModule === b.sourceModule &&
    a.voucherType === b.voucherType
  ) {
    const refA = normNo(a.sourceRef);
    const refB = normNo(mappedSourceRefB || b.sourceRef);
    if (refA && refB && refA === refB && approxEqual(a.totalAmount, b.totalAmount)) {
      return true;
    }
  }

  const aNos = [normNo(a.voucherNo), normNo(a.originalNo)].filter(Boolean);
  const bNos = [normNo(b.voucherNo), normNo(b.originalNo)].filter(Boolean);
  const sharesNo = aNos.some((no) => bNos.includes(no));

  const sameCore =
    a.voucherType === b.voucherType &&
    String(a.date || '') === String(b.date || '') &&
    a.currency === b.currency &&
    approxEqual(a.totalAmount, b.totalAmount) &&
    normText(a.partyName) === normText(b.partyName);

  if (sharesNo && sameCore && a.cashbox === b.cashbox) {
    return true;
  }

  if (
    sameCore &&
    a.cashbox === b.cashbox &&
    a.sourceModule === b.sourceModule &&
    normText(a.description) === normText(b.description)
  ) {
    const samePlatform =
      Boolean(a.sourcePlatform) &&
      Boolean(b.sourcePlatform) &&
      a.sourcePlatform === b.sourcePlatform;
    const ta = extractTsMs(a.createdAt);
    const tb = extractTsMs(b.createdAt);
    const closeTime = ta > 0 && tb > 0 && Math.abs(ta - tb) <= 10_000;
    if (sharesNo || samePlatform || closeTime) {
      return true;
    }
  }

  return false;
}

function isSameRepairOperation(a: RepairCard, b: RepairCard): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  const tA = normNo(a.ticketNo);
  const tB = normNo(b.ticketNo);
  const sameCust = normText(a.customerName) === normText(b.customerName);
  const sameDevice = normText(a.deviceModel) === normText(b.deviceModel);
  if (tA && tB && tA === tB && sameCust && sameDevice) return true;
  if (
    sameCust &&
    sameDevice &&
    normText(a.reportedFault) === normText(b.reportedFault) &&
    approxEqual(a.totalCost, b.totalCost) &&
    normNo(a.imei) === normNo(b.imei) &&
    (normNo(a.imei) !== '' || extractTsMs(a.createdAt) === extractTsMs(b.createdAt))
  ) {
    return true;
  }
  return false;
}

function isSameInstallmentOperation(a: InstallmentContract, b: InstallmentContract): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  const cA = normNo(a.contractNo);
  const cB = normNo(b.contractNo);
  const sameCust = normText(a.customerName) === normText(b.customerName);
  if (cA && cB && cA === cB && sameCust) return true;
  const invA = normNo(a.invoiceNo);
  const invB = normNo(b.invoiceNo);
  if (
    invA &&
    invB &&
    invA === invB &&
    sameCust &&
    normText(a.deviceName) === normText(b.deviceName)
  ) {
    return true;
  }
  return false;
}

const IMEI_STATUS_RANK: Record<ImeiRecord['status'], number> = {
  in_stock: 1,
  returned: 2,
  in_repair: 3,
  defective: 4,
  sold: 5,
};

function computeInvoicePartyBalanceDeltaBase(inv: Invoice): number {
  if (inv.status === 'cancelled') return 0;
  const fx = inv.exchangeRate && inv.exchangeRate > 0 ? inv.exchangeRate : 1;
  const remNative = Math.max(
    0,
    Number(inv.remainingAmount ?? (Number(inv.total) || 0) - (Number(inv.paidAmount) || 0)) || 0
  );
  const remBase = convertToBase(remNative, fx);
  if (inv.invoiceType === 'sale') return remBase;
  if (inv.invoiceType === 'sale_return') return -remBase;
  if (inv.invoiceType === 'purchase') return -remBase;
  if (inv.invoiceType === 'purchase_return') return remBase;
  return 0;
}

function computeVoucherPartyBalanceDeltaBase(
  v: Voucher,
  partyId: string,
  partyName: string
): number {
  if (v.status === 'reversed' || v.sourceModule === 'invoice') return 0;
  const normPName = normText(partyName);
  let delta = 0;
  for (const line of v.lines || []) {
    const lPid = String(line?.partyId || '').trim();
    const lName = normText(line?.partyName);
    const lineMatches = lPid ? lPid === partyId : Boolean(normPName && lName === normPName);
    const code = String(line?.accountCode || '').trim();
    if (lineMatches || (!lPid && !lName && (code === '1201' || code === '2101') && (v.partyId === partyId || normText(v.partyName) === normPName))) {
      delta += (Number(line?.debit) || 0) - (Number(line?.credit) || 0);
    }
  }
  return delta;
}

/**
 * Deduplicates and smart-merges an incoming backup (e.g., from Phone / Google Account)
 * against the existing workspace (e.g., on Computer) with ZERO operation duplication:
 * - Same doc ID OR same operation fingerprint -> merged cleanly without duplication or double-counting balances.
 * - Distinct offline operations sharing a sequential number -> incoming gets allocated a new sequential number
 *   while Computer preserves its existing numbers untouched.
 */
export function deduplicateAndMergeWorkspaceBackup(params: {
  ownerId: string;
  current: WorkspaceCollectionsSnapshot;
  incoming: FullBackupPayload;
  mode: BackupRestoreMode;
}): DeduplicatedMergeResult {
  const { ownerId, current, incoming, mode } = params;
  const stamp = formatSyncTimestamp(new Date());

  const baseAccounts: Account[] =
    mode === 'smart_merge'
      ? (current.accounts || []).map((a) => ({ ...a, ownerId }))
      : [];
  const baseParties: Party[] =
    mode === 'smart_merge'
      ? (current.parties || []).map((p) => ({ ...p, ownerId }))
      : [];
  const baseProducts: Product[] =
    mode === 'smart_merge'
      ? (current.products || []).map((p) => ({ ...p, ownerId }))
      : [];
  const baseImeis: ImeiRecord[] =
    mode === 'smart_merge'
      ? (current.imeis || []).map((i) => ({ ...i, ownerId }))
      : [];
  const baseInvoices: Invoice[] =
    mode === 'smart_merge'
      ? (current.invoices || []).map((i) => ({ ...i, ownerId }))
      : [];
  const baseRepairs: RepairCard[] =
    mode === 'smart_merge'
      ? (current.repairs || []).map((r) => ({ ...r, ownerId }))
      : [];
  const baseInstallments: InstallmentContract[] =
    mode === 'smart_merge'
      ? (current.installments || []).map((ins) => ({ ...ins, ownerId }))
      : [];
  const baseVouchers: Voucher[] =
    mode === 'smart_merge'
      ? (current.vouchers || []).map((v) => ({ ...v, ownerId }))
      : [];

  let addedRecords = 0;
  let updatedRecords = 0;
  let skippedDuplicates = 0;
  let renumberedConflicts = 0;

  // 1. Accounts (keyed by code, avoiding duplicate code placeholders)
  const accountById = new Map<string, Account>();
  const accountByCode = new Map<string, Account>();
  const accountIdMap = new Map<string, string>();
  const obsoleteAccountIds = new Set<string>();

  for (const acc of baseAccounts) {
    const id = acc.id || makeId('acc');
    const rec: Account = { ...acc, id, ownerId };
    const code = normNo(rec.code);
    const existingByCode = code ? accountByCode.get(code) : undefined;
    if (existingByCode) {
      if (Math.abs(Number(rec.balance) || 0) > Math.abs(Number(existingByCode.balance) || 0)) {
        obsoleteAccountIds.add(existingByCode.id);
        accountById.delete(existingByCode.id);
        accountIdMap.set(existingByCode.id, id);
        accountById.set(id, rec);
        accountByCode.set(code, rec);
      } else {
        obsoleteAccountIds.add(id);
        accountIdMap.set(id, existingByCode.id);
      }
      skippedDuplicates += 1;
    } else {
      accountById.set(id, rec);
      if (code) accountByCode.set(code, rec);
    }
  }

  const newlyAddedAccountIds = new Set<string>();
  for (const rawAcc of incoming.accounts || []) {
    const incId = rawAcc.id || makeId('acc');
    const code = normNo(rawAcc.code);
    const match = accountById.get(incId) || (code ? accountByCode.get(code) : undefined);
    if (match) {
      accountIdMap.set(incId, match.id);
      // Enrich openingBalances if existing lacked it while incoming had it
      if (!match.openingBalances && rawAcc.openingBalances) {
        match.openingBalances = { ...rawAcc.openingBalances };
        updatedRecords += 1;
      }
      skippedDuplicates += 1;
    } else {
      const rec: Account = { ...rawAcc, id: incId, ownerId };
      accountById.set(incId, rec);
      if (code) accountByCode.set(code, rec);
      newlyAddedAccountIds.add(incId);
      addedRecords += 1;
    }
  }

  // 2. Parties (deduplicate by id, phone, or normalized name+type, and keep mergedPartyIdMap)
  const partyList: Party[] = [];
  const partyById = new Map<string, Party>();
  const partyByPhone = new Map<string, Party>();
  const partyByNameType = new Map<string, Party>();
  const mergedPartyIdMap = new Map<string, string>();
  const existingComputerPartyIds = new Set<string>();
  const obsoletePartyIds = new Set<string>();

  const registerPartyKeys = (p: Party) => {
    partyById.set(p.id, p);
    const ph = normPhone(p.phone);
    if (ph.length >= 7 && !partyByPhone.has(ph)) partyByPhone.set(ph, p);
    const nt = `${normText(p.name)}|${p.partyType || 'customer'}`;
    if (normText(p.name) && !partyByNameType.has(nt)) partyByNameType.set(nt, p);
  };

  for (const p of baseParties) {
    const id = p.id || makeId('pty');
    const rec: Party = { ...p, id, ownerId };
    const ph = normPhone(rec.phone);
    const nt = `${normText(rec.name)}|${rec.partyType || 'customer'}`;
    const dup =
      partyById.get(id) ||
      (ph.length >= 7 ? partyByPhone.get(ph) : undefined) ||
      (normText(rec.name) ? partyByNameType.get(nt) : undefined);
    if (dup) {
      mergedPartyIdMap.set(id, dup.id);
      obsoletePartyIds.add(id);
      skippedDuplicates += 1;
    } else {
      partyList.push(rec);
      registerPartyKeys(rec);
      existingComputerPartyIds.add(id);
    }
  }

  for (const rawP of incoming.parties || []) {
    const incId = rawP.id || makeId('pty');
    const ph = normPhone(rawP.phone);
    const nt = `${normText(rawP.name)}|${rawP.partyType || 'customer'}`;
    const dup =
      partyById.get(incId) ||
      (ph.length >= 7 ? partyByPhone.get(ph) : undefined) ||
      (normText(rawP.name) ? partyByNameType.get(nt) : undefined);
    if (dup) {
      mergedPartyIdMap.set(incId, dup.id);
      if (!dup.phone && rawP.phone) dup.phone = rawP.phone;
      if (!dup.email && rawP.email) dup.email = rawP.email;
      if (!dup.address && rawP.address) dup.address = rawP.address;
      if (!dup.openingBalances && rawP.openingBalances) {
        dup.openingBalances = { ...rawP.openingBalances };
      }
      skippedDuplicates += 1;
    } else {
      const rec: Party = { ...rawP, id: incId, ownerId };
      partyList.push(rec);
      registerPartyKeys(rec);
      addedRecords += 1;
    }
  }

  // 3. Products (deduplicate by id, barcode, sku, or name+warehouse+category)
  const productList: Product[] = [];
  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  const productByBarcode = new Map<string, Product>();
  const productByNameWh = new Map<string, Product>();
  const mergedProductIdMap = new Map<string, string>();
  const existingComputerProductIds = new Set<string>();
  const obsoleteProductIds = new Set<string>();

  const registerProductKeys = (pr: Product) => {
    productById.set(pr.id, pr);
    const sku = normNo(pr.sku);
    if (sku && !sku.startsWith('PRD_') && !productBySku.has(sku)) productBySku.set(sku, pr);
    const bc = normNo(pr.barcode);
    if (bc && !productByBarcode.has(bc)) productByBarcode.set(bc, pr);
    const nw = `${normText(pr.name)}|${pr.warehouse === 'mohsen' ? 'mohsen' : 'main'}|${pr.category || 'electronics'}`;
    if (normText(pr.name) && !productByNameWh.has(nw)) productByNameWh.set(nw, pr);
  };

  for (const pr of baseProducts) {
    const id = pr.id || makeId('prd');
    const rec: Product = { ...pr, warehouse: pr.warehouse === 'mohsen' ? 'mohsen' : 'main', id, ownerId };
    const sku = normNo(rec.sku);
    const bc = normNo(rec.barcode);
    const nw = `${normText(rec.name)}|${rec.warehouse}|${rec.category || 'electronics'}`;
    const dup =
      productById.get(id) ||
      (bc ? productByBarcode.get(bc) : undefined) ||
      (sku && !sku.startsWith('PRD_') ? productBySku.get(sku) : undefined) ||
      (normText(rec.name) ? productByNameWh.get(nw) : undefined);
    if (dup) {
      mergedProductIdMap.set(id, dup.id);
      obsoleteProductIds.add(id);
      skippedDuplicates += 1;
    } else {
      productList.push(rec);
      registerProductKeys(rec);
      existingComputerProductIds.add(id);
    }
  }

  for (const rawPr of incoming.products || []) {
    const incId = rawPr.id || makeId('prd');
    const normWh = rawPr.warehouse === 'mohsen' ? 'mohsen' : 'main';
    const sku = normNo(rawPr.sku);
    const bc = normNo(rawPr.barcode);
    const nw = `${normText(rawPr.name)}|${normWh}|${rawPr.category || 'electronics'}`;
    const dup =
      productById.get(incId) ||
      (bc ? productByBarcode.get(bc) : undefined) ||
      (sku && !sku.startsWith('PRD_') ? productBySku.get(sku) : undefined) ||
      (normText(rawPr.name) ? productByNameWh.get(nw) : undefined);
    if (dup) {
      mergedProductIdMap.set(incId, dup.id);
      if (!dup.barcode && rawPr.barcode) dup.barcode = rawPr.barcode;
      if (!dup.brand && rawPr.brand) dup.brand = rawPr.brand;
      skippedDuplicates += 1;
    } else {
      const remappedSup = rawPr.supplierId
        ? mergedPartyIdMap.get(rawPr.supplierId) || rawPr.supplierId
        : rawPr.supplierId;
      const rec: Product = { ...rawPr, id: incId, supplierId: remappedSup, ownerId };
      productList.push(rec);
      registerProductKeys(rec);
      addedRecords += 1;
    }
  }

  // 4. Invoices (deduplicate identical operations across devices; renumber ONLY genuinely distinct collisions)
  const finalInvoices: Invoice[] = [];
  const usedInvoiceNos = new Set<string>();
  const obsoleteInvoiceIds = new Set<string>();
  const renumberedInvoiceNoMap = new Map<string, string>(); // oldPhoneNo -> newPhoneNo
  const newlyAddedInvoicesForBalance: Invoice[] = [];

  for (const rawInv of baseInvoices) {
    const id = rawInv.id || makeId('inv');
    const remappedPartyId = rawInv.partyId ? mergedPartyIdMap.get(rawInv.partyId) || rawInv.partyId : '';
    const inv: Invoice = {
      ...rawInv,
      id,
      ownerId,
      partyId: remappedPartyId,
      items: (rawInv.items || []).map((it) => ({
        ...it,
        productId: it.productId ? mergedProductIdMap.get(it.productId) || it.productId : it.productId,
      })),
    };
    const existingDup = finalInvoices.find((f) => isSameInvoiceOperation(f, inv));
    if (existingDup) {
      obsoleteInvoiceIds.add(id);
      skippedDuplicates += 1;
      continue;
    }
    if (inv.invoiceNo) usedInvoiceNos.add(normNo(inv.invoiceNo));
    finalInvoices.push(inv);
  }

  for (const rawIncInv of incoming.invoices || []) {
    const id = rawIncInv.id || makeId('inv');
    const remappedPartyId = rawIncInv.partyId
      ? mergedPartyIdMap.get(rawIncInv.partyId) || rawIncInv.partyId
      : '';
    const incInv: Invoice = {
      ...rawIncInv,
      id,
      ownerId,
      partyId: remappedPartyId,
      items: (rawIncInv.items || []).map((it) => ({
        ...it,
        productId: it.productId
          ? mergedProductIdMap.get(it.productId) || it.productId
          : it.productId,
      })),
    };

    const existingDup = finalInvoices.find((f) => isSameInvoiceOperation(f, incInv));
    if (existingDup) {
      if (id !== existingDup.id) {
        obsoleteInvoiceIds.add(id);
      }
      // If Computer doc had an empty whatsappSentAt/emailSentAt while Phone sent it, preserve
      if (!existingDup.whatsappSentAt && incInv.whatsappSentAt) {
        existingDup.whatsappSentAt = incInv.whatsappSentAt;
        updatedRecords += 1;
      }
      skippedDuplicates += 1;
      continue;
    }

    // Distinct operation: check if invoiceNo collides with another distinct invoice
    const normInvNo = normNo(incInv.invoiceNo);
    if (incInv.status !== 'cancelled' && normInvNo && usedInvoiceNos.has(normInvNo)) {
      const collidingExisting = finalInvoices.find(
        (f) => f.status !== 'cancelled' && normNo(f.invoiceNo) === normInvNo
      );
      if (
        collidingExisting &&
        getDeviceConflictPriority(incInv.sourcePlatform) >=
          getDeviceConflictPriority(collidingExisting.sourcePlatform)
      ) {
        const oldNo = incInv.invoiceNo;
        const newNo = allocateDifferentSequentialNo(oldNo, usedInvoiceNos, 'invoice');
        incInv.originalNo = incInv.originalNo || oldNo;
        incInv.invoiceNo = newNo;
        incInv.renumberedAt = stamp;
        renumberedInvoiceNoMap.set(normNo(oldNo), newNo);
        renumberedConflicts += 1;
      } else {
        usedInvoiceNos.add(normInvNo);
      }
    } else if (normInvNo) {
      usedInvoiceNos.add(normInvNo);
    }

    // Ensure unique document id
    if (finalInvoices.some((f) => f.id === incInv.id)) {
      incInv.id = makeId('inv');
    }

    finalInvoices.push(incInv);
    newlyAddedInvoicesForBalance.push(incInv);
    addedRecords += 1;
  }

  // 5. Vouchers (deduplicate auto-vouchers + identical manual vouchers; remap renumbered sourceRef)
  const finalVouchers: Voucher[] = [];
  const usedVoucherNos = new Set<string>();
  const obsoleteVoucherIds = new Set<string>();
  const newlyAddedVouchersForBalance: Voucher[] = [];

  for (const rawV of baseVouchers) {
    const id = rawV.id || makeId('vch');
    const v: Voucher = {
      ...rawV,
      id,
      ownerId,
      partyId: rawV.partyId ? mergedPartyIdMap.get(rawV.partyId) || rawV.partyId : rawV.partyId,
      lines: (rawV.lines || []).map((l) => ({
        ...l,
        partyId: l.partyId ? mergedPartyIdMap.get(l.partyId) || l.partyId : l.partyId,
      })),
    };
    const existingDup = finalVouchers.find((f) => isSameVoucherOperation(f, v));
    if (existingDup) {
      obsoleteVoucherIds.add(id);
      skippedDuplicates += 1;
      continue;
    }
    if (v.voucherNo) usedVoucherNos.add(normNo(v.voucherNo));
    finalVouchers.push(v);
  }

  for (const rawIncV of incoming.vouchers || []) {
    const id = rawIncV.id || makeId('vch');
    let mappedSourceRef = rawIncV.sourceRef || '';
    if (rawIncV.sourceModule === 'invoice' && rawIncV.sourceRef) {
      const remappedNo = renumberedInvoiceNoMap.get(normNo(rawIncV.sourceRef));
      if (remappedNo) mappedSourceRef = remappedNo;
    }

    const incV: Voucher = {
      ...rawIncV,
      id,
      ownerId,
      sourceRef: mappedSourceRef,
      partyId: rawIncV.partyId
        ? mergedPartyIdMap.get(rawIncV.partyId) || rawIncV.partyId
        : rawIncV.partyId,
      lines: (rawIncV.lines || []).map((l) => ({
        ...l,
        partyId: l.partyId ? mergedPartyIdMap.get(l.partyId) || l.partyId : l.partyId,
      })),
    };

    const existingDup = finalVouchers.find((f) =>
      isSameVoucherOperation(f, incV, mappedSourceRef)
    );
    if (existingDup) {
      if (id !== existingDup.id) {
        obsoleteVoucherIds.add(id);
      }
      if (!existingDup.whatsappSentAt && incV.whatsappSentAt) {
        existingDup.whatsappSentAt = incV.whatsappSentAt;
        updatedRecords += 1;
      }
      skippedDuplicates += 1;
      continue;
    }

    // Distinct voucher: resolve colliding voucherNo if needed
    const normVchNo = normNo(incV.voucherNo);
    if (incV.status !== 'reversed' && normVchNo && usedVoucherNos.has(normVchNo)) {
      const newNo = allocateDifferentSequentialNo(incV.voucherNo, usedVoucherNos, 'voucher');
      incV.originalNo = incV.originalNo || incV.voucherNo;
      incV.voucherNo = newNo;
      incV.renumberedAt = stamp;
      renumberedConflicts += 1;
    } else if (normVchNo) {
      usedVoucherNos.add(normVchNo);
    }

    if (
      incV.sourceModule === 'invoice' &&
      rawIncV.sourceRef &&
      mappedSourceRef !== rawIncV.sourceRef &&
      incV.description
    ) {
      incV.description = incV.description.replace(rawIncV.sourceRef, mappedSourceRef);
    }

    if (finalVouchers.some((f) => f.id === incV.id)) {
      incV.id = makeId('vch');
    }

    finalVouchers.push(incV);
    newlyAddedVouchersForBalance.push(incV);
    addedRecords += 1;
  }

  // 6. Repairs
  const finalRepairs: RepairCard[] = [];
  const usedTicketNos = new Set<string>();
  const obsoleteRepairIds = new Set<string>();

  for (const rawR of baseRepairs) {
    const id = rawR.id || makeId('rep');
    const r: RepairCard = {
      ...rawR,
      id,
      ownerId,
      customerId: rawR.customerId
        ? mergedPartyIdMap.get(rawR.customerId) || rawR.customerId
        : rawR.customerId,
    };
    if (finalRepairs.some((f) => isSameRepairOperation(f, r))) {
      obsoleteRepairIds.add(id);
      skippedDuplicates += 1;
      continue;
    }
    if (r.ticketNo) usedTicketNos.add(normNo(r.ticketNo));
    finalRepairs.push(r);
  }

  for (const rawIncR of incoming.repairs || []) {
    const id = rawIncR.id || makeId('rep');
    const incR: RepairCard = {
      ...rawIncR,
      id,
      ownerId,
      customerId: rawIncR.customerId
        ? mergedPartyIdMap.get(rawIncR.customerId) || rawIncR.customerId
        : rawIncR.customerId,
    };
    const existingDup = finalRepairs.find((f) => isSameRepairOperation(f, incR));
    if (existingDup) {
      if (id !== existingDup.id) obsoleteRepairIds.add(id);
      skippedDuplicates += 1;
      continue;
    }
    const normT = normNo(incR.ticketNo);
    if (normT && usedTicketNos.has(normT)) {
      incR.ticketNo = allocateDifferentSequentialNo(incR.ticketNo, usedTicketNos, 'voucher');
      renumberedConflicts += 1;
    } else if (normT) {
      usedTicketNos.add(normT);
    }
    if (finalRepairs.some((f) => f.id === incR.id)) incR.id = makeId('rep');
    finalRepairs.push(incR);
    addedRecords += 1;
  }

  // 7. Installments
  const finalInstallments: InstallmentContract[] = [];
  const usedContractNos = new Set<string>();
  const obsoleteInstallmentIds = new Set<string>();

  for (const rawIns of baseInstallments) {
    const id = rawIns.id || makeId('ins');
    const ins: InstallmentContract = {
      ...rawIns,
      id,
      ownerId,
      customerId: rawIns.customerId
        ? mergedPartyIdMap.get(rawIns.customerId) || rawIns.customerId
        : rawIns.customerId,
    };
    if (finalInstallments.some((f) => isSameInstallmentOperation(f, ins))) {
      obsoleteInstallmentIds.add(id);
      skippedDuplicates += 1;
      continue;
    }
    if (ins.contractNo) usedContractNos.add(normNo(ins.contractNo));
    finalInstallments.push(ins);
  }

  for (const rawIncIns of incoming.installments || []) {
    const id = rawIncIns.id || makeId('ins');
    const mappedInvNo = rawIncIns.invoiceNo
      ? renumberedInvoiceNoMap.get(normNo(rawIncIns.invoiceNo)) || rawIncIns.invoiceNo
      : rawIncIns.invoiceNo;
    const incIns: InstallmentContract = {
      ...rawIncIns,
      id,
      ownerId,
      invoiceNo: mappedInvNo,
      customerId: rawIncIns.customerId
        ? mergedPartyIdMap.get(rawIncIns.customerId) || rawIncIns.customerId
        : rawIncIns.customerId,
    };
    const existingDup = finalInstallments.find((f) => isSameInstallmentOperation(f, incIns));
    if (existingDup) {
      if (id !== existingDup.id) obsoleteInstallmentIds.add(id);
      skippedDuplicates += 1;
      continue;
    }
    const normC = normNo(incIns.contractNo);
    if (normC && usedContractNos.has(normC)) {
      incIns.contractNo = allocateDifferentSequentialNo(
        incIns.contractNo,
        usedContractNos,
        'invoice'
      );
      renumberedConflicts += 1;
    } else if (normC) {
      usedContractNos.add(normC);
    }
    if (finalInstallments.some((f) => f.id === incIns.id)) incIns.id = makeId('ins');
    finalInstallments.push(incIns);
    addedRecords += 1;
  }

  // 8. IMEIs (deduplicate by normalized imei string; keep highest lifecycle rank)
  const imeiList: ImeiRecord[] = [];
  const imeiByCode = new Map<string, ImeiRecord>();
  const obsoleteImeiIds = new Set<string>();

  for (const rawIm of baseImeis) {
    const id = rawIm.id || makeId('imei');
    const rec: ImeiRecord = {
      ...rawIm,
      id,
      ownerId,
      productId: rawIm.productId
        ? mergedProductIdMap.get(rawIm.productId) || rawIm.productId
        : rawIm.productId,
    };
    const code = normNo(rec.imei);
    const existing = code ? imeiByCode.get(code) : undefined;
    if (existing) {
      const rankRec = IMEI_STATUS_RANK[rec.status] || 0;
      const rankEx = IMEI_STATUS_RANK[existing.status] || 0;
      if (rankRec > rankEx) {
        obsoleteImeiIds.add(existing.id);
        const idx = imeiList.indexOf(existing);
        if (idx >= 0) imeiList[idx] = rec;
        imeiByCode.set(code, rec);
      } else {
        obsoleteImeiIds.add(id);
      }
      skippedDuplicates += 1;
    } else {
      imeiList.push(rec);
      if (code) imeiByCode.set(code, rec);
    }
  }

  for (const rawIncIm of incoming.imeis || []) {
    const id = rawIncIm.id || makeId('imei');
    const mappedSaleNo = rawIncIm.saleInvoiceNo
      ? renumberedInvoiceNoMap.get(normNo(rawIncIm.saleInvoiceNo)) || rawIncIm.saleInvoiceNo
      : rawIncIm.saleInvoiceNo;
    const mappedPurNo = rawIncIm.purchaseInvoiceNo
      ? renumberedInvoiceNoMap.get(normNo(rawIncIm.purchaseInvoiceNo)) ||
        rawIncIm.purchaseInvoiceNo
      : rawIncIm.purchaseInvoiceNo;
    const rec: ImeiRecord = {
      ...rawIncIm,
      id,
      ownerId,
      productId: rawIncIm.productId
        ? mergedProductIdMap.get(rawIncIm.productId) || rawIncIm.productId
        : rawIncIm.productId,
      saleInvoiceNo: mappedSaleNo,
      purchaseInvoiceNo: mappedPurNo,
    };
    const code = normNo(rec.imei);
    const existing = code ? imeiByCode.get(code) : undefined;
    if (existing) {
      const rankRec = IMEI_STATUS_RANK[rec.status] || 0;
      const rankEx = IMEI_STATUS_RANK[existing.status] || 0;
      if (rankRec > rankEx) {
        Object.assign(existing, {
          status: rec.status,
          customerName: rec.customerName || existing.customerName,
          saleInvoiceNo: rec.saleInvoiceNo || existing.saleInvoiceNo,
          saleDate: rec.saleDate || existing.saleDate,
          salePrice: rec.salePrice || existing.salePrice,
          warrantyExpiry: rec.warrantyExpiry || existing.warrantyExpiry,
        });
        updatedRecords += 1;
      }
      if (id !== existing.id) obsoleteImeiIds.add(id);
      skippedDuplicates += 1;
    } else {
      if (imeiList.some((x) => x.id === rec.id)) rec.id = makeId('imei');
      imeiList.push(rec);
      if (code) imeiByCode.set(code, rec);
      addedRecords += 1;
    }
  }

  // 9. In smart_merge mode, adjust existing Computer parties / accounts / product stock
  // ONLY for genuinely NEW (non-duplicate) operations brought in from Phone!
  if (mode === 'smart_merge') {
    for (const p of partyList) {
      if (!existingComputerPartyIds.has(p.id)) continue;
      let deltaBase = 0;
      for (const inv of newlyAddedInvoicesForBalance) {
        const matches = inv.partyId
          ? inv.partyId === p.id
          : normText(inv.partyName) === normText(p.name);
        if (matches) {
          deltaBase += computeInvoicePartyBalanceDeltaBase(inv);
        }
      }
      for (const v of newlyAddedVouchersForBalance) {
        deltaBase += computeVoucherPartyBalanceDeltaBase(v, p.id, p.name);
      }
      if (Math.abs(deltaBase) > 0.005) {
        p.balance = Number(((Number(p.balance) || 0) + deltaBase).toFixed(2));
      }
    }

    for (const acc of accountById.values()) {
      if (newlyAddedAccountIds.has(acc.id)) continue;
      const code = String(acc.code || '').trim();
      if (!code) continue;
      const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
      let deltaBase = 0;
      for (const v of newlyAddedVouchersForBalance) {
        if (v.status === 'reversed') continue;
        for (const l of v.lines || []) {
          const lc = l.accountCode === '1102' ? '1101' : l.accountCode;
          if (lc !== code) continue;
          const d = Number(l.debit) || 0;
          const c = Number(l.credit) || 0;
          deltaBase += isDebitNormal ? d - c : c - d;
        }
      }
      if (Math.abs(deltaBase) > 0.005) {
        acc.balance = Number(((Number(acc.balance) || 0) + deltaBase).toFixed(2));
      }
    }

    for (const pr of productList) {
      if (!existingComputerProductIds.has(pr.id)) continue;
      let stockDelta = 0;
      for (const inv of newlyAddedInvoicesForBalance) {
        if (inv.status === 'cancelled') continue;
        for (const it of inv.items || []) {
          if (it.productId !== pr.id) continue;
          const qty = Number(it.qty) || 0;
          if (inv.invoiceType === 'sale' || inv.invoiceType === 'purchase_return') {
            stockDelta -= qty;
          } else if (inv.invoiceType === 'purchase' || inv.invoiceType === 'sale_return') {
            stockDelta += qty;
          }
        }
      }
      if (stockDelta !== 0) {
        pr.stockQty = Number(((Number(pr.stockQty) || 0) + stockDelta).toFixed(2));
      }
    }
  }

  const finalAccounts = Array.from(accountById.values());
  const finalSettings: WorkspaceSettings | null =
    mode === 'smart_merge'
      ? ({
          ...DEFAULT_SETTINGS,
          ...(incoming.settings || {}),
          ...(current.settings || {}),
          ownerId,
        } as WorkspaceSettings)
      : incoming.settings
      ? ({
          ...DEFAULT_SETTINGS,
          ...incoming.settings,
          ownerId,
        } as WorkspaceSettings)
      : current.settings;

  const totalFinalRecords =
    finalAccounts.length +
    partyList.length +
    productList.length +
    imeiList.length +
    finalInvoices.length +
    finalRepairs.length +
    finalInstallments.length +
    finalVouchers.length;

  return {
    merged: {
      accounts: finalAccounts,
      parties: partyList,
      products: productList,
      imeis: imeiList,
      invoices: finalInvoices,
      repairs: finalRepairs,
      installments: finalInstallments,
      vouchers: finalVouchers,
      settings: finalSettings,
    },
    obsoleteIds: {
      accounts: Array.from(obsoleteAccountIds),
      parties: Array.from(obsoletePartyIds),
      products: Array.from(obsoleteProductIds),
      imeis: Array.from(obsoleteImeiIds),
      invoices: Array.from(obsoleteInvoiceIds),
      repairs: Array.from(obsoleteRepairIds),
      installments: Array.from(obsoleteInstallmentIds),
      vouchers: Array.from(obsoleteVoucherIds),
    },
    stats: {
      mode,
      addedRecords,
      updatedRecords,
      skippedDuplicates,
      renumberedConflicts,
      removedDuplicatesCount:
        obsoleteAccountIds.size +
        obsoletePartyIds.size +
        obsoleteProductIds.size +
        obsoleteImeiIds.size +
        obsoleteInvoiceIds.size +
        obsoleteRepairIds.size +
        obsoleteInstallmentIds.size +
        obsoleteVoucherIds.size,
      totalFinalRecords,
    },
  };
}
