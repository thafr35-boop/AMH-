import {
  Account,
  CASHBOX_ACCOUNT_CODES,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  getEffectiveRatesForDate,
  Invoice,
  Party,
  Voucher,
  VOUCHER_TYPE_LABELS,
  WorkspaceSettings,
} from '../types/amh';

export interface StatementSubItem {
  label: string;
  detail: string;
  amountText?: string;
}

function toCentsLocal(value: number | string | undefined | null): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + (num >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100);
}

function fromCentsLocal(cents: number): number {
  if (!Number.isFinite(cents) || cents === 0) return 0;
  return Math.round(cents) / 100;
}

export function buildSubItemsForMovement(
  linkedInvoice: Invoice | undefined,
  linkedVoucher: Voucher | undefined,
  includeInvoiceDetails: boolean,
  includeVoucherDetails: boolean,
  baseCurrency: WorkspaceSettings['baseCurrency'],
  partyFilter?: { partyId?: string; partyName?: string }
): StatementSubItem[] {
  const out: StatementSubItem[] = [];
  if (includeInvoiceDetails && linkedInvoice) {
    for (const it of linkedInvoice.items) {
      out.push({
        label: 'صنف',
        detail: `${it.name}${it.imei ? ` [IMEI: ${it.imei}]` : ''}${it.note?.trim() ? ` — ملاحظة: ${it.note.trim()}` : ''} — الكمية: ${it.qty} × ${formatMoney(it.unitPrice, linkedInvoice.currency)}`,
        amountText: formatMoney(it.total, linkedInvoice.currency),
      });
    }
  }
  if (includeVoucherDetails && linkedVoucher && !linkedInvoice) {
    const vLines = enrichVoucherLinesWithParties(linkedVoucher);
    const normFilterName = String(partyFilter?.partyName || '').trim().toLowerCase();

    for (let i = 0; i < vLines.length; i++) {
      const vl = vLines[i];
      if (partyFilter && (partyFilter.partyId || normFilterName)) {
        const lineHasParty = Boolean(vl.partyId || vl.partyName);
        if (lineHasParty) {
          const matchId = partyFilter.partyId && vl.partyId === partyFilter.partyId;
          const matchName =
            normFilterName &&
            vl.partyName &&
            String(vl.partyName).trim().toLowerCase() === normFilterName;
          if (!matchId && !matchName) continue;
        } else {
          const prevLine = i > 0 ? vLines[i - 1] : undefined;
          const nextLine = i + 1 < vLines.length ? vLines[i + 1] : undefined;
          const neighbor =
            linkedVoucher.voucherType === 'receipt' ? nextLine : prevLine;
          if (neighbor && (neighbor.partyId || neighbor.partyName)) {
            const matchNeighborId =
              partyFilter.partyId && neighbor.partyId === partyFilter.partyId;
            const matchNeighborName =
              normFilterName &&
              neighbor.partyName &&
              String(neighbor.partyName).trim().toLowerCase() === normFilterName;
            if (!matchNeighborId && !matchNeighborName) continue;
          }
        }
      }

      const lineCur = vl.currency || linkedVoucher.currency || baseCurrency;
      const hasNative = typeof vl.nativeAmount === 'number' && vl.nativeAmount > 0;
      const debitVal = vl.debit > 0 ? (hasNative ? vl.nativeAmount! : vl.debit) : 0;
      const creditVal = vl.credit > 0 ? (hasNative ? vl.nativeAmount! : vl.credit) : 0;
      out.push({
        label: vl.accountCode,
        detail: `${vl.accountName}${vl.partyName ? ` (${vl.partyName})` : ''}${vl.memo ? ` — ${vl.memo}` : ''}`,
        amountText:
          debitVal > 0
            ? `مدين ${formatMoney(debitVal, lineCur)}`
            : `دائن ${formatMoney(creditVal, lineCur)}`,
      });
    }
  }
  return out;
}

export const SUPPORTED_CURRENCIES: CurrencyCode[] = ['YER', 'SAR', 'USD'];

const ALL_CASHBOX_CODE_SET = new Set<string>([
  '1101',
  '1102',
  ...Object.values(CASHBOX_ACCOUNT_CODES),
]);

/**
 * The main physical cashbox ("الصندوق" — account 1101 / legacy 1102) operates STRICTLY in Yemeni Riyal (YER) only.
 * Any USD/SAR invoice, receipt, payment, transfer, or opening balance touching the main cashbox
 * is automatically recorded and reported in YER.
 */
export function isMainCashboxCode(code?: string): boolean {
  const clean = String(code || '').trim();
  return clean === '1101' || clean === '1102';
}

export function isAnyCashboxAccountCode(code?: string): boolean {
  return ALL_CASHBOX_CODE_SET.has(String(code || '').trim());
}

/**
 * Returns true when an invoice is a non-walk-in credit (or installment) sales/purchase return.
 * Such returns adjust customer/supplier receivables or payables ONLY and must NEVER touch cashbox liquidity.
 */
export function isCreditReturnInvoice(inv?: Invoice | null): boolean {
  if (!inv || inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) {
    return false;
  }
  const isReturn = inv.invoiceType === 'sale_return' || inv.invoiceType === 'purchase_return';
  if (!isReturn) return false;
  const isCreditLike = inv.paymentMethod === 'credit' || inv.paymentMethod === 'installment';
  if (!isCreditLike) return false;
  const cleanName = String(inv.partyName || '').trim().replace(/\s+/g, ' ');
  if (cleanName === 'عميل نقدي' || cleanName === 'مورد نقدي') return false;
  return Boolean(String(inv.partyId || '').trim() || cleanName);
}

/**
 * Returns true when an invoice is a pure credit invoice with zero paid amount (paidAmount === 0).
 * Such invoices must NEVER alter cashbox balances even if a historical voucher was misposted to a cashbox.
 */
export function isPureCreditInvoiceZeroPaid(inv?: Invoice | null): boolean {
  if (!inv || inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) {
    return false;
  }
  return inv.paymentMethod === 'credit' && Math.abs(Number(inv.paidAmount) || 0) <= 0.005;
}

export function toYerAmountFromBase(
  baseAmt: number,
  baseCur: CurrencyCode,
  ratesMap: Record<CurrencyCode, number>
): number {
  const clean = Number(baseAmt) || 0;
  if (clean === 0) return 0;
  if (baseCur === 'YER') return Number(clean.toFixed(2));
  const yerRate = Number(ratesMap.YER) || 1;
  return convertBaseToForeign(clean, yerRate);
}

export interface CurrencyBalanceSummary {
  currency: CurrencyCode;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  movementsCount: number;
}

export interface MultiCurrencyStatementRow {
  id: string;
  date: string;
  docNo: string;
  docTypeLabel: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  currency: CurrencyCode;
  sourceModule: string;
  linkedInvoice?: Invoice;
  linkedVoucher?: Voucher;
  subItems?: StatementSubItem[];
}

export interface MultiCurrencyStatementResult {
  rows: MultiCurrencyStatementRow[];
  currencySummaries: CurrencyBalanceSummary[];
  activeCurrencies: CurrencyCode[];
  primarySummary: CurrencyBalanceSummary;
  historicalBaseNetEffect?: number;
}

export function getCurrencyShortSymbol(code: CurrencyCode): string {
  if (code === 'SAR') return 'ر.س';
  if (code === 'USD') return '$';
  return 'ر.ي';
}

export function getCurrencyFullLabel(code: CurrencyCode): string {
  return CURRENCY_NAMES[code] || code;
}

/**
 * Formats an inline unmixed multi-currency summary string (e.g. "150,000 ر.ي | 500 ر.س | 100 $")
 */
export function formatMultiCurrencyBalancesInline(
  summaries: CurrencyBalanceSummary[],
  options?: { onlyPositiveNet?: boolean; isSupplier?: boolean }
): string {
  const nonZero = summaries.filter((s) => {
    const net = options?.isSupplier ? -s.closingBalance : s.closingBalance;
    if (options?.onlyPositiveNet) return net > 0.009;
    return Math.abs(s.closingBalance) > 0.009 || s.movementsCount > 0;
  });

  if (nonZero.length === 0) {
    return formatMoney(0, 'YER');
  }

  return nonZero
    .map((s) => {
      const val = options?.isSupplier ? -s.closingBalance : s.closingBalance;
      return formatMoney(val, s.currency);
    })
    .join('  |  ');
}

interface PartyLookupIndex {
  byId: Map<string, Party>;
  byName: Map<string, Party>;
}

const partyLookupCache = new WeakMap<Party[], PartyLookupIndex>();

function getPartyLookupIndex(parties: Party[]): PartyLookupIndex {
  let cached = partyLookupCache.get(parties);
  if (cached) return cached;
  const byId = new Map<string, Party>();
  const byName = new Map<string, Party>();
  for (const p of parties) {
    if (!p) continue;
    if (p.id) byId.set(p.id, p);
    const norm = String(p.name || '').trim().toLowerCase();
    if (norm && !byName.has(norm)) {
      byName.set(norm, p);
    }
  }
  cached = { byId, byName };
  partyLookupCache.set(parties, cached);
  return cached;
}

const enrichedVoucherLinesCache = new WeakMap<
  Voucher,
  { partiesRef: Party[]; lines: Voucher['lines'] }
>();

/**
 * Reconstructs and enriches per-line partyId and partyName for both newly created and legacy
 * multi-party vouchers (such as VCH-2026-115 where customer names were stored in partyName,
 * description, or line memos before explicit line.partyId/partyName fields were persisted).
 */
