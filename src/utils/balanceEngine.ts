import {
  Account,
  ALL_CASHBOXES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  convertToBase,
  CurrencyCode,
  getEffectiveRates,
  Invoice,
  Party,
  RepairCard,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import {
  computeAccountMultiCurrencyBalances,
  computeAccountMultiCurrencyStatement,
  computeAllAccountsBaseBalanceMap,
  computeAllAccountsMultiCurrencyMap,
  computeAllPartiesMultiCurrencyMap,
  computePartyMultiCurrencyStatement,
  type CurrencyBalanceSummary,
  isAnyCashboxAccountCode,
  type MultiCurrencyStatementResult,
  SUPPORTED_CURRENCIES,
} from '../lib/multiCurrencyStatement';

export type CurrencyBalanceMap = Record<CurrencyCode, number>;

export const MONEY_SCALE = 100;
export const RATE_SCALE = 10000;

/** Strict fixed-point conversion to integer cents (eliminates IEEE-754 drift). */
export function toCents(value: number | string | undefined | null): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + (num >= 0 ? Number.EPSILON : -Number.EPSILON)) * MONEY_SCALE);
}

/** Converts integer cents back to exact 2-decimal number. */
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents) || cents === 0) return 0;
  return Math.round(cents) / MONEY_SCALE;
}

export function roundMoney(value: number | string | undefined | null): number {
  return fromCents(toCents(value));
}

export function exactAdd(a: number, b: number): number {
  return fromCents(toCents(a) + toCents(b));
}

export function exactSub(a: number, b: number): number {
  return fromCents(toCents(a) - toCents(b));
}

export function exactSum(values: Array<number | undefined | null>): number {
  let totalCents = 0;
  for (const v of values) {
    totalCents += toCents(v);
  }
  return fromCents(totalCents);
}

/** Soft-delete and lifecycle status guards used everywhere across AMH. */
export function isRecordActive<T>(rec: T | null | undefined): rec is T {
  return Boolean(rec) && (rec as { isDeleted?: boolean }).isDeleted !== true;
}

export function isInvoiceActive(inv: Invoice | null | undefined): inv is Invoice {
  return isRecordActive(inv) && inv.status !== 'cancelled';
}

export function isVoucherActive(v: Voucher | null | undefined): v is Voucher {
  return isRecordActive(v) && v.status !== 'reversed';
}

export function isRepairActive(r: RepairCard | null | undefined): r is RepairCard {
  return isRecordActive(r);
}

export function emptyCurrencyMap(): CurrencyBalanceMap {
  return { YER: 0, SAR: 0, USD: 0 };
}

/** Display-only estimated equivalent in base currency (NEVER mutates native currency maps). */
export function computeEstimatedBaseEquivalent(
  byCurrency: CurrencyBalanceMap,
  settings: WorkspaceSettings
): number {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const ratesMap = getEffectiveRates(settings);
  let totalCents = 0;
  for (const cur of SUPPORTED_CURRENCIES) {
    const val = roundMoney(byCurrency[cur]);
    if (val === 0) continue;
    const eq = cur === baseCur ? val : convertToBase(val, Number(ratesMap[cur]) || 1);
    totalCents += toCents(eq);
  }
  return fromCents(totalCents);
}

export function summariesToCurrencyMap(
  summaries: CurrencyBalanceSummary[] | Record<CurrencyCode, CurrencyBalanceSummary>
): CurrencyBalanceMap {
  const out = emptyCurrencyMap();
  if (Array.isArray(summaries)) {
    for (const s of summaries) {
      if (s && SUPPORTED_CURRENCIES.includes(s.currency)) {
        out[s.currency] = roundMoney(s.closingBalance);
      }
    }
  } else if (summaries && typeof summaries === 'object') {
    for (const cur of SUPPORTED_CURRENCIES) {
      out[cur] = roundMoney(summaries[cur]?.closingBalance);
    }
  }
  return out;
}

// Direct single-source-of-truth delegates (all filter isDeleted === true and use integer cents)
export {
  computeAccountMultiCurrencyBalances as computeAccountBalancesExact,
  computeAccountMultiCurrencyStatement as computeAccountStatementExact,
  computeAllAccountsBaseBalanceMap as computeAllAccountsBaseBalanceExactMap,
  computeAllAccountsMultiCurrencyMap as computeAllAccountsBalancesMap,
  computeAllPartiesMultiCurrencyMap as computeAllPartiesBalancesMap,
  computePartyMultiCurrencyStatement as computePartyStatementExact,
  isAnyCashboxAccountCode,
  SUPPORTED_CURRENCIES,
};