export function enrichVoucherLinesWithParties(
  voucher: Voucher,
  parties: Party[] = []
): Voucher['lines'] {
  const vLines = Array.isArray(voucher?.lines) ? voucher.lines : [];
  if (vLines.length === 0) return vLines;

  const cachedEntry = enrichedVoucherLinesCache.get(voucher);
  if (cachedEntry && cachedEntry.partiesRef === parties) {
    return cachedEntry.lines;
  }

  const lookup = getPartyLookupIndex(parties);

  const findPartyByNameOrId = (id?: string, name?: string): Party | undefined => {
    if (id) {
      const byId = lookup.byId.get(id);
      if (byId) return byId;
    }
    if (name) {
      const norm = String(name).trim().toLowerCase();
      if (norm) {
        const byName = lookup.byName.get(norm);
        if (byName) return byName;
      }
    }
    return undefined;
  };

  const cleanExtractedName = (s: string) =>
    s
      .replace(/\(\+\d+\)\s*$/, '')
      .replace(/^(قبض من|صرف إلى|تحصيل من|سند قبض —|سند صرف —)\s+/i, '')
      .replace(/\s*\[[^\]]*\]\s*$/, '')
      .trim();

  const extractHeaderPartyNames = (): string[] => {
    const descMatch = String(voucher.description || '').match(/متعدد\s*\([^)]*\)\s*:\s*(.+)$/);
    const fromDesc = descMatch
      ? descMatch[1]
          .split(/\s*[،,]\s*/)
          .map(cleanExtractedName)
          .filter(Boolean)
      : [];

    const rawPartyName = String(voucher.partyName || '').trim();
    const fromPartyName =
      rawPartyName.includes('،') || rawPartyName.includes(',')
        ? rawPartyName
            .split(/\s*[،,]\s*/)
            .map(cleanExtractedName)
            .filter(Boolean)
        : rawPartyName
        ? [cleanExtractedName(rawPartyName)].filter(Boolean)
        : [];

    return fromPartyName.length >= fromDesc.length ? fromPartyName : fromDesc;
  };

  const headerNames = extractHeaderPartyNames();

  const extractNameFromMemo = (memo?: string): string | undefined => {
    const raw = String(memo || '').trim();
    if (!raw || raw.includes('متعدد (') || raw.includes('،')) return undefined;
    const stripped = cleanExtractedName(raw);
    if (!stripped || stripped === 'الصندوق' || stripped === 'حساب مقابل') return undefined;
    const known = findPartyByNameOrId(undefined, stripped);
    if (known) return known.name;
    if (/^(قبض من|صرف إلى|تحصيل من)\s+/i.test(raw)) {
      return stripped;
    }
    return undefined;
  };

  const cashCodes = new Set(['1101', '1102', '1110', '1120']);
  const isCounterLine = (l: Voucher['lines'][number]): boolean => {
    if (l.partyId || l.partyName) return true;
    const code = String(l.accountCode || '').trim();
    if (voucher.voucherType === 'receipt') {
      return (Number(l.credit) || 0) > 0 && !cashCodes.has(code);
    }
    if (voucher.voucherType === 'payment') {
      return (Number(l.debit) || 0) > 0 && !cashCodes.has(code);
    }
    return !cashCodes.has(code);
  };

  let counterIdx = 0;
  const enriched = vLines.map((line, idx) => {
    if (!isCounterLine(line)) {
      return line;
    }
    const currentCounterIdx = counterIdx;
    counterIdx += 1;

    if (line.partyId || line.partyName) {
      const matched = findPartyByNameOrId(line.partyId, line.partyName);
      if (matched) {
        return {
          ...line,
          partyId: matched.id,
          partyName: matched.name,
        };
      }
      return line;
    }

    const neighborMemo =
      voucher.voucherType === 'receipt' && idx > 0
        ? vLines[idx - 1]?.memo
        : voucher.voucherType === 'payment' && idx + 1 < vLines.length
        ? vLines[idx + 1]?.memo
        : undefined;

    const inferredName =
      extractNameFromMemo(line.memo) ||
      extractNameFromMemo(neighborMemo) ||
      headerNames[currentCounterIdx] ||
      (headerNames.length === 1 ? headerNames[0] : undefined);

    if (!inferredName) return line;

    const matched = findPartyByNameOrId(undefined, inferredName);
    return {
      ...line,
      ...(matched ? { partyId: matched.id } : {}),
      partyName: matched?.name || inferredName,
    };
  });

  enrichedVoucherLinesCache.set(voucher, { partiesRef: parties, lines: enriched });
  return enriched;
}

/**
 * Computes and formats a party's remaining balance across ALL currencies (YER / SAR / USD)
 * for Receipt & Payment Voucher notifications, thermal slips, and PDF previews.
 */
export function formatInvoiceRemainingAccountBalanceLabel(
  invoice: Invoice,
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings
): string {
  const remaining = Math.max(0, Number(invoice.total || 0) - Number(invoice.paidAmount ?? 0));
  const matchedParty =
    (invoice.partyId ? parties.find((p) => p.id === invoice.partyId) : undefined) ||
    (invoice.partyName
      ? parties.find((p) => normalizePartyName(p.name) === normalizePartyName(invoice.partyName))
      : undefined);

  if (!matchedParty) {
    return `إجمالي باقي الحساب: ${formatMoney(remaining, invoice.currency)}`;
  }

  const effectiveInvoices = invoices.some((i) => i.id === invoice.id)
    ? invoices.map((i) => (i.id === invoice.id ? invoice : i))
    : [...invoices, invoice];

  const summary = formatPartyMultiCurrencyRemainingSummary(
    matchedParty,
    effectiveInvoices,
    vouchers,
    settings,
    undefined,
    parties
  );
  const dirLabel =
    summary.direction === 'mixed'
      ? ''
      : summary.direction === 'for_you'
      ? ' (لكم)'
      : ' (عليكم)';
  return `إجمالي باقي الحساب${dirLabel}: ${summary.text}`;
}

export function formatVoucherRemainingAccountBalanceLabel(
  voucher: Voucher,
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings,
  explicitParty?: Party | null
): string | undefined {
  const matchedParty =
    explicitParty ||
    (voucher.partyId ? parties.find((p) => p.id === voucher.partyId) : undefined) ||
    (voucher.partyName
      ? parties.find((p) => normalizePartyName(p.name) === normalizePartyName(voucher.partyName))
      : undefined);
  if (!matchedParty) return undefined;

  const summary = formatPartyMultiCurrencyRemainingSummary(
    matchedParty,
    invoices,
    vouchers,
    settings,
    voucher,
    parties
  );
  const dirLabel =
    summary.direction === 'mixed'
      ? ''
      : summary.direction === 'for_you'
      ? ' (لكم)'
      : ' (عليكم)';
  return `إجمالي باقي الحساب${dirLabel}: ${summary.text}`;
}

export function formatPartyMultiCurrencyRemainingSummary(
  party: Party | null | undefined,
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings,
  currentVoucher?: Voucher,
  allParties?: Party[]
): {
  text: string;
  direction: 'on_you' | 'for_you' | 'mixed';
  currencySummaries: CurrencyBalanceSummary[];
} {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  if (!party) {
    return {
      text: formatMoney(0, currentVoucher?.currency || baseCur),
      direction: 'on_you',
      currencySummaries: [],
    };
  }

  const effectiveVouchers =
    currentVoucher && !vouchers.some((v) => v.id === currentVoucher.id)
      ? [...vouchers, currentVoucher]
      : vouchers;

  const stmt = computePartyMultiCurrencyStatement(
    party,
    invoices,
    effectiveVouchers,
    settings,
    {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties,
    }
  );

  const nonZero = stmt.currencySummaries.filter(
    (s) => Math.abs(s.closingBalance) > 0.009
  );
  const activeOrNonZero =
    nonZero.length > 0
      ? nonZero
      : stmt.currencySummaries.filter((s) => s.movementsCount > 0);

  if (activeOrNonZero.length === 0) {
    const hasExplicitOpen =
      party.openingBalances && typeof party.openingBalances === 'object';
    const fallbackVal = hasExplicitOpen ? 0 : Number(party.balance) || 0;
    return {
      text: formatMoney(Math.abs(fallbackVal), baseCur),
      direction: fallbackVal < -0.009 ? 'for_you' : 'on_you',
      currencySummaries: stmt.currencySummaries,
    };
  }

  const allNegative =
    nonZero.length > 0 && nonZero.every((s) => s.closingBalance < -0.009);
  const allPositive =
    nonZero.length > 0 && nonZero.every((s) => s.closingBalance > 0.009);
  const direction: 'on_you' | 'for_you' | 'mixed' = allNegative
    ? 'for_you'
    : allPositive || nonZero.length <= 1
    ? 'on_you'
    : 'mixed';

  const parts = activeOrNonZero.map((s) => {
    const val = Math.abs(s.closingBalance);
    if (!allNegative && !allPositive && nonZero.length > 1) {
      const tag =
        s.closingBalance < -0.009
          ? ' (لكم)'
          : s.closingBalance > 0.009
          ? ' (عليكم)'
          : '';
      return `${formatMoney(val, s.currency)}${tag}`;
    }
    return formatMoney(val, s.currency);
  });

  return {
    text: parts.join('  |  '),
    direction,
    currencySummaries: stmt.currencySummaries,
  };
}

function normalizePartyName(s?: string): string {
  return (s || '').trim().toLowerCase();
}

function matchesPartyName(a?: string, b?: string): boolean {
  const na = normalizePartyName(a);
  const nb = normalizePartyName(b);
  if (!na || !nb) return false;
  return na === nb;
}

/**
 * Computes exact isolated balances across ALL 3 currencies (YER / SAR / USD) for any Account / Cashbox.
 * Supports positive and negative opening balances per currency plus cross-currency voucher lines.
 */
export function computeAccountMultiCurrencyBalances(
  account: Account | undefined,
  vouchers: Voucher[],
  invoices: Invoice[],
  settings: WorkspaceSettings,
  accountCodeFallback?: string
): Record<CurrencyCode, CurrencyBalanceSummary> {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const ratesMap = getEffectiveRates(settings);
  const rawCode = account?.code || accountCodeFallback || '';
  const code = rawCode === '1102' ? '1101' : rawCode;
  const forceYerOnly = isMainCashboxCode(code);
  const accCur: CurrencyCode = forceYerOnly ? 'YER' : account?.currency || baseCur;
  const isDebitNormal = !account || account.type === 'asset' || account.type === 'expense';
  const deltaOf = (d: number, c: number) => (isDebitNormal ? d - c : c - d);

  const invoiceByNo = new Map<string, Invoice>();
  for (const inv of invoices) {
    if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true || inv.status === 'cancelled') continue;
    if (inv.invoiceNo) invoiceByNo.set(String(inv.invoiceNo).trim(), inv);
    if (inv.id) invoiceByNo.set(String(inv.id).trim(), inv);
    if (inv.originalNo) invoiceByNo.set(String(inv.originalNo).trim(), inv);
  }

  const debitCentsByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const creditCentsByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const countByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  let totalPostedBaseDeltaCents = 0;

  if (code) {
    for (const v of vouchers) {
      if (!v || (v as { isDeleted?: boolean }).isDeleted === true || v.status === 'reversed') continue;
      const linkedInv =
        v.sourceModule === 'invoice' && v.sourceRef
          ? invoiceByNo.get(String(v.sourceRef).trim())
          : undefined;
      const isNonCashCreditInvVoucher = Boolean(
        linkedInv && (isCreditReturnInvoice(linkedInv) || isPureCreditInvoiceZeroPaid(linkedInv))
      );
      for (const line of v.lines || []) {
        const effectiveLineCode = line.accountCode === '1102' ? '1101' : line.accountCode;
        if (effectiveLineCode !== code) continue;
        // Credit returns and pure credit invoices (paid=0) must NEVER alter cashbox liquidity even if an older voucher was misposted.
        if (isNonCashCreditInvVoucher && isAnyCashboxAccountCode(effectiveLineCode)) continue;
        const dBase = Number(line.debit) || 0;
        const cBase = Number(line.credit) || 0;
        totalPostedBaseDeltaCents += toCentsLocal(deltaOf(dBase, cBase));

        let lineCur: CurrencyCode;
        let dNative = 0;
        let cNative = 0;

        if (forceYerOnly) {
          lineCur = 'YER';
          dNative = toYerAmountFromBase(dBase, baseCur, ratesMap);
          cNative = toYerAmountFromBase(cBase, baseCur, ratesMap);
        } else {
          const rawCur = line.currency || linkedInv?.currency || v.currency || accCur;
          lineCur = SUPPORTED_CURRENCIES.includes(rawCur as CurrencyCode)
            ? (rawCur as CurrencyCode)
            : accCur;
          const vRateAtTime =
            typeof v.exchangeRateAtTime === 'number' && v.exchangeRateAtTime > 0
              ? v.exchangeRateAtTime
              : 0;
          const invRateAtTime =
            typeof linkedInv?.exchangeRateAtTime === 'number' && linkedInv.exchangeRateAtTime > 0
              ? linkedInv.exchangeRateAtTime
              : Number(linkedInv?.exchangeRate) || 0;
          const fx =
            (!line.currency || line.currency === linkedInv?.currency) && invRateAtTime > 0
              ? invRateAtTime
              : (!line.currency || line.currency === v.currency) && vRateAtTime > 0
              ? vRateAtTime
              : lineCur === baseCur
              ? 1
              : Number(ratesMap[lineCur]) || 1;

          if (typeof line.nativeAmount === 'number' && Number.isFinite(line.nativeAmount) && line.nativeAmount > 0) {
            if (dBase > 0 && cBase === 0) dNative = line.nativeAmount;
            else if (cBase > 0 && dBase === 0) cNative = line.nativeAmount;
            else {
              dNative = lineCur === baseCur || fx <= 0 ? dBase : convertBaseToForeign(dBase, fx);
              cNative = lineCur === baseCur || fx <= 0 ? cBase : convertBaseToForeign(cBase, fx);
            }
          } else {
            dNative = lineCur === baseCur || fx <= 0 ? dBase : convertBaseToForeign(dBase, fx);
            cNative = lineCur === baseCur || fx <= 0 ? cBase : convertBaseToForeign(cBase, fx);
          }
        }

        const safeDNative = Number.isFinite(dNative) ? dNative : 0;
        const safeCNative = Number.isFinite(cNative) ? cNative : 0;
        debitCentsByCur[lineCur] += toCentsLocal(safeDNative);
        creditCentsByCur[lineCur] += toCentsLocal(safeCNative);
        countByCur[lineCur] = (countByCur[lineCur] || 0) + 1;
      }
    }
  }

  let openingByCur: Record<CurrencyCode, number>;
  if (account?.openingBalances && typeof account.openingBalances === 'object') {
    if (forceYerOnly) {
      const openYer = Number(account.openingBalances.YER) || 0;
      const openSar = Number(account.openingBalances.SAR) || 0;
      const openUsd = Number(account.openingBalances.USD) || 0;
      const sarInBase = openSar !== 0 ? (baseCur === 'SAR' ? openSar : convertToBase(openSar, Number(ratesMap.SAR) || 1)) : 0;
      const usdInBase = openUsd !== 0 ? (baseCur === 'USD' ? openUsd : convertToBase(openUsd, Number(ratesMap.USD) || 1)) : 0;
      const foldedYer =
        toCentsLocal(openYer) +
        toCentsLocal(toYerAmountFromBase(sarInBase, baseCur, ratesMap)) +
        toCentsLocal(toYerAmountFromBase(usdInBase, baseCur, ratesMap));
      openingByCur = {
        YER: fromCentsLocal(foldedYer),
        SAR: 0,
        USD: 0,
      };
    } else {
      openingByCur = {
        YER: Number(account.openingBalances.YER) || 0,
        SAR: Number(account.openingBalances.SAR) || 0,
        USD: Number(account.openingBalances.USD) || 0,
      };
    }
  } else if (isAnyCashboxAccountCode(code)) {
    // Cashboxes without explicit openingBalances start at 0 rather than disguising balance drift as an opening balance.
    openingByCur = { YER: 0, SAR: 0, USD: 0 };
  } else {
    const legacyBaseOpening =
      fromCentsLocal(toCentsLocal(account?.balance) - totalPostedBaseDeltaCents);
    if (forceYerOnly) {
      openingByCur = {
        YER: toYerAmountFromBase(legacyBaseOpening, baseCur, ratesMap),
        SAR: 0,
        USD: 0,
      };
    } else {
      openingByCur = {
        YER: accCur === 'YER' ? legacyBaseOpening : 0,
        SAR: accCur === 'SAR' ? legacyBaseOpening : 0,
        USD: accCur === 'USD' ? legacyBaseOpening : 0,
      };
    }
  }

  const result = {} as Record<CurrencyCode, CurrencyBalanceSummary>;
  for (const cur of SUPPORTED_CURRENCIES) {
    const openingCents = toCentsLocal(openingByCur[cur]);
    const totalDebitCents = debitCentsByCur[cur] || 0;
    const totalCreditCents = creditCentsByCur[cur] || 0;
    const closingCents = openingCents + (isDebitNormal ? totalDebitCents - totalCreditCents : totalCreditCents - totalDebitCents);
    result[cur] = {
      currency: cur,
      openingBalance: fromCentsLocal(openingCents),
      totalDebit: fromCentsLocal(totalDebitCents),
      totalCredit: fromCentsLocal(totalCreditCents),
      closingBalance: fromCentsLocal(closingCents),
      movementsCount: countByCur[cur] || 0,
    };
  }
  return result;
}

let cachedAllAccountsMapEntry: {
  accounts: Account[];
  vouchers: Voucher[];
  invoices: Invoice[];
  baseCur: CurrencyCode;
  ratesKey: string;
  map: Map<string, Record<CurrencyCode, CurrencyBalanceSummary>>;
} | null = null;

/**
 * Computes and caches exact multi-currency balances (YER / SAR / USD) for ALL accounts
 * and cashboxes in a SINGLE pass over vouchers & invoices (`O(I + V + A)` instead of `O(A * (I + V))`),
 * producing bit-for-bit identical figures to `computeAccountMultiCurrencyBalances`.
 */
export function computeAllAccountsMultiCurrencyMap(
  accounts: Account[],
  vouchers: Voucher[],
  invoices: Invoice[],
  settings: WorkspaceSettings
): Map<string, Record<CurrencyCode, CurrencyBalanceSummary>> {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const ratesMap = getEffectiveRates(settings);
  const ratesKey = `${baseCur}:${ratesMap.YER}:${ratesMap.SAR}:${ratesMap.USD}`;

  if (
    cachedAllAccountsMapEntry &&
    cachedAllAccountsMapEntry.accounts === accounts &&
    cachedAllAccountsMapEntry.vouchers === vouchers &&
    cachedAllAccountsMapEntry.invoices === invoices &&
    cachedAllAccountsMapEntry.baseCur === baseCur &&
    cachedAllAccountsMapEntry.ratesKey === ratesKey
  ) {
    return cachedAllAccountsMapEntry.map;
  }

  const accByCode = new Map<string, Account>();
  for (const acc of accounts) {
    if (acc?.code) {
      accByCode.set(acc.code, acc);
    }
  }

  const invoiceByNo = new Map<string, Invoice>();
  for (const inv of invoices) {
    if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true || inv.status === 'cancelled') continue;
    if (inv.invoiceNo) invoiceByNo.set(String(inv.invoiceNo).trim(), inv);
    if (inv.id) invoiceByNo.set(String(inv.id).trim(), inv);
    if (inv.originalNo) invoiceByNo.set(String(inv.originalNo).trim(), inv);
  }

  interface AccAccum {
    debitCentsByCur: Record<CurrencyCode, number>;
    creditCentsByCur: Record<CurrencyCode, number>;
    countByCur: Record<CurrencyCode, number>;
    totalPostedBaseDeltaCents: number;
  }
  const statsByCode = new Map<string, AccAccum>();
  const getOrInitStats = (code: string): AccAccum => {
    let entry = statsByCode.get(code);
    if (!entry) {
      entry = {
        debitCentsByCur: { YER: 0, SAR: 0, USD: 0 },
        creditCentsByCur: { YER: 0, SAR: 0, USD: 0 },
        countByCur: { YER: 0, SAR: 0, USD: 0 },
        totalPostedBaseDeltaCents: 0,
      };
      statsByCode.set(code, entry);
    }
    return entry;
  };

  for (const v of vouchers) {
    if (!v || (v as { isDeleted?: boolean }).isDeleted === true || v.status === 'reversed') continue;
    const linkedInv =
      v.sourceModule === 'invoice' && v.sourceRef
        ? invoiceByNo.get(String(v.sourceRef).trim())
        : undefined;
    const isNonCashCreditInvVoucher = Boolean(
      linkedInv && (isCreditReturnInvoice(linkedInv) || isPureCreditInvoiceZeroPaid(linkedInv))
    );
    for (const line of v.lines || []) {
      const effectiveLineCode = line.accountCode === '1102' ? '1101' : line.accountCode;
      if (!effectiveLineCode) continue;
      if (isNonCashCreditInvVoucher && isAnyCashboxAccountCode(effectiveLineCode)) continue;

      const acc = accByCode.get(effectiveLineCode);
      const forceYerOnly = isMainCashboxCode(effectiveLineCode);
      const accCur: CurrencyCode = forceYerOnly ? 'YER' : acc?.currency || baseCur;
      const isDebitNormal = !acc || acc.type === 'asset' || acc.type === 'expense';
      const dBase = Number(line.debit) || 0;
      const cBase = Number(line.credit) || 0;

      const stats = getOrInitStats(effectiveLineCode);
      stats.totalPostedBaseDeltaCents += toCentsLocal(isDebitNormal ? dBase - cBase : cBase - dBase);

      let lineCur: CurrencyCode;
      let dNative = 0;
      let cNative = 0;

      if (forceYerOnly) {
        lineCur = 'YER';
        dNative = toYerAmountFromBase(dBase, baseCur, ratesMap);
        cNative = toYerAmountFromBase(cBase, baseCur, ratesMap);
      } else {
        const rawCur = line.currency || linkedInv?.currency || v.currency || accCur;
        lineCur = SUPPORTED_CURRENCIES.includes(rawCur as CurrencyCode)
          ? (rawCur as CurrencyCode)
          : accCur;
        const vRateAtTime =
          typeof v.exchangeRateAtTime === 'number' && v.exchangeRateAtTime > 0
            ? v.exchangeRateAtTime
            : 0;
        const invRateAtTime =
          typeof linkedInv?.exchangeRateAtTime === 'number' && linkedInv.exchangeRateAtTime > 0
            ? linkedInv.exchangeRateAtTime
            : Number(linkedInv?.exchangeRate) || 0;
        const fx =
          (!line.currency || line.currency === linkedInv?.currency) && invRateAtTime > 0
            ? invRateAtTime
            : (!line.currency || line.currency === v.currency) && vRateAtTime > 0
            ? vRateAtTime
            : lineCur === baseCur
            ? 1
            : Number(ratesMap[lineCur]) || 1;

        if (typeof line.nativeAmount === 'number' && Number.isFinite(line.nativeAmount) && line.nativeAmount > 0) {
          if (dBase > 0 && cBase === 0) dNative = line.nativeAmount;
          else if (cBase > 0 && dBase === 0) cNative = line.nativeAmount;
          else {
            dNative = lineCur === baseCur || fx <= 0 ? dBase : convertBaseToForeign(dBase, fx);
            cNative = lineCur === baseCur || fx <= 0 ? cBase : convertBaseToForeign(cBase, fx);
          }
        } else {
          dNative = lineCur === baseCur || fx <= 0 ? dBase : convertBaseToForeign(dBase, fx);
          cNative = lineCur === baseCur || fx <= 0 ? cBase : convertBaseToForeign(cBase, fx);
        }
      }

      const safeDNative = Number.isFinite(dNative) ? dNative : 0;
      const safeCNative = Number.isFinite(cNative) ? cNative : 0;
      stats.debitCentsByCur[lineCur] += toCentsLocal(safeDNative);
      stats.creditCentsByCur[lineCur] += toCentsLocal(safeCNative);
      stats.countByCur[lineCur] = (stats.countByCur[lineCur] || 0) + 1;
    }
  }

  const finalizeCode = (code: string, account: Account | undefined): Record<CurrencyCode, CurrencyBalanceSummary> => {
    const forceYerOnly = isMainCashboxCode(code);
    const accCur: CurrencyCode = forceYerOnly ? 'YER' : account?.currency || baseCur;
    const isDebitNormal = !account || account.type === 'asset' || account.type === 'expense';
    const stats = statsByCode.get(code);
    const totalPostedBaseDeltaCents = stats?.totalPostedBaseDeltaCents || 0;

    let openingByCur: Record<CurrencyCode, number>;
    if (account?.openingBalances && typeof account.openingBalances === 'object') {
      if (forceYerOnly) {
        const openYer = Number(account.openingBalances.YER) || 0;
        const openSar = Number(account.openingBalances.SAR) || 0;
        const openUsd = Number(account.openingBalances.USD) || 0;
        const sarInBase = openSar !== 0 ? (baseCur === 'SAR' ? openSar : convertToBase(openSar, Number(ratesMap.SAR) || 1)) : 0;
        const usdInBase = openUsd !== 0 ? (baseCur === 'USD' ? openUsd : convertToBase(openUsd, Number(ratesMap.USD) || 1)) : 0;
        const foldedYerCents =
          toCentsLocal(openYer) +
          toCentsLocal(toYerAmountFromBase(sarInBase, baseCur, ratesMap)) +
          toCentsLocal(toYerAmountFromBase(usdInBase, baseCur, ratesMap));
        openingByCur = {
          YER: fromCentsLocal(foldedYerCents),
          SAR: 0,
          USD: 0,
        };
      } else {
        openingByCur = {
          YER: Number(account.openingBalances.YER) || 0,
          SAR: Number(account.openingBalances.SAR) || 0,
          USD: Number(account.openingBalances.USD) || 0,
        };
      }
    } else if (isAnyCashboxAccountCode(code)) {
      openingByCur = { YER: 0, SAR: 0, USD: 0 };
    } else {
      const legacyBaseOpening =
        fromCentsLocal(toCentsLocal(account?.balance) - totalPostedBaseDeltaCents);
      if (forceYerOnly) {
        openingByCur = {
          YER: toYerAmountFromBase(legacyBaseOpening, baseCur, ratesMap),
          SAR: 0,
          USD: 0,
        };
      } else {
        openingByCur = {
          YER: accCur === 'YER' ? legacyBaseOpening : 0,
          SAR: accCur === 'SAR' ? legacyBaseOpening : 0,
          USD: accCur === 'USD' ? legacyBaseOpening : 0,
        };
      }
    }

    const result = {} as Record<CurrencyCode, CurrencyBalanceSummary>;
    for (const cur of SUPPORTED_CURRENCIES) {
      const openingCents = toCentsLocal(openingByCur[cur]);
      const totalDebitCents = stats?.debitCentsByCur[cur] || 0;
      const totalCreditCents = stats?.creditCentsByCur[cur] || 0;
      const closingCents = openingCents + (isDebitNormal ? totalDebitCents - totalCreditCents : totalCreditCents - totalDebitCents);
      result[cur] = {
        currency: cur,
        openingBalance: fromCentsLocal(openingCents),
        totalDebit: fromCentsLocal(totalDebitCents),
        totalCredit: fromCentsLocal(totalCreditCents),
        closingBalance: fromCentsLocal(closingCents),
        movementsCount: stats?.countByCur[cur] || 0,
      };
    }
    return result;
  };

  const map = new Map<string, Record<CurrencyCode, CurrencyBalanceSummary>>();
  for (const acc of accounts) {
    if (acc?.code) {
      map.set(acc.code, finalizeCode(acc.code, acc));
    }
  }
  for (const cbCode of Object.values(CASHBOX_ACCOUNT_CODES)) {
    if (!map.has(cbCode)) {
      map.set(cbCode, finalizeCode(cbCode, accByCode.get(cbCode)));
    }
  }
  for (const code of statsByCode.keys()) {
    if (!map.has(code)) {
      map.set(code, finalizeCode(code, accByCode.get(code)));
    }
  }

  cachedAllAccountsMapEntry = {
    accounts,
    vouchers,
    invoices,
    baseCur,
    ratesKey,
    map,
  };
  return map;
}