export interface CashboxBalanceEntry {
  key: CashboxType;
  code: string;
  label: string;
  balances: CurrencyBalanceMap;
  summaries: CurrencyBalanceSummary[];
  /** Display-only estimated equivalent in base currency. */
  estimatedBaseEquivalent: number;
}

export function computeCashboxBalancesExact(
  accounts: Account[],
  vouchers: Voucher[],
  invoices: Invoice[],
  settings: WorkspaceSettings
): CashboxBalanceEntry[] {
  const activeAccounts = accounts.filter(isRecordActive);
  const activeVouchers = vouchers.filter(isVoucherActive);
  const activeInvoices = invoices.filter(isInvoiceActive);
  const accByCode = new Map(activeAccounts.map((a) => [a.code, a]));
  const allMap = computeAllAccountsMultiCurrencyMap(
    activeAccounts,
    activeVouchers,
    activeInvoices,
    settings
  );

  return ALL_CASHBOXES.map((cb) => {
    const code = CASHBOX_ACCOUNT_CODES[cb];
    const acc = accByCode.get(code);
    const curMap =
      allMap.get(code) ||
      computeAccountMultiCurrencyBalances(acc, activeVouchers, activeInvoices, settings, code);
    const currenciesToShow: CurrencyCode[] = cb === 'main' ? ['YER'] : SUPPORTED_CURRENCIES;
    const summaries = currenciesToShow.map((c) => curMap[c]);
    const balances = emptyCurrencyMap();
    for (const s of summaries) {
      if (s) balances[s.currency] = roundMoney(s.closingBalance);
    }
    return {
      key: cb,
      code,
      label: CASHBOX_LABELS[cb],
      balances,
      summaries,
      estimatedBaseEquivalent: computeEstimatedBaseEquivalent(balances, settings),
    };
  });
}

export interface ReceivablesPayablesSummary {
  /** Positive net balances owed TO the business (لنا), strictly separated per currency. */
  receivables: CurrencyBalanceMap;
  /** Positive net balances owed BY the business (علينا), strictly separated per currency. */
  payables: CurrencyBalanceMap;
  debtorCount: number;
  creditorCount: number;
}

export function computeReceivablesAndPayablesByCurrency(
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings
): ReceivablesPayablesSummary {
  const activeParties = parties.filter(isRecordActive);
  const activeInvoices = invoices.filter(isInvoiceActive);
  const activeVouchers = vouchers.filter(isVoucherActive);

  const stmtMap = computeAllPartiesMultiCurrencyMap(
    activeParties,
    activeInvoices,
    activeVouchers,
    settings,
    { includeDetails: false }
  );

  const recCents = { YER: 0, SAR: 0, USD: 0 };
  const payCents = { YER: 0, SAR: 0, USD: 0 };
  let debtorCount = 0;
  let creditorCount = 0;

  for (const party of activeParties) {
    const stmt = stmtMap.get(party.id);
    if (!stmt) continue;
    let hasRec = false;
    let hasPay = false;
    for (const s of stmt.currencySummaries) {
      const c = toCents(s.closingBalance);
      if (c > 0) {
        recCents[s.currency] += c;
        hasRec = true;
      } else if (c < 0) {
        payCents[s.currency] += Math.abs(c);
        hasPay = true;
      }
    }
    if (hasRec) debtorCount += 1;
    if (hasPay) creditorCount += 1;
  }

  return {
    receivables: {
      YER: fromCents(recCents.YER),
      SAR: fromCents(recCents.SAR),
      USD: fromCents(recCents.USD),
    },
    payables: {
      YER: fromCents(payCents.YER),
      SAR: fromCents(payCents.SAR),
      USD: fromCents(payCents.USD),
    },
    debtorCount,
    creditorCount,
  };
}

export interface TransactionBalanceSnapshot {
  currency: CurrencyCode;
  previousBalance: number;
  currentBalance: number;
  previousByCurrency: CurrencyBalanceMap;
  currentByCurrency: CurrencyBalanceMap;
  hasMatchedParty: boolean;
}

function findMatchingParty(
  doc: { partyId?: string; partyName?: string },
  parties: Party[]
): Party | null {
  const activeParties = parties.filter(isRecordActive);
  if (doc.partyId) {
    const byId = activeParties.find((p) => p.id === doc.partyId);
    if (byId) return byId;
  }
  const cleanName = String(doc.partyName || '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleanName) return null;
  return (
    activeParties.find(
      (p) =>
        String(p.name || '')
          .replace(/[إأآا]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/ى/g, 'ي')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase() === cleanName
    ) || null
  );
}

/**
 * Computes exact Previous Balance (before this transaction) and Current Balance
 * (immediately after this transaction) per currency directly from the unified ledger.
 */
export function computePreviousAndCurrentBalanceForInvoice(
  invoice: Invoice,
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings
): TransactionBalanceSnapshot | null {
  const matched = findMatchingParty(invoice, parties);
  if (!matched) return null;

  const activeInvoices = invoices.filter(isInvoiceActive);
  const activeVouchers = vouchers.filter(isVoucherActive);
  const stmt: MultiCurrencyStatementResult = computePartyMultiCurrencyStatement(
    matched,
    activeInvoices,
    activeVouchers,
    settings,
    {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties: parties.filter(isRecordActive),
    }
  );

  const curByCents: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const prevByCents: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

  for (const s of stmt.currencySummaries) {
    curByCents[s.currency] = toCents(s.openingBalance);
    prevByCents[s.currency] = toCents(s.openingBalance);
  }

  let reachedTarget = false;
  const targetPrefix = `${invoice.id}_`;

  for (const row of stmt.rows) {
    const isTargetRow = row.id.startsWith(targetPrefix) || row.linkedInvoice?.id === invoice.id;
    const deltaCents = toCents(row.debit) - toCents(row.credit);
    if (isTargetRow) {
      reachedTarget = true;
      curByCents[row.currency] += deltaCents;
      continue;
    }
    if (!reachedTarget) {
      prevByCents[row.currency] += deltaCents;
      curByCents[row.currency] += deltaCents;
    }
  }

  const invCur: CurrencyCode = invoice.currency || settings.baseCurrency || 'YER';
  const previousByCurrency: CurrencyBalanceMap = {
    YER: fromCents(prevByCents.YER),
    SAR: fromCents(prevByCents.SAR),
    USD: fromCents(prevByCents.USD),
  };
  const currentByCurrency: CurrencyBalanceMap = {
    YER: fromCents(curByCents.YER),
    SAR: fromCents(curByCents.SAR),
    USD: fromCents(curByCents.USD),
  };

  return {
    currency: invCur,
    previousBalance: previousByCurrency[invCur],
    currentBalance: currentByCurrency[invCur],
    previousByCurrency,
    currentByCurrency,
    hasMatchedParty: true,
  };
}

export function computePreviousAndCurrentBalanceForVoucher(
  voucher: Voucher,
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings
): TransactionBalanceSnapshot | null {
  const matched = findMatchingParty(voucher, parties);
  if (!matched) return null;

  const activeInvoices = invoices.filter(isInvoiceActive);
  const activeVouchers = vouchers.filter(isVoucherActive);
  const stmt: MultiCurrencyStatementResult = computePartyMultiCurrencyStatement(
    matched,
    activeInvoices,
    activeVouchers,
    settings,
    {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties: parties.filter(isRecordActive),
    }
  );

  const curByCents: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const prevByCents: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

  for (const s of stmt.currencySummaries) {
    curByCents[s.currency] = toCents(s.openingBalance);
    prevByCents[s.currency] = toCents(s.openingBalance);
  }

  let reachedTarget = false;
  const targetPrefix = `${voucher.id}_`;

  for (const row of stmt.rows) {
    const isTargetRow =
      row.id === voucher.id ||
      row.id.startsWith(targetPrefix) ||
      row.linkedVoucher?.id === voucher.id;
    const deltaCents = toCents(row.debit) - toCents(row.credit);
    if (isTargetRow) {
      reachedTarget = true;
      curByCents[row.currency] += deltaCents;
      continue;
    }
    if (!reachedTarget) {
      prevByCents[row.currency] += deltaCents;
      curByCents[row.currency] += deltaCents;
    }
  }

  const vCur: CurrencyCode = voucher.currency || settings.baseCurrency || 'YER';
  const previousByCurrency: CurrencyBalanceMap = {
    YER: fromCents(prevByCents.YER),
    SAR: fromCents(prevByCents.SAR),
    USD: fromCents(prevByCents.USD),
  };
  const currentByCurrency: CurrencyBalanceMap = {
    YER: fromCents(curByCents.YER),
    SAR: fromCents(curByCents.SAR),
    USD: fromCents(curByCents.USD),
  };

  return {
    currency: vCur,
    previousBalance: previousByCurrency[vCur],
    currentBalance: currentByCurrency[vCur],
    previousByCurrency,
    currentByCurrency,
    hasMatchedParty: true,
  };
}

/** Fast deterministic FNV-1a 32-bit hash for exact PC ↔ Mobile parity verification. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Computes a deterministic checksum over every active account's & party's exact
 * isolated { YER, SAR, USD } balances in integer cents.
 * Identical on PC (Master) and Mobile (Read-Only) when balances match to 0.00.
 */
export function computeBalanceChecksum(
  accounts: Account[],
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings
): string {
  const activeAccounts = accounts.filter(isRecordActive);
  const activeParties = parties.filter(isRecordActive);
  const activeInvoices = invoices.filter(isInvoiceActive);
  const activeVouchers = vouchers.filter(isVoucherActive);

  const accMap = computeAllAccountsMultiCurrencyMap(
    activeAccounts,
    activeVouchers,
    activeInvoices,
    settings
  );
  const partyMap = computeAllPartiesMultiCurrencyMap(
    activeParties,
    activeInvoices,
    activeVouchers,
    settings,
    { includeDetails: false }
  );

  const parts: string[] = [];

  const sortedCodes = Array.from(accMap.keys()).sort();
  for (const code of sortedCodes) {
    const m = accMap.get(code);
    if (!m) continue;
    const y = toCents(m.YER?.closingBalance);
    const s = toCents(m.SAR?.closingBalance);
    const u = toCents(m.USD?.closingBalance);
    if (y !== 0 || s !== 0 || u !== 0) {
      parts.push(`A:${code}:${y}:${s}:${u}`);
    }
  }

  const sortedParties = activeParties.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const p of sortedParties) {
    const st = partyMap.get(p.id);
    if (!st) continue;
    const map = summariesToCurrencyMap(st.currencySummaries);
    const y = toCents(map.YER);
    const s = toCents(map.SAR);
    const u = toCents(map.USD);
    if (y !== 0 || s !== 0 || u !== 0) {
      parts.push(`P:${p.id}:${y}:${s}:${u}`);
    }
  }

  const digest = fnv1aHex(parts.join('|'));
  return `v2:${digest}:${sortedCodes.length}:${sortedParties.length}`;
}