/**
 * Computes exact historical base-currency net delta and expected base balance for every leaf account
 * directly from non-reversed voucher base debit/credit lines + account.openingBalances, eliminating FX drift.
 */
export function computeAllAccountsBaseBalanceMap(
  accounts: Account[],
  vouchers: Voucher[],
  invoices: Invoice[],
  settings: WorkspaceSettings
): Map<string, { openingBaseTotal: number; postedBaseDelta: number; expectedBaseBalance: number }> {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const ratesMap = getEffectiveRates(settings);

  const accByCode = new Map<string, Account>();
  for (const acc of accounts) {
    if (acc?.code) accByCode.set(acc.code, acc);
  }

  const invoiceByNo = new Map<string, Invoice>();
  for (const inv of invoices) {
    if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true || inv.status === 'cancelled') continue;
    if (inv.invoiceNo) invoiceByNo.set(String(inv.invoiceNo).trim(), inv);
    if (inv.id) invoiceByNo.set(String(inv.id).trim(), inv);
    if (inv.originalNo) invoiceByNo.set(String(inv.originalNo).trim(), inv);
  }

  const postedDeltaCentsByCode = new Map<string, number>();
  for (const v of vouchers) {
    if (!v || (v as { isDeleted?: boolean }).isDeleted === true || v.status === 'reversed') continue;
    const linkedInv =
      v.sourceModule === 'invoice' && v.sourceRef
        ? invoiceByNo.get(String(v.sourceRef).trim())
        : undefined;
    const isNonCashCreditInvVoucher = Boolean(
      linkedInv && (isCreditReturnInvoice(linkedInv) || isPureCreditInvoiceZeroPaid(linkedInv))
    );
    for (const line of v.lines || []) {
      const effectiveLineCode = line.accountCode === '1102' ? '1101' : line.accountCode;
      if (!effectiveLineCode) continue;
      if (isNonCashCreditInvVoucher && isAnyCashboxAccountCode(effectiveLineCode)) continue;
      const acc = accByCode.get(effectiveLineCode);
      const isDebitNormal = !acc || acc.type === 'asset' || acc.type === 'expense';
      const dBase = Number(line.debit) || 0;
      const cBase = Number(line.credit) || 0;
      const deltaCents = toCentsLocal(isDebitNormal ? dBase - cBase : cBase - dBase);
      postedDeltaCentsByCode.set(
        effectiveLineCode,
        (postedDeltaCentsByCode.get(effectiveLineCode) || 0) + deltaCents
      );
    }
  }

  const result = new Map<
    string,
    { openingBaseTotal: number; postedBaseDelta: number; expectedBaseBalance: number }
  >();
  for (const acc of accounts) {
    if (!acc?.code || acc.isGroup) continue;
    const ob = acc.openingBalances;
    const postedBaseDeltaCents = postedDeltaCentsByCode.get(acc.code) || 0;
    let openingBaseTotalCents = 0;
    if (ob && typeof ob === 'object') {
      const openYer = Number(ob.YER) || 0;
      const openSar = Number(ob.SAR) || 0;
      const openUsd = Number(ob.USD) || 0;
      openingBaseTotalCents =
        toCentsLocal(baseCur === 'YER' ? openYer : convertToBase(openYer, Number(ratesMap.YER) || 1)) +
        toCentsLocal(baseCur === 'SAR' ? openSar : convertToBase(openSar, Number(ratesMap.SAR) || 1)) +
        toCentsLocal(baseCur === 'USD' ? openUsd : convertToBase(openUsd, Number(ratesMap.USD) || 1));
    } else if (!isAnyCashboxAccountCode(acc.code)) {
      openingBaseTotalCents = toCentsLocal(acc.balance) - postedBaseDeltaCents;
    }
    const expectedBaseBalanceCents = openingBaseTotalCents + postedBaseDeltaCents;
    result.set(acc.code, {
      openingBaseTotal: fromCentsLocal(openingBaseTotalCents),
      postedBaseDelta: fromCentsLocal(postedBaseDeltaCents),
      expectedBaseBalance: fromCentsLocal(expectedBaseBalanceCents),
    });
  }
  return result;
}

interface PreIndexedPartyDocs {
  invoicesRef: Invoice[];
  vouchersRef: Voucher[];
  partiesRef: Party[];
  invoicesByPartyId: Map<string, Invoice[]>;
  invoicesByPartyName: Map<string, Invoice[]>;
  vouchersByPartyId: Map<string, Voucher[]>;
  vouchersByPartyName: Map<string, Voucher[]>;
  vouchersByAccountCode: Map<string, Voucher[]>;
}

let lastPartyDocsIndex: PreIndexedPartyDocs | null = null;

function pushToMapList<T>(map: Map<string, T[]>, key: string, item: T): void {
  if (!key) return;
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  if (list[list.length - 1] !== item) {
    list.push(item);
  }
}

function getOrBuildPartyDocumentIndex(
  invoices: Invoice[],
  vouchers: Voucher[],
  lookupParties: Party[]
): PreIndexedPartyDocs {
  if (
    lastPartyDocsIndex &&
    lastPartyDocsIndex.invoicesRef === invoices &&
    lastPartyDocsIndex.vouchersRef === vouchers &&
    lastPartyDocsIndex.partiesRef === lookupParties
  ) {
    return lastPartyDocsIndex;
  }

  const invoicesByPartyId = new Map<string, Invoice[]>();
  const invoicesByPartyName = new Map<string, Invoice[]>();
  const vouchersByPartyId = new Map<string, Voucher[]>();
  const vouchersByPartyName = new Map<string, Voucher[]>();
  const vouchersByAccountCode = new Map<string, Voucher[]>();

  for (const inv of invoices) {
    if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true || inv.status === 'cancelled') continue;
    const pid = String(inv.partyId || '').trim();
    if (pid) {
      pushToMapList(invoicesByPartyId, pid, inv);
    } else {
      const pname = normalizePartyName(inv.partyName);
      if (pname) pushToMapList(invoicesByPartyName, pname, inv);
    }
  }

  for (const v of vouchers) {
    if (!v || (v as { isDeleted?: boolean }).isDeleted === true || v.status === 'reversed' || v.sourceModule === 'invoice') continue;
    const vLines = enrichVoucherLinesWithParties(v, lookupParties);
    let hasExplicitLineParty = false;
    for (const l of vLines) {
      const lpid = String(l?.partyId || '').trim();
      const lpname = normalizePartyName(l?.partyName);
      if (lpid || lpname) {
        hasExplicitLineParty = true;
        if (lpid) pushToMapList(vouchersByPartyId, lpid, v);
        if (lpname) pushToMapList(vouchersByPartyName, lpname, v);
      }
    }
    if (!hasExplicitLineParty) {
      const vpid = String(v.partyId || '').trim();
      if (vpid) {
        pushToMapList(vouchersByPartyId, vpid, v);
      } else {
        const vpname = normalizePartyName(v.partyName);
        if (vpname) pushToMapList(vouchersByPartyName, vpname, v);
      }
      for (const l of vLines) {
        const code = String(l?.accountCode || '').trim();
        if (code && code !== '1201' && code !== '2101') {
          pushToMapList(vouchersByAccountCode, code, v);
        }
      }
    }
  }

  lastPartyDocsIndex = {
    invoicesRef: invoices,
    vouchersRef: vouchers,
    partiesRef: lookupParties,
    invoicesByPartyId,
    invoicesByPartyName,
    vouchersByPartyId,
    vouchersByPartyName,
    vouchersByAccountCode,
  };
  return lastPartyDocsIndex;
}

let cachedAllPartiesMapEntry: {
  parties: Party[];
  invoices: Invoice[];
  vouchers: Voucher[];
  baseCur: CurrencyCode;
  ratesKey: string;
  includeDetails: boolean;
  map: Map<string, MultiCurrencyStatementResult>;
} | null = null;

/**
 * Computes and caches the unmixed multi-currency statement map for all parties in a single pass
 * (`O(P + I + V)` instead of `O(P^2 * V)`), sharing the result across Scheduler, Debt Collections,
 * Parties View, Smart Accountant, and Group Bot Intel.
 */
export function computeAllPartiesMultiCurrencyMap(
  parties: Party[],
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings,
  opts?: { includeDetails?: boolean }
): Map<string, MultiCurrencyStatementResult> {
  const includeDetails = Boolean(opts?.includeDetails);
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const effRates = getEffectiveRates(settings);
  const historyDigest = Array.isArray(settings.exchangeRateHistory)
    ? settings.exchangeRateHistory
        .map(
          (h) =>
            `${h?.date || ''}:${h?.baseCurrency || ''}:${h?.rates?.YER ?? ''}:${h?.rates?.SAR ?? ''}:${h?.rates?.USD ?? ''}`
        )
        .join('|')
    : '';
  const ratesKey = `${baseCur}:${effRates.YER}:${effRates.SAR}:${effRates.USD}:${historyDigest}`;

  if (
    cachedAllPartiesMapEntry &&
    cachedAllPartiesMapEntry.parties === parties &&
    cachedAllPartiesMapEntry.invoices === invoices &&
    cachedAllPartiesMapEntry.vouchers === vouchers &&
    cachedAllPartiesMapEntry.baseCur === baseCur &&
    cachedAllPartiesMapEntry.ratesKey === ratesKey &&
    cachedAllPartiesMapEntry.includeDetails === includeDetails
  ) {
    return cachedAllPartiesMapEntry.map;
  }

  // Ensure document index is warm before iterating parties
  getOrBuildPartyDocumentIndex(invoices, vouchers, parties);

  const map = new Map<string, MultiCurrencyStatementResult>();
  for (const p of parties) {
    if (!p || (p as { isDeleted?: boolean }).isDeleted === true) continue;
    map.set(
      p.id,
      computePartyMultiCurrencyStatement(p, invoices, vouchers, settings, {
        includeInvoiceDetails: includeDetails,
        includeVoucherDetails: includeDetails,
        allParties: parties,
      })
    );
  }

  cachedAllPartiesMapEntry = {
    parties,
    invoices,
    vouchers,
    baseCur,
    ratesKey,
    includeDetails,
    map,
  };
  return map;
}

/**
 * Computes an unmixed multi-currency ledger statement for a Party (Customer / Supplier / Both).
 * Every invoice and voucher retains its exact native currency (YER, SAR, USD) without ever mixing
 * different currencies into one running balance!
 */