export interface ReconciliationPlan {
  accountUpdates: Array<{ id: string; code: string; oldBalance: number; newBalance: number }>;
  partyUpdates: Array<{ id: string; name: string; oldBalance: number; newBalance: number }>;
  checksum: string;
}

/**
 * Pure reconciliation planner: finds every cached account/party `balance` field
 * whose value drifts from the exact weighted balance by >= 0.01 (1 cent).
 */
export function computeReconciliationPlan(
  accounts: Account[],
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  repairs: RepairCard[],
  settings: WorkspaceSettings
): ReconciliationPlan {
  const activeAccounts = accounts.filter(isRecordActive);
  const activeParties = parties.filter(isRecordActive);
  const activeInvoices = invoices.filter(isInvoiceActive);
  const activeVouchers = vouchers.filter(isVoucherActive);
  const activeRepairs = repairs.filter(isRepairActive);

  const accBaseMap = computeAllAccountsBaseBalanceMap(
    activeAccounts,
    activeVouchers,
    activeInvoices,
    settings
  );

  const accountUpdates: ReconciliationPlan['accountUpdates'] = [];
  for (const acc of activeAccounts) {
    if (!acc?.id || acc.isGroup) continue;
    const info = accBaseMap.get(acc.code);
    if (!info) continue;
    const hasOpening = Boolean(acc.openingBalances && typeof acc.openingBalances === 'object');
    const isOperational = ['11', '12', '13', '21', '4', '5'].some((p) => acc.code.startsWith(p));
    if (!hasOpening && info.postedBaseDelta === 0 && !isOperational) continue;
    const oldCents = toCents(acc.balance);
    const newCents = toCents(info.expectedBaseBalance);
    if (Math.abs(newCents - oldCents) >= 1) {
      accountUpdates.push({
        id: acc.id,
        code: acc.code,
        oldBalance: fromCents(oldCents),
        newBalance: fromCents(newCents),
      });
    }
  }

  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const rates = getEffectiveRates(settings);
  const partyStmtMap = computeAllPartiesMultiCurrencyMap(
    activeParties,
    activeInvoices,
    activeVouchers,
    settings,
    { includeDetails: false }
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
    activeVouchers
      .filter((v) => v.sourceModule === 'repair' && v.sourceRef)
      .map((v) => String(v.sourceRef).trim())
  );

  const partyUpdates: ReconciliationPlan['partyUpdates'] = [];
  for (const party of activeParties) {
    if (!party?.id) continue;
    const hasExplicitOpening = Boolean(
      party.openingBalances && typeof party.openingBalances === 'object'
    );
    // Preserve legacy parties without explicit openingBalances (consistent with selfReconciliationAuditor autoFixable=false)
    if (!hasExplicitOpening || !party.openingBalances) continue;
    const stmt = partyStmtMap.get(party.id);
    if (!stmt) continue;
    const ob = party.openingBalances;
    const openBaseCents =
      toCents(baseCur === 'YER' ? Number(ob.YER) || 0 : convertToBase(Number(ob.YER) || 0, Number(rates.YER) || 1)) +
      toCents(baseCur === 'SAR' ? Number(ob.SAR) || 0 : convertToBase(Number(ob.SAR) || 0, Number(rates.SAR) || 1)) +
      toCents(baseCur === 'USD' ? Number(ob.USD) || 0 : convertToBase(Number(ob.USD) || 0, Number(rates.USD) || 1));

    const normName = normAr(party.name);
    let unvoucheredRepairCents = 0;
    for (const rep of activeRepairs) {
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
      unvoucheredRepairCents += toCents(repCur === baseCur ? rem : convertToBase(rem, repFx));
    }

    const expectedCents =
      openBaseCents + toCents(stmt.historicalBaseNetEffect ?? 0) + unvoucheredRepairCents;
    const oldCents = toCents(party.balance);
    if (Math.abs(expectedCents - oldCents) >= 1) {
      partyUpdates.push({
        id: party.id,
        name: party.name,
        oldBalance: fromCents(oldCents),
        newBalance: fromCents(expectedCents),
      });
    }
  }

  const checksum = computeBalanceChecksum(
    activeAccounts,
    activeParties,
    activeInvoices,
    activeVouchers,
    settings
  );

  return { accountUpdates, partyUpdates, checksum };
}