export function computePartyMultiCurrencyStatement(
  party: Party,
  invoices: Invoice[],
  vouchers: Voucher[],
  settings: WorkspaceSettings,
  opts?: {
    fromDate?: string;
    toDate?: string;
    currencyFilter?: 'ALL' | CurrencyCode;
    includeInvoiceDetails?: boolean;
    includeVoucherDetails?: boolean;
    allParties?: Party[];
  }
): MultiCurrencyStatementResult {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const fromDate = opts?.fromDate || '';
  const toDate = opts?.toDate || '';
  const currencyFilter = opts?.currencyFilter || 'ALL';
  const includeInvoiceDetails = opts?.includeInvoiceDetails ?? true;
  const includeVoucherDetails = opts?.includeVoucherDetails ?? true;
  const lookupParties =
    opts?.allParties && opts.allParties.length > 0 ? opts.allParties : [party];

  const isSupplierOnly = party.partyType === 'supplier';
  const defaultCtrlCode = isSupplierOnly ? '2101' : '1201';
  const partyCode = party.accountCode?.trim() || defaultCtrlCode;

  // Strict party identity check:
  // 1. If partyId is explicitly recorded on the document, match ONLY by partyId (never bleed into another party).
  // 2. If partyId is absent (legacy record), match strictly by exact normalized partyName (never by phone,
  //    because fallback/store/family phone numbers can be shared across different customers).
  const isMatchesParty = (invOrV: {
    partyId?: string;
    partyName?: string;
    partyPhone?: string;
  }) => {
    const docPartyId = String(invOrV.partyId || '').trim();
    if (docPartyId) return docPartyId === party.id;
    return matchesPartyName(invOrV.partyName, party.name);
  };

  type RawMove = {
    id: string;
    date: string;
    sortOrder: number;
    docNo: string;
    docTypeLabel: string;
    description: string;
    debit: number;
    credit: number;
    currency: CurrencyCode;
    sourceModule: string;
    linkedInvoice?: Invoice;
    linkedVoucher?: Voucher;
  };

  const rawMovements: RawMove[] = [];
  let historicalBaseNetEffectCents = 0;

  const docIndex = getOrBuildPartyDocumentIndex(invoices, vouchers, lookupParties);
  const normPartyName = normalizePartyName(party?.name);

  // 1. Collect all non-cancelled invoices for this party in their NATIVE currency
  const candidateInvoices: Invoice[] = [];
  const byIdInvs = party.id ? docIndex.invoicesByPartyId.get(party.id) : undefined;
  const byNameInvs = normPartyName ? docIndex.invoicesByPartyName.get(normPartyName) : undefined;
  if (byIdInvs) candidateInvoices.push(...byIdInvs);
  if (byNameInvs) {
    for (const inv of byNameInvs) {
      if (!byIdInvs || !byIdInvs.includes(inv)) candidateInvoices.push(inv);
    }
  }

  const partyInvoices = candidateInvoices
    .filter((inv) => inv && (inv as { isDeleted?: boolean }).isDeleted !== true && inv.status !== 'cancelled' && isMatchesParty(inv))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  for (const inv of partyInvoices) {
    const cur: CurrencyCode = inv.currency || baseCur;
    const fx =
      Number(inv.exchangeRateAtTime) > 0
        ? Number(inv.exchangeRateAtTime)
        : inv.exchangeRate && inv.exchangeRate > 0
        ? inv.exchangeRate
        : 1;
    const totalNative = Number(inv.total) || 0;
    const paidNative = Number(inv.paidAmount) || 0;
    const totalBase = convertToBase(totalNative, fx);
    const paidBase = convertToBase(paidNative, fx);

    const itemsBrief = (inv.items || []).map((it) => `${it?.name || ''} (${it?.qty || 0})`).join('، ');

    if (inv.invoiceType === 'sale') {
      rawMovements.push({
        id: `${inv.id}_sale`,
        date: inv.date,
        sortOrder: 1,
        docNo: inv.invoiceNo,
        docTypeLabel: `فاتورة مبيعات (${getCurrencyShortSymbol(cur)})`,
        description: `فاتورة مبيعات رقم ${inv.invoiceNo}${itemsBrief ? ` — ${itemsBrief}` : ''}`,
        debit: totalNative,
        credit: 0,
        currency: cur,
        sourceModule: 'invoice',
        linkedInvoice: inv,
      });
      historicalBaseNetEffectCents += toCentsLocal(totalBase);

      if (paidNative > 0) {
        rawMovements.push({
          id: `${inv.id}_sale_paid`,
          date: inv.date,
          sortOrder: 2,
          docNo: `${inv.invoiceNo}-سداد`,
          docTypeLabel: `دفعة فاتورة (${getCurrencyShortSymbol(cur)})`,
          description: `دفعة مسددة على فاتورة مبيعات رقم ${inv.invoiceNo}`,
          debit: 0,
          credit: paidNative,
          currency: cur,
          sourceModule: 'invoice',
          linkedInvoice: inv,
        });
        historicalBaseNetEffectCents -= toCentsLocal(paidBase);
      }
    } else if (inv.invoiceType === 'sale_return') {
      rawMovements.push({
        id: `${inv.id}_sale_ret`,
        date: inv.date,
        sortOrder: 1,
        docNo: inv.invoiceNo,
        docTypeLabel: `مرتجع مبيعات (${getCurrencyShortSymbol(cur)})`,
        description: `مرتجع مبيعات رقم ${inv.invoiceNo}${itemsBrief ? ` — ${itemsBrief}` : ''}`,
        debit: 0,
        credit: totalNative,
        currency: cur,
        sourceModule: 'invoice',
        linkedInvoice: inv,
      });
      historicalBaseNetEffectCents -= toCentsLocal(totalBase);

      if (paidNative > 0 && !isCreditReturnInvoice(inv)) {
        rawMovements.push({
          id: `${inv.id}_sale_ret_paid`,
          date: inv.date,
          sortOrder: 2,
          docNo: `${inv.invoiceNo}-رد`,
          docTypeLabel: `رد نقدي لمرتجع مبيعات (${getCurrencyShortSymbol(cur)})`,
          description: `مبلغ مسترد للعميل عن المرتجع رقم ${inv.invoiceNo}`,
          debit: paidNative,
          credit: 0,
          currency: cur,
          sourceModule: 'invoice',
          linkedInvoice: inv,
        });
        historicalBaseNetEffectCents += toCentsLocal(paidBase);
      }
    } else if (inv.invoiceType === 'purchase') {
      rawMovements.push({
        id: `${inv.id}_pur`,
        date: inv.date,
        sortOrder: 1,
        docNo: inv.invoiceNo,
        docTypeLabel: `فاتورة مشتريات (${getCurrencyShortSymbol(cur)})`,
        description: `فاتورة مشتريات رقم ${inv.invoiceNo}${itemsBrief ? ` — ${itemsBrief}` : ''}`,
        debit: 0,
        credit: totalNative,
        currency: cur,
        sourceModule: 'invoice',
        linkedInvoice: inv,
      });
      historicalBaseNetEffectCents -= toCentsLocal(totalBase);

      if (paidNative > 0) {
        rawMovements.push({
          id: `${inv.id}_pur_paid`,
          date: inv.date,
          sortOrder: 2,
          docNo: `${inv.invoiceNo}-سداد`,
          docTypeLabel: `سداد فاتورة مشتريات (${getCurrencyShortSymbol(cur)})`,
          description: `دفعة مسددة للمورد على فاتورة مشتريات رقم ${inv.invoiceNo}`,
          debit: paidNative,
          credit: 0,
          currency: cur,
          sourceModule: 'invoice',
          linkedInvoice: inv,
        });
        historicalBaseNetEffectCents += toCentsLocal(paidBase);
      }
    } else if (inv.invoiceType === 'purchase_return') {
      rawMovements.push({
        id: `${inv.id}_pur_ret`,
        date: inv.date,
        sortOrder: 1,
        docNo: inv.invoiceNo,
        docTypeLabel: `مرتجع مشتريات (${getCurrencyShortSymbol(cur)})`,
        description: `مرتجع مشتريات للمورد رقم ${inv.invoiceNo}${itemsBrief ? ` — ${itemsBrief}` : ''}`,
        debit: totalNative,
        credit: 0,
        currency: cur,
        sourceModule: 'invoice',
        linkedInvoice: inv,
      });
      historicalBaseNetEffectCents += toCentsLocal(totalBase);

      if (paidNative > 0 && !isCreditReturnInvoice(inv)) {
        rawMovements.push({
          id: `${inv.id}_pur_ret_paid`,
          date: inv.date,
          sortOrder: 2,
          docNo: `${inv.invoiceNo}-استرداد`,
          docTypeLabel: `استرداد مرتجع مشتريات (${getCurrencyShortSymbol(cur)})`,
          description: `استرداد نقدي من المورد عن المرتجع رقم ${inv.invoiceNo}`,
          debit: 0,
          credit: paidNative,
          currency: cur,
          sourceModule: 'invoice',
          linkedInvoice: inv,
        });
        historicalBaseNetEffectCents -= toCentsLocal(paidBase);
      }
    }
  }

  // 2. Collect all non-reversed standalone vouchers for this party in their NATIVE currency
  //    (always skip sourceModule === 'invoice' because all posted invoices are already accounted for in step 1)
  const matchesLineParty = (l: Voucher['lines'][number]): boolean => {
    const linePartyId = String(l?.partyId || '').trim();
    if (linePartyId) return linePartyId === party.id;
    if (normPartyName && l?.partyName && normalizePartyName(l.partyName) === normPartyName) {
      return true;
    }
    return false;
  };

  const candidateVoucherSet = new Set<Voucher>();
  const byIdVouchers = party.id ? docIndex.vouchersByPartyId.get(party.id) : undefined;
  if (byIdVouchers) {
    for (const v of byIdVouchers) candidateVoucherSet.add(v);
  }
  const byNameVouchers = normPartyName ? docIndex.vouchersByPartyName.get(normPartyName) : undefined;
  if (byNameVouchers) {
    for (const v of byNameVouchers) candidateVoucherSet.add(v);
  }
  if (partyCode !== '1201' && partyCode !== '2101') {
    const byCodeVouchers = docIndex.vouchersByAccountCode.get(partyCode);
    if (byCodeVouchers) {
      for (const v of byCodeVouchers) candidateVoucherSet.add(v);
    }
  }

  const partyVouchers = Array.from(candidateVoucherSet)
    .filter((v) => {
      if (!v || (v as { isDeleted?: boolean }).isDeleted === true || v.status === 'reversed') {
        return false;
      }
      if (v.sourceModule === 'invoice') return false;
      const vLines = enrichVoucherLinesWithParties(v, lookupParties);
      if (vLines.some(matchesLineParty)) return true;
      if (vLines.some((l) => Boolean(l.partyId || l.partyName))) {
        // Multi-party or attributed voucher whose lines belong exclusively to OTHER parties
        return false;
      }
      if (isMatchesParty(v)) return true;
      if (
        partyCode !== '1201' &&
        partyCode !== '2101' &&
        vLines.some((l) => l.accountCode === partyCode)
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const ratesMap = getEffectiveRates(settings);

  for (const v of partyVouchers) {
    const enrichedLines = enrichVoucherLinesWithParties(v, lookupParties);
    const explicitPartyLines = enrichedLines.filter(matchesLineParty);
    const voucherRates = getEffectiveRatesForDate(settings, v.date).rates;
    if (explicitPartyLines.length > 0) {
      const enrichedVoucher: Voucher = { ...v, lines: enrichedLines };
      explicitPartyLines.forEach((line, idx) => {
        const hasLineCurrency = Boolean(
          line.currency && typeof line.nativeAmount === 'number' && line.nativeAmount > 0
        );
        const cur: CurrencyCode = (hasLineCurrency ? line.currency : v.currency) || baseCur;
        const vRateAtTime =
          typeof v.exchangeRateAtTime === 'number' && v.exchangeRateAtTime > 0
            ? v.exchangeRateAtTime
            : 0;
        const fx =
          cur === baseCur
            ? 1
            : !hasLineCurrency && vRateAtTime > 0
            ? vRateAtTime
            : Number(voucherRates[cur] || ratesMap[cur]) || 1;
        const debitBase = Number(line.debit) || 0;
        const creditBase = Number(line.credit) || 0;
        let debitNative = 0;
        let creditNative = 0;
        if (hasLineCurrency && typeof line.nativeAmount === 'number') {
          if (debitBase > 0 && creditBase === 0) {
            debitNative = Number(line.nativeAmount);
          } else if (creditBase > 0 && debitBase === 0) {
            creditNative = Number(line.nativeAmount);
          } else if (v.voucherType === 'receipt') {
            creditNative = Number(line.nativeAmount);
          } else if (v.voucherType === 'payment') {
            debitNative = Number(line.nativeAmount);
          }
        } else if (
          explicitPartyLines.length === 1 &&
          v.currency === cur &&
          typeof v.nativeAmount === 'number' &&
          v.nativeAmount > 0
        ) {
          if (debitBase > 0 && creditBase === 0) {
            debitNative = Number(v.nativeAmount);
          } else if (creditBase > 0 && debitBase === 0) {
            creditNative = Number(v.nativeAmount);
          } else if (v.voucherType === 'receipt') {
            creditNative = Number(v.nativeAmount);
          } else if (v.voucherType === 'payment') {
            debitNative = Number(v.nativeAmount);
          }
        } else if (cur === baseCur || fx <= 0) {
          debitNative = debitBase;
          creditNative = creditBase;
        } else {
          debitNative = convertBaseToForeign(debitBase, fx);
          creditNative = convertBaseToForeign(creditBase, fx);
        }

        const cleanLineMemo =
          line.memo && !line.memo.includes('متعدد (') && !line.memo.includes('،')
            ? line.memo
            : `${VOUCHER_TYPE_LABELS[v.voucherType] || 'سند'} — ${party.name}`;

        if (debitNative > 0 || creditNative > 0) {
          const safeDebit = Number.isFinite(Number(debitNative)) ? Number(debitNative) : 0;
          const safeCredit = Number.isFinite(Number(creditNative)) ? Number(creditNative) : 0;
          rawMovements.push({
            id: `${v.id}_pl_${idx}`,
            date: v.date,
            sortOrder: 3,
            docNo: v.voucherNo,
            docTypeLabel: `${VOUCHER_TYPE_LABELS[v.voucherType] || 'سند'} (${getCurrencyShortSymbol(cur)})`,
            description: cleanLineMemo,
            debit: Number(safeDebit.toFixed(2)),
            credit: Number(safeCredit.toFixed(2)),
            currency: cur,
            sourceModule: v.sourceModule,
            linkedVoucher: enrichedVoucher,
          });
          historicalBaseNetEffectCents += toCentsLocal(debitBase) - toCentsLocal(creditBase);
        }
      });
      continue;
    }

    // If the voucher has lines attributed to OTHER parties, never attribute the voucher to this party
    if (enrichedLines.some((l) => Boolean(l.partyId || l.partyName))) {
      continue;
    }

    const matchingLines = enrichedLines.filter(
      (l) =>
        l.accountCode === partyCode ||
        l.accountCode === '1201' ||
        l.accountCode === '2101' ||
        l.accountCode.startsWith('1201') ||
        l.accountCode.startsWith('2101')
    );

    const linesWithNative = matchingLines.filter(
      (l) => l.currency && typeof l.nativeAmount === 'number' && l.nativeAmount > 0
    );

    if (linesWithNative.length > 0) {
      linesWithNative.forEach((line, idx) => {
        const cur: CurrencyCode = line.currency || v.currency || baseCur;
        const debitBase = Number(line.debit) || 0;
        const creditBase = Number(line.credit) || 0;
        const nativeAmt = Number(line.nativeAmount) || 0;
        let debitNative = 0;
        let creditNative = 0;
        if (debitBase > 0 && creditBase === 0) {
          debitNative = nativeAmt;
        } else if (creditBase > 0 && debitBase === 0) {
          creditNative = nativeAmt;
        } else if (v.voucherType === 'receipt') {
          creditNative = nativeAmt;
        } else if (v.voucherType === 'payment') {
          debitNative = nativeAmt;
        }
        if (debitNative > 0 || creditNative > 0) {
          const safeDebit = Number.isFinite(Number(debitNative)) ? Number(debitNative) : 0;
          const safeCredit = Number.isFinite(Number(creditNative)) ? Number(creditNative) : 0;
          rawMovements.push({
            id: `${v.id}_ml_${idx}`,
            date: v.date,
            sortOrder: 3,
            docNo: v.voucherNo,
            docTypeLabel: `${VOUCHER_TYPE_LABELS[v.voucherType] || 'سند'} (${getCurrencyShortSymbol(cur)})`,
            description: line.memo || v.description || `سند رقم ${v.voucherNo}`,
            debit: Number(safeDebit.toFixed(2)),
            credit: Number(safeCredit.toFixed(2)),
            currency: cur,
            sourceModule: v.sourceModule,
            linkedVoucher: v,
          });
          historicalBaseNetEffectCents += toCentsLocal(debitBase) - toCentsLocal(creditBase);
        }
      });
      continue;
    }

    // Cash/revenue-only repair or installment vouchers without any 1201/2101 or party line do NOT affect customer/supplier debt balance
    if (
      matchingLines.length === 0 &&
      (v.sourceModule === 'repair' || v.sourceModule === 'installment')
    ) {
      continue;
    }

    const cur: CurrencyCode = v.currency || baseCur;
    const vRateAtTime =
      typeof v.exchangeRateAtTime === 'number' && v.exchangeRateAtTime > 0
        ? v.exchangeRateAtTime
        : 0;
    const fx =
      cur === baseCur
        ? 1
        : vRateAtTime > 0
        ? vRateAtTime
        : Number(voucherRates[cur] || ratesMap[cur]) || 1;
    let debitNative = 0;
    let creditNative = 0;
    let debitBase = 0;
    let creditBase = 0;
    const fallbackNative =
      typeof v.nativeAmount === 'number' && v.nativeAmount > 0
        ? v.nativeAmount
        : Number(v.totalAmount) || 0;

    if (v.voucherType === 'receipt') {
      creditNative = fallbackNative;
      const lineCreditCents =
        matchingLines.length > 0
          ? matchingLines.reduce((s, l) => s + toCentsLocal(l.credit), 0)
          : 0;
      creditBase =
        lineCreditCents > 0
          ? fromCentsLocal(lineCreditCents)
          : convertToBase(creditNative, fx);
    } else if (v.voucherType === 'payment') {
      debitNative = fallbackNative;
      const lineDebitCents =
        matchingLines.length > 0
          ? matchingLines.reduce((s, l) => s + toCentsLocal(l.debit), 0)
          : 0;
      debitBase =
        lineDebitCents > 0
          ? fromCentsLocal(lineDebitCents)
          : convertToBase(debitNative, fx);
    } else if (matchingLines.length > 0) {
      debitBase = fromCentsLocal(matchingLines.reduce((s, l) => s + toCentsLocal(l.debit), 0));
      creditBase = fromCentsLocal(matchingLines.reduce((s, l) => s + toCentsLocal(l.credit), 0));
      if (cur === baseCur || fx <= 0) {
        debitNative = debitBase;
        creditNative = creditBase;
      } else {
        debitNative = convertBaseToForeign(debitBase, fx);
        creditNative = convertBaseToForeign(creditBase, fx);
      }
    }

    if (debitNative > 0 || creditNative > 0) {
      const safeDebit = Number.isFinite(Number(debitNative)) ? Number(debitNative) : 0;
      const safeCredit = Number.isFinite(Number(creditNative)) ? Number(creditNative) : 0;
      rawMovements.push({
        id: v.id,
        date: v.date,
        sortOrder: 3,
        docNo: v.voucherNo,
        docTypeLabel: `${VOUCHER_TYPE_LABELS[v.voucherType] || 'سند'} (${getCurrencyShortSymbol(cur)})`,
        description: v.description || `سند رقم ${v.voucherNo}`,
        debit: Number(safeDebit.toFixed(2)),
        credit: Number(safeCredit.toFixed(2)),
        currency: cur,
        sourceModule: v.sourceModule,
        linkedVoucher: v,
      });
      historicalBaseNetEffectCents += toCentsLocal(debitBase) - toCentsLocal(creditBase);
    }
  }

  rawMovements.sort(
    (a, b) =>
      String(a.date || '').localeCompare(String(b.date || '')) ||
      a.sortOrder - b.sortOrder ||
      String(a.docNo || '').localeCompare(String(b.docNo || ''))
  );

  // Opening balances per currency:
  // If explicit isolated `party.openingBalances` is stored, use it strictly per currency (zero cross-currency leakage).
  // For legacy parties without `openingBalances`, derive only the base-currency opening balance cleanly,
  // while ensuring FX fluctuations on foreign-currency settlements never fabricate phantom base-currency openings.
  let openMap: Record<CurrencyCode, number>;
  if (party.openingBalances && typeof party.openingBalances === 'object') {
    openMap = {
      YER: Number(party.openingBalances.YER) || 0,
      SAR: Number(party.openingBalances.SAR) || 0,
      USD: Number(party.openingBalances.USD) || 0,
    };
  } else {
    const currentSignedPartyBalance = Number(party.balance) || 0;
    const currentSignedBalanceCents = toCentsLocal(currentSignedPartyBalance);
    const rawNetCentsByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    let hasForeignMovements = false;
    for (const m of rawMovements) {
      rawNetCentsByCur[m.currency] += toCentsLocal(m.debit) - toCentsLocal(m.credit);
      if (m.currency !== baseCur) {
        hasForeignMovements = true;
      }
    }
    const currentRateEquivalentCents =
      toCentsLocal(
        baseCur === 'YER'
          ? fromCentsLocal(rawNetCentsByCur.YER)
          : convertToBase(fromCentsLocal(rawNetCentsByCur.YER), Number(ratesMap.YER) || 1)
      ) +
      toCentsLocal(
        baseCur === 'SAR'
          ? fromCentsLocal(rawNetCentsByCur.SAR)
          : convertToBase(fromCentsLocal(rawNetCentsByCur.SAR), Number(ratesMap.SAR) || 1)
      ) +
      toCentsLocal(
        baseCur === 'USD'
          ? fromCentsLocal(rawNetCentsByCur.USD)
          : convertToBase(fromCentsLocal(rawNetCentsByCur.USD), Number(ratesMap.USD) || 1)
      );
    const zeroWithSettledForeign =
      hasForeignMovements &&
      currentSignedBalanceCents === 0 &&
      rawNetCentsByCur.YER === 0 &&
      rawNetCentsByCur.SAR === 0 &&
      rawNetCentsByCur.USD === 0;
    const explainedByCurrentRates =
      hasForeignMovements &&
      Math.abs(currentSignedBalanceCents - currentRateEquivalentCents) <= 50;

    const unexplainedBaseOpening =
      zeroWithSettledForeign || explainedByCurrentRates
        ? 0
        : fromCentsLocal(currentSignedBalanceCents - historicalBaseNetEffectCents);

    openMap = {
      YER:
        baseCur === 'YER' && Math.abs(unexplainedBaseOpening) > 0.01
          ? unexplainedBaseOpening
          : 0,
      SAR:
        baseCur === 'SAR' && Math.abs(unexplainedBaseOpening) > 0.01
          ? unexplainedBaseOpening
          : 0,
      USD:
        baseCur === 'USD' && Math.abs(unexplainedBaseOpening) > 0.01
          ? unexplainedBaseOpening
          : 0,
    };
  }

  const openCentsMap: Record<CurrencyCode, number> = {
    YER: toCentsLocal(openMap.YER),
    SAR: toCentsLocal(openMap.SAR),
    USD: toCentsLocal(openMap.USD),
  };

  const inRangeMovements: RawMove[] = [];
  for (const m of rawMovements) {
    const mDate = String(m.date || '').slice(0, 10);
    if (fromDate && mDate < fromDate) {
      openCentsMap[m.currency] += toCentsLocal(m.debit) - toCentsLocal(m.credit);
    } else if (!toDate || mDate <= toDate) {
      inRangeMovements.push(m);
    }
  }

  const runningCentsMap: Record<CurrencyCode, number> = {
    YER: openCentsMap.YER,
    SAR: openCentsMap.SAR,
    USD: openCentsMap.USD,
  };
  const debitCentsMap: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const creditCentsMap: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const countMap: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

  const allBuiltRows: MultiCurrencyStatementRow[] = [];

  for (const m of inRangeMovements) {
    const cur = m.currency;
    const debitCents = toCentsLocal(m.debit);
    const creditCents = toCentsLocal(m.credit);
    debitCentsMap[cur] += debitCents;
    creditCentsMap[cur] += creditCents;
    countMap[cur] += 1;
    runningCentsMap[cur] += debitCents - creditCents;

    allBuiltRows.push({
      id: m.id,
      date: m.date,
      docNo: m.docNo,
      docTypeLabel: m.docTypeLabel,
      description: m.description,
      debit: debitCents / 100,
      credit: creditCents / 100,
      runningBalance: runningCentsMap[cur] / 100,
      currency: cur,
      sourceModule: m.sourceModule,
      linkedInvoice: m.linkedInvoice,
      linkedVoucher: m.linkedVoucher,
      subItems: buildSubItemsForMovement(
        m.linkedInvoice,
        m.linkedVoucher,
        includeInvoiceDetails,
        includeVoucherDetails,
        cur,
        { partyId: party.id, partyName: party.name }
      ),
    });
  }

  const currencySummaries: CurrencyBalanceSummary[] = SUPPORTED_CURRENCIES.map(
    (cur) => ({
      currency: cur,
      openingBalance: openCentsMap[cur] / 100,
      totalDebit: debitCentsMap[cur] / 100,
      totalCredit: creditCentsMap[cur] / 100,
      closingBalance: runningCentsMap[cur] / 100,
      movementsCount: countMap[cur] || 0,
    })
  );

  const activeCurrencies = currencySummaries
    .filter(
      (s) =>
        Math.abs(s.openingBalance) > 0.009 ||
        Math.abs(s.totalDebit) > 0.009 ||
        Math.abs(s.totalCredit) > 0.009 ||
        Math.abs(s.closingBalance) > 0.009 ||
        s.movementsCount > 0
    )
    .map((s) => s.currency);

  if (activeCurrencies.length === 0) {
    activeCurrencies.push(baseCur);
  }

  const filteredRows =
    currencyFilter === 'ALL'
      ? allBuiltRows
      : allBuiltRows.filter((r) => r.currency === currencyFilter);

  const primarySummary =
    currencyFilter !== 'ALL'
      ? currencySummaries.find((s) => s.currency === currencyFilter) ||
        currencySummaries[0]
      : currencySummaries.find((s) => activeCurrencies.includes(s.currency)) ||
        currencySummaries.find((s) => s.currency === baseCur) ||
        currencySummaries[0];

  return {
    rows: filteredRows,
    currencySummaries,
    activeCurrencies,
    primarySummary,
    historicalBaseNetEffect: fromCentsLocal(historicalBaseNetEffectCents),
  };
}

/**
 * Computes an unmixed multi-currency ledger statement for a General Ledger Account.
 */
export function computeAccountMultiCurrencyStatement(
  account: Account,
  vouchers: Voucher[],
  invoices: Invoice[],
  settings: WorkspaceSettings,
  opts?: {
    fromDate?: string;
    toDate?: string;
    currencyFilter?: 'ALL' | CurrencyCode;
    includeInvoiceDetails?: boolean;
    includeVoucherDetails?: boolean;
  }
): MultiCurrencyStatementResult {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const forceYerOnly = !account.isGroup && isMainCashboxCode(account.code);
  const accCur: CurrencyCode = forceYerOnly ? 'YER' : account.currency || baseCur;
  const fromDate = opts?.fromDate || '';
  const toDate = opts?.toDate || '';
  const currencyFilter = opts?.currencyFilter || 'ALL';
  const includeInvoiceDetails = opts?.includeInvoiceDetails ?? true;
  const includeVoucherDetails = opts?.includeVoucherDetails ?? true;

  const isDebitNormal =
    account.type === 'asset' || account.type === 'expense';
  const invoiceByNo = new Map<string, Invoice>();
  invoices.forEach((inv) => {
    if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true || inv.status === 'cancelled') return;
    if (inv.invoiceNo) invoiceByNo.set(String(inv.invoiceNo).trim(), inv);
    if (inv.id) invoiceByNo.set(String(inv.id).trim(), inv);
    if (inv.originalNo) invoiceByNo.set(String(inv.originalNo).trim(), inv);
  });

  const ratesMap = getEffectiveRates(settings);

  type RawMove = {
    id: string;
    date: string;
    docNo: string;
    docTypeLabel: string;
    description: string;
    debit: number;
    credit: number;
    currency: CurrencyCode;
    sourceModule: string;
    linkedInvoice?: Invoice;
    linkedVoucher?: Voucher;
  };

  const rawMovements: RawMove[] = [];
  let historicalBaseNetEffectCents = 0;

  const postedVouchers = vouchers
    .filter((v) => v && (v as { isDeleted?: boolean }).isDeleted !== true && v.status !== 'reversed')
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const v of postedVouchers) {
    const linkedInv =
      v.sourceModule === 'invoice' && v.sourceRef
        ? invoiceByNo.get(String(v.sourceRef).trim())
        : undefined;
    const defaultCur: CurrencyCode =
      linkedInv?.currency || v.currency || accCur;

    const isNonCashCreditInvVoucher = Boolean(
      linkedInv && (isCreditReturnInvoice(linkedInv) || isPureCreditInvoiceZeroPaid(linkedInv))
    );
    for (let idx = 0; idx < v.lines.length; idx++) {
      const line = v.lines[idx];
      const effectiveLineCode = line.accountCode === '1102' ? '1101' : line.accountCode;
      const matchesCode = account.isGroup
        ? effectiveLineCode === account.code ||
          effectiveLineCode.startsWith(account.code)
        : effectiveLineCode === account.code;

      if (!matchesCode) continue;
      // Exclude any historical misposted cashbox line on a credit return or pure credit invoice.
      if (isNonCashCreditInvVoucher && isAnyCashboxAccountCode(effectiveLineCode)) continue;

      const debitBase = Number(line.debit) || 0;
      const creditBase = Number(line.credit) || 0;
      const lineIsMainCash = isMainCashboxCode(effectiveLineCode);

      let cur: CurrencyCode;
      let debitNative = 0;
      let creditNative = 0;

      if (forceYerOnly || lineIsMainCash) {
        cur = 'YER';
        debitNative = toYerAmountFromBase(debitBase, baseCur, ratesMap);
        creditNative = toYerAmountFromBase(creditBase, baseCur, ratesMap);
      } else {
        cur = line.currency || defaultCur;
        const vRateAtTime =
          typeof v.exchangeRateAtTime === 'number' && v.exchangeRateAtTime > 0
            ? v.exchangeRateAtTime
            : 0;
        const fx =
          (line.currency
            ? 0
            : Number(linkedInv?.exchangeRateAtTime) > 0
            ? Number(linkedInv?.exchangeRateAtTime)
            : Number(linkedInv?.exchangeRate) > 0
            ? Number(linkedInv?.exchangeRate)
            : vRateAtTime) ||
          (cur === baseCur ? 1 : Number(ratesMap[cur]) || 1);
        const hasNative =
          typeof line.nativeAmount === 'number' && line.nativeAmount > 0;
        debitNative =
          debitBase > 0
            ? hasNative
              ? Number(line.nativeAmount)
              : cur === baseCur || fx <= 0
              ? debitBase
              : convertBaseToForeign(debitBase, fx)
            : 0;
        creditNative =
          creditBase > 0
            ? hasNative
              ? Number(line.nativeAmount)
              : cur === baseCur || fx <= 0
              ? creditBase
              : convertBaseToForeign(creditBase, fx)
            : 0;
      }

      const deltaBase = isDebitNormal
        ? debitBase - creditBase
        : creditBase - debitBase;
      historicalBaseNetEffectCents += toCentsLocal(deltaBase);

      const partyTag = line.partyName || v.partyName;
      rawMovements.push({
        id: `${v.id}_${idx}`,
        date: v.date,
        docNo: v.sourceRef ? `${v.voucherNo} / ${v.sourceRef}` : v.voucherNo,
        docTypeLabel: `${VOUCHER_TYPE_LABELS[v.voucherType] || 'سند'} (${getCurrencyShortSymbol(cur)})`,
        description: `${v.description}${line.memo && line.memo !== v.description ? ` — ${line.memo}` : ''}${partyTag ? ` (${partyTag})` : ''}`,
        debit: debitNative,
        credit: creditNative,
        currency: cur,
        sourceModule: v.sourceModule,
        linkedInvoice: linkedInv,
        linkedVoucher: v,
      });
    }
  }

  let openMap: Record<CurrencyCode, number>;
  if (account.openingBalances && typeof account.openingBalances === 'object') {
    if (forceYerOnly) {
      const openYer = Number(account.openingBalances.YER) || 0;
      const openSar = Number(account.openingBalances.SAR) || 0;
      const openUsd = Number(account.openingBalances.USD) || 0;
      const sarInBase = openSar !== 0 ? (baseCur === 'SAR' ? openSar : convertToBase(openSar, Number(ratesMap.SAR) || 1)) : 0;
      const usdInBase = openUsd !== 0 ? (baseCur === 'USD' ? openUsd : convertToBase(openUsd, Number(ratesMap.USD) || 1)) : 0;
      openMap = {
        YER: fromCentsLocal(
          toCentsLocal(openYer) +
            toCentsLocal(toYerAmountFromBase(sarInBase, baseCur, ratesMap)) +
            toCentsLocal(toYerAmountFromBase(usdInBase, baseCur, ratesMap))
        ),
        SAR: 0,
        USD: 0,
      };
    } else {
      openMap = {
        YER: Number(account.openingBalances.YER) || 0,
        SAR: Number(account.openingBalances.SAR) || 0,
        USD: Number(account.openingBalances.USD) || 0,
      };
    }
  } else if (!account.isGroup && isAnyCashboxAccountCode(account.code)) {
    openMap = { YER: 0, SAR: 0, USD: 0 };
  } else {
    const unexplainedBaseOpening =
      fromCentsLocal(toCentsLocal(account.balance) - historicalBaseNetEffectCents);
    if (forceYerOnly) {
      openMap = {
        YER:
          Math.abs(unexplainedBaseOpening) > 0.01
            ? toYerAmountFromBase(unexplainedBaseOpening, baseCur, ratesMap)
            : 0,
        SAR: 0,
        USD: 0,
      };
    } else {
      openMap = {
        YER:
          accCur === 'YER' && Math.abs(unexplainedBaseOpening) > 0.01
            ? unexplainedBaseOpening
            : 0,
        SAR:
          accCur === 'SAR' && Math.abs(unexplainedBaseOpening) > 0.01
            ? unexplainedBaseOpening
            : 0,
        USD:
          accCur === 'USD' && Math.abs(unexplainedBaseOpening) > 0.01
            ? unexplainedBaseOpening
            : 0,
      };
    }
  }

  const openCentsMap: Record<CurrencyCode, number> = {
    YER: toCentsLocal(openMap.YER),
    SAR: toCentsLocal(openMap.SAR),
    USD: toCentsLocal(openMap.USD),
  };

  const inRangeMovements: RawMove[] = [];
  for (const m of rawMovements) {
    const mDate = String(m.date || '').slice(0, 10);
    const dCents = toCentsLocal(m.debit);
    const cCents = toCentsLocal(m.credit);
    const deltaCents = isDebitNormal ? dCents - cCents : cCents - dCents;
    if (fromDate && mDate < fromDate) {
      openCentsMap[m.currency] += deltaCents;
    } else if (!toDate || mDate <= toDate) {
      inRangeMovements.push(m);
    }
  }

  const runningCentsMap: Record<CurrencyCode, number> = {
    YER: openCentsMap.YER,
    SAR: openCentsMap.SAR,
    USD: openCentsMap.USD,
  };
  const debitCentsMap: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const creditCentsMap: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const countMap: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

  const allBuiltRows: MultiCurrencyStatementRow[] = [];

  for (const m of inRangeMovements) {
    const cur = m.currency;
    const dCents = toCentsLocal(m.debit);
    const cCents = toCentsLocal(m.credit);
    const deltaCents = isDebitNormal ? dCents - cCents : cCents - dCents;
    debitCentsMap[cur] += dCents;
    creditCentsMap[cur] += cCents;
    countMap[cur] += 1;
    runningCentsMap[cur] += deltaCents;

    allBuiltRows.push({
      id: m.id,
      date: m.date,
      docNo: m.docNo,
      docTypeLabel: m.docTypeLabel,
      description: m.description,
      debit: dCents / 100,
      credit: cCents / 100,
      runningBalance: runningCentsMap[cur] / 100,
      currency: cur,
      sourceModule: m.sourceModule,
      linkedInvoice: m.linkedInvoice,
      linkedVoucher: m.linkedVoucher,
      subItems: buildSubItemsForMovement(
        m.linkedInvoice,
        m.linkedVoucher,
        includeInvoiceDetails,
        includeVoucherDetails,
        cur
      ),
    });
  }

  const currencySummaries: CurrencyBalanceSummary[] = SUPPORTED_CURRENCIES.map(
    (cur) => ({
      currency: cur,
      openingBalance: openCentsMap[cur] / 100,
      totalDebit: debitCentsMap[cur] / 100,
      totalCredit: creditCentsMap[cur] / 100,
      closingBalance: runningCentsMap[cur] / 100,
      movementsCount: countMap[cur] || 0,
    })
  );

  const activeCurrencies = currencySummaries
    .filter(
      (s) =>
        Math.abs(s.openingBalance) > 0.009 ||
        Math.abs(s.totalDebit) > 0.009 ||
        Math.abs(s.totalCredit) > 0.009 ||
        Math.abs(s.closingBalance) > 0.009 ||
        s.movementsCount > 0
    )
    .map((s) => s.currency);

  if (activeCurrencies.length === 0) {
    activeCurrencies.push(baseCur);
  }

  const filteredRows =
    currencyFilter === 'ALL'
      ? allBuiltRows
      : allBuiltRows.filter((r) => r.currency === currencyFilter);

  const primarySummary =
    currencyFilter !== 'ALL'
      ? currencySummaries.find((s) => s.currency === currencyFilter) ||
        currencySummaries[0]
      : currencySummaries.find((s) => activeCurrencies.includes(s.currency)) ||
        currencySummaries.find((s) => s.currency === baseCur) ||
        currencySummaries[0];

  return {
    rows: filteredRows,
    currencySummaries,
    activeCurrencies,
    primarySummary,
    historicalBaseNetEffect: fromCentsLocal(historicalBaseNetEffectCents),
  };
}

export interface PartySortMetrics {
  absBalanceScore: number;
  signedBalanceScore: number;
  oldestDate: string;
  lastPaymentDate: string;
}

/**
 * Computes consistent multi-currency sorting metrics for a Party across:
 * - Largest balance (exact currency when filtered, or base-converted equivalent across YER/SAR/USD)
 * - Oldest movement/account date
 * - Latest payment date (credit receipt for customers, debit payment for suppliers)
 */
export function computePartySortMetrics(
  party: Party,
  statement: MultiCurrencyStatementResult | undefined,
  currencyFilter: 'ALL' | CurrencyCode,
  settings: WorkspaceSettings
): PartySortMetrics {
  const summaries = statement?.currencySummaries || [];
  const rows = statement?.rows || [];
  const isSupplier = party.partyType === 'supplier';
  const rates = getEffectiveRates(settings);

  let absBalanceScore = 0;
  let signedBalanceScore = 0;

  if (currencyFilter !== 'ALL') {
    const match = summaries.find((s) => s.currency === currencyFilter);
    const val = match?.closingBalance || 0;
    absBalanceScore = Math.abs(val);
    signedBalanceScore = isSupplier ? -val : val;
  } else if (summaries.length > 0) {
    let absScoreCents = 0;
    let signedScoreCents = 0;
    for (const s of summaries) {
      const rate = Number(rates[s.currency]) || 1;
      const baseAbs = convertToBase(Math.abs(s.closingBalance), rate);
      const net = isSupplier ? -s.closingBalance : s.closingBalance;
      const baseSigned = convertToBase(net, rate);
      absScoreCents += toCentsLocal(baseAbs);
      signedScoreCents += toCentsLocal(baseSigned);
    }
    absBalanceScore = fromCentsLocal(absScoreCents);
    signedBalanceScore = fromCentsLocal(signedScoreCents);
  } else {
    absBalanceScore = fromCentsLocal(toCentsLocal(Math.abs(party.balance || 0)));
    signedBalanceScore = fromCentsLocal(toCentsLocal(party.balance || 0));
  }

  let oldestDate = '';
  let lastPaymentDate = '';
  let fallbackOpeningDate = '';

  for (const r of rows) {
    if (currencyFilter !== 'ALL' && r.currency !== currencyFilter) continue;
    const d = String(r.date || '').slice(0, 10);
    if (!d) continue;

    if (r.id.startsWith('opening')) {
      if (!fallbackOpeningDate || d < fallbackOpeningDate) {
        fallbackOpeningDate = d;
      }
      continue;
    }

    if (!oldestDate || d < oldestDate) {
      oldestDate = d;
    }

    const isPaymentRow = isSupplier ? r.debit > 0.009 : r.credit > 0.009;
    if (isPaymentRow && (!lastPaymentDate || d > lastPaymentDate)) {
      lastPaymentDate = d;
    }
  }

  if (!oldestDate) {
    oldestDate = fallbackOpeningDate || String(party.createdAt || '').slice(0, 10) || '9999-12-31';
  }

  return {
    absBalanceScore,
    signedBalanceScore,
    oldestDate,
    lastPaymentDate,
  };
}