export interface MemoizedBalanceBundle {
  rev: string | number;
  settingsSig: string;
  accountsMap: Map<string, Record<CurrencyCode, CurrencyBalanceSummary>>;
  partiesMap: Map<string, MultiCurrencyStatementResult>;
  cashboxes: CashboxBalanceEntry[];
  receivablesPayables: ReceivablesPayablesSummary;
  checksum: string;
}

const balanceMemoCache = new Map<string, MemoizedBalanceBundle>();
const MAX_BALANCE_CACHE_ENTRIES = 6;

function buildSettingsSignature(settings: WorkspaceSettings): string {
  const rates = getEffectiveRates(settings);
  return `${settings.baseCurrency || 'YER'}|${rates.YER}|${rates.SAR}|${rates.USD}`;
}

/**
 * Revision-memoized unified balance computation.
 * Reuses exact cached maps instantly when `rev` and FX rates match,
 * preventing redundant O(N) scans across tab switches and keystrokes at 50,000+ records.
 */
export function computeAllBalancesMemoized(params: {
  rev: string | number;
  accounts: Account[];
  parties: Party[];
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs?: RepairCard[];
  settings: WorkspaceSettings;
}): MemoizedBalanceBundle {
  const settingsSig = buildSettingsSignature(params.settings);
  const cacheKey = `${params.rev}::${settingsSig}`;
  const hit = balanceMemoCache.get(cacheKey);
  if (hit) return hit;

  const activeAccounts = params.accounts.filter(isRecordActive);
  const activeParties = params.parties.filter(isRecordActive);
  const activeInvoices = params.invoices.filter(isInvoiceActive);
  const activeVouchers = params.vouchers.filter(isVoucherActive);

  const accountsMap = computeAllAccountsMultiCurrencyMap(
    activeAccounts,
    activeVouchers,
    activeInvoices,
    params.settings
  );
  const partiesMap = computeAllPartiesMultiCurrencyMap(
    activeParties,
    activeInvoices,
    activeVouchers,
    params.settings,
    { includeDetails: false }
  );
  const cashboxes = computeCashboxBalancesExact(
    activeAccounts,
    activeVouchers,
    activeInvoices,
    params.settings
  );
  const receivablesPayables = computeReceivablesAndPayablesByCurrency(
    activeParties,
    activeInvoices,
    activeVouchers,
    params.settings
  );
  const checksum = computeBalanceChecksum(
    activeAccounts,
    activeParties,
    activeInvoices,
    activeVouchers,
    params.settings
  );

  const bundle: MemoizedBalanceBundle = {
    rev: params.rev,
    settingsSig,
    accountsMap,
    partiesMap,
    cashboxes,
    receivablesPayables,
    checksum,
  };

  if (balanceMemoCache.size >= MAX_BALANCE_CACHE_ENTRIES) {
    const oldestKey = balanceMemoCache.keys().next().value;
    if (oldestKey !== undefined) {
      balanceMemoCache.delete(oldestKey);
    }
  }
  balanceMemoCache.set(cacheKey, bundle);
  return bundle;
}

export function clearBalanceMemoCache(): void {
  balanceMemoCache.clear();
}

export interface FiscalYearClosingSnapshot {
  fiscalYearEndDate: string;
  createdAt: string;
  readOnlyArchive: true;
  accountOpeningBalances: Array<{
    id: string;
    code: string;
    name: string;
    closingByCurrency: CurrencyBalanceMap;
  }>;
  partyOpeningBalances: Array<{
    id: string;
    name: string;
    closingByCurrency: CurrencyBalanceMap;
  }>;
  archivedInvoiceIds: string[];
  archivedVoucherIds: string[];
  postCutoffInvoiceIds: string[];
  postCutoffVoucherIds: string[];
  balanceChecksum: string;
}

/**
 * Pure, non-destructive Fiscal Year / Period Closing helper.
 * Produces an audited read-only opening-balance snapshot as of `fiscalYearEndDate`
 * while keeping all historical invoices and vouchers untouched.
 */
export function buildFiscalYearClosingSnapshot(params: {
  fiscalYearEndDate: string;
  accounts: Account[];
  parties: Party[];
  invoices: Invoice[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
}): FiscalYearClosingSnapshot {
  const cutoff = String(params.fiscalYearEndDate || '').trim();
  const activeAccounts = params.accounts.filter(isRecordActive);
  const activeParties = params.parties.filter(isRecordActive);
  const activeInvoices = params.invoices.filter(isInvoiceActive);
  const activeVouchers = params.vouchers.filter(isVoucherActive);

  const archivedInvoices: Invoice[] = [];
  const postCutoffInvoiceIds: string[] = [];
  for (const inv of activeInvoices) {
    const d = String(inv.date || '').slice(0, 10);
    if (cutoff && d && d <= cutoff) {
      archivedInvoices.push(inv);
    } else if (!cutoff) {
      archivedInvoices.push(inv);
    } else {
      postCutoffInvoiceIds.push(inv.id);
    }
  }

  const archivedVouchers: Voucher[] = [];
  const postCutoffVoucherIds: string[] = [];
  for (const v of activeVouchers) {
    const d = String(v.date || '').slice(0, 10);
    if (cutoff && d && d <= cutoff) {
      archivedVouchers.push(v);
    } else if (!cutoff) {
      archivedVouchers.push(v);
    } else {
      postCutoffVoucherIds.push(v.id);
    }
  }

  const accMap = computeAllAccountsMultiCurrencyMap(
    activeAccounts,
    archivedVouchers,
    archivedInvoices,
    params.settings
  );
  const partyMap = computeAllPartiesMultiCurrencyMap(
    activeParties,
    archivedInvoices,
    archivedVouchers,
    params.settings,
    { includeDetails: false }
  );

  const accountOpeningBalances = activeAccounts
    .filter((a) => !a.isGroup)
    .map((a) => {
      const m = accMap.get(a.code);
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        closingByCurrency: m
          ? summariesToCurrencyMap(m)
          : emptyCurrencyMap(),
      };
    });

  const partyOpeningBalances = activeParties.map((p) => {
    const st = partyMap.get(p.id);
    return {
      id: p.id,
      name: p.name,
      closingByCurrency: st
        ? summariesToCurrencyMap(st.currencySummaries)
        : emptyCurrencyMap(),
    };
  });

  const balanceChecksum = computeBalanceChecksum(
    activeAccounts,
    activeParties,
    archivedInvoices,
    archivedVouchers,
    params.settings
  );

  return {
    fiscalYearEndDate: cutoff,
    createdAt: new Date().toISOString(),
    readOnlyArchive: true,
    accountOpeningBalances,
    partyOpeningBalances,
    archivedInvoiceIds: archivedInvoices.map((i) => i.id),
    archivedVoucherIds: archivedVouchers.map((v) => v.id),
    postCutoffInvoiceIds,
    postCutoffVoucherIds,
    balanceChecksum,
  };
}
