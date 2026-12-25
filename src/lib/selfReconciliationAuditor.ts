import {
  Account,
  ALL_CURRENCIES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  convertToBase,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  Invoice,
  Party,
  Product,
  RepairCard,
  SelfAuditFinding,
  SelfAuditReport,
  Voucher,
  VOUCHER_TYPE_LABELS,
  WorkspaceSettings,
} from '../types/amh';
import { extractTimestampMs } from './docSorting';
import {
  computeAllAccountsBaseBalanceMap,
  computeAllPartiesMultiCurrencyMap,
  isAnyCashboxAccountCode,
  isCreditReturnInvoice,
  isPureCreditInvoiceZeroPaid,
} from './multiCurrencyStatement';
import {
  isInvoiceActive,
  isRecordActive,
  isRepairActive,
  isVoucherActive,
} from '../utils/balanceEngine';

export interface SelfAuditInput {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  invoices: Invoice[];
  repairs: RepairCard[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
}

const normArabic = (s?: string): string =>
  String(s || '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const normDocNo = (s?: string): string => String(s || '').trim().toUpperCase();

const CASHBOX_CODE_TO_KEY = new Map<string, CashboxType>(
  (Object.entries(CASHBOX_ACCOUNT_CODES) as [CashboxType, string][]).map(([k, code]) => [code, k])
);

const OPERATIONAL_ZERO_OPENING_PREFIXES = ['11', '12', '13', '21', '4', '5'];

function isOperationalLeafCode(code: string): boolean {
  const c = String(code || '').trim();
  return OPERATIONAL_ZERO_OPENING_PREFIXES.some((p) => c.startsWith(p));
}

function buildInvoiceItemsSignature(inv: Invoice): string {
  return (inv.items || [])
    .map(
      (it) =>
        `${String(it.productId || '').trim()}|${normArabic(it.name)}|${Number(it.qty) || 0}|${Number(
          it.unitPrice || 0
        ).toFixed(2)}|${String(it.imei || '').trim()}`
    )
    .sort()
    .join('||');
}

function buildVoucherLinesSignature(v: Voucher): string {
  return (v.lines || [])
    .map((l) => {
      const partySig = String(l.partyId || '').trim() || normArabic(l.partyName);
      return `${String(l.accountCode || '').trim()}|${partySig}|${(Number(l.debit) || 0).toFixed(
        2
      )}|${(Number(l.credit) || 0).toFixed(2)}|${String(l.currency || '')}|${(
        Number(l.nativeAmount) || 0
      ).toFixed(2)}`;
    })
    .sort()
    .join('||');
}

function compareKeeperPriority(
  a: { id: string; sourcePlatform?: string; createdAt?: unknown; date?: string },
  b: { id: string; sourcePlatform?: string; createdAt?: unknown; date?: string }
): number {
  const pa = a.sourcePlatform === 'apk' ? 1 : 0;
  const pb = b.sourcePlatform === 'apk' ? 1 : 0;
  if (pa !== pb) return pa - pb;
  const ta = extractTimestampMs(a.createdAt);
  const tb = extractTimestampMs(b.createdAt);
  if (ta > 0 && tb > 0 && ta !== tb) return ta - tb;
  if (ta > 0 && tb === 0) return -1;
  if (tb > 0 && ta === 0) return 1;
  return a.id.localeCompare(b.id);
}

export function runSelfReconciliationAudit(input: SelfAuditInput): SelfAuditReport {
  const { accounts, parties, products, invoices, repairs, vouchers, settings } = input;
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const rates = getEffectiveRates(settings);
  const findings: SelfAuditFinding[] = [];
  let totalChecks = 0;

  // 0. Audit Duplicate & Orphan Vouchers / Duplicate Invoices (excluding soft-deleted records)
  const activeAccounts = accounts.filter(isRecordActive);
  const activeParties = parties.filter(isRecordActive);
  const activeProducts = products.filter(isRecordActive);
  const activeInvoices = invoices.filter(isInvoiceActive);
  const activeVouchers = vouchers.filter(isVoucherActive);
  const activeRepairs = repairs.filter(isRepairActive);
  const flaggedVoucherIds = new Set<string>();

  // 0a. Orphan invoice auto-vouchers (sourceModule === 'invoice' whose invoice no longer exists)
  const activeInvoiceById = new Map<string, Invoice>();
  const activeInvoicesByNo = new Map<string, Invoice[]>();
  for (const inv of activeInvoices) {
    activeInvoiceById.set(inv.id, inv);
    const k1 = normDocNo(inv.invoiceNo);
    if (k1) {
      const list = activeInvoicesByNo.get(k1) || [];
      list.push(inv);
      activeInvoicesByNo.set(k1, list);
    }
    const k2 = normDocNo(inv.originalNo);
    if (k2 && k2 !== k1) {
      const list = activeInvoicesByNo.get(k2) || [];
      list.push(inv);
      activeInvoicesByNo.set(k2, list);
    }
  }

  for (const v of activeVouchers) {
    totalChecks += 1;
    if (v.sourceModule !== 'invoice') continue;
    const refRaw = String(v.sourceRef || '').trim();
    if (!refRaw) continue;
    const refNorm = normDocNo(refRaw);
    const matched = activeInvoiceById.has(refRaw) || activeInvoicesByNo.has(refNorm);
    if (!matched) {
      flaggedVoucherIds.add(v.id);
      findings.push({
        id: `orphan_vch_${v.id}`,
        category: 'duplicates',
        severity: 'critical',
        title: `سند ترحيل فاتورة يتيم (غير مرتبط بفاتورة): ${v.voucherNo}`,
        details: `السند ${v.voucherNo} بتاريخ ${v.date} بمبلغ ${formatMoney(
          v.totalAmount,
          v.currency
        )} يشير إلى الفاتورة (${refRaw}) غير الموجودة حالياً — وجوده يضخم أرصدة الصناديق/المبيعات خطأً. الحذف ينقله لسلة المهملات ويعيد احتساب الأرصدة.`,
        entityType: 'voucher',
        entityId: v.id,
        currency: v.currency,
        expectedValue: 0,
        actualValue: Number(v.totalAmount) || 0,
        autoFixable: true,
        duplicateIds: [v.id],
        duplicateKind: 'orphan_voucher',
      });
    } else {
      const linkedInv =
        activeInvoiceById.get(refRaw) || activeInvoicesByNo.get(refNorm)?.[0];
      if (linkedInv && (isCreditReturnInvoice(linkedInv) || isPureCreditInvoiceZeroPaid(linkedInv))) {
        const cashLines = (v.lines || []).filter((ln) => {
          const code = ln?.accountCode === '1102' ? '1101' : String(ln?.accountCode || '').trim();
          const amt = (Number(ln?.debit) || 0) + (Number(ln?.credit) || 0);
          return isAnyCashboxAccountCode(code) && amt > 0.005;
        });
        if (cashLines.length > 0) {
          const cashAmt = cashLines.reduce(
            (s, ln) => s + Math.abs((Number(ln.debit) || 0) - (Number(ln.credit) || 0)),
            0
          );
          findings.push({
            id: `misposted_cb_${v.id}`,
            category: 'duplicates',
            severity: 'critical',
            title: `قيد صندوق خاطئ على فاتورة/مرتجع آجل (${linkedInv.invoiceNo}) — السند ${v.voucherNo}`,
            details: `السند ${v.voucherNo} يحتوي على حركة صندوق بقيمة ${formatMoney(
              cashAmt,
              baseCur
            )} رغم أن الفاتورة ${linkedInv.invoiceNo} آجلة (${
              isCreditReturnInvoice(linkedInv) ? 'مرتجع آجل' : 'آجل بدون دفعة نقدية'
            }). التصحيح ينقل القيد إلى حساب الذمم ويعيد ضبط رصيد الصندوق.`,
            entityType: 'voucher',
            entityId: v.id,
            currency: baseCur,
            expectedValue: 0,
            actualValue: Number(cashAmt.toFixed(2)),
            autoFixable: true,
            duplicateIds: [v.id],
            duplicateKind: 'misposted_cashbox',
          });
        }
      }
    }
  }

  // 0b. Duplicate auto-vouchers sharing same sourceModule + sourceRef + voucherType
  const autoVoucherGroups = new Map<string, Voucher[]>();
  for (const v of activeVouchers) {
    if (flaggedVoucherIds.has(v.id)) continue;
    if (!v.sourceModule || v.sourceModule === 'manual') continue;
    const refTrim = String(v.sourceRef || '').trim();
    if (!refTrim) continue;
    const key = `${v.sourceModule}|${normDocNo(refTrim)}|${v.voucherType}`;
    const list = autoVoucherGroups.get(key) || [];
    list.push(v);
    autoVoucherGroups.set(key, list);
  }

  for (const group of autoVoucherGroups.values()) {
    if (group.length <= 1) continue;
    const sample = group[0];
    const refTrim = String(sample.sourceRef || '').trim();
    if (sample.sourceModule === 'invoice') {
      // Allow at most 1 auto-voucher per active invoice matching this sourceRef
      const matchingInvCount = activeInvoiceById.has(refTrim)
        ? 1
        : activeInvoicesByNo.get(normDocNo(refTrim))?.length || 1;
      if (group.length <= matchingInvCount) continue;
      const sorted = [...group].sort(compareKeeperPriority);
      const excess = sorted.slice(matchingInvCount);
      for (const ex of excess) flaggedVoucherIds.add(ex.id);
      const keeper = sorted[0];
      findings.push({
        id: `dup_autovch_${keeper.id}`,
        category: 'duplicates',
        severity: 'critical',
        title: `تكرار سندات ترحيل آلية للفاتورة (${refTrim}) — ${excess.length} نسخة زائدة`,
        details: `تم العثور على ${group.length} سندات آلية لنفس الفاتورة (${refTrim}) بمبلغ ${formatMoney(
          keeper.totalAmount,
          keeper.currency
        )} (${excess.map((x) => x.voucherNo).join('، ')}). سيتم الإبقاء على السند ${
          keeper.voucherNo
        } وأرشفة النسخ الزائدة في سلة المهملات وإعادة ضبط الأرصدة.`,
        entityType: 'voucher',
        entityId: excess[0].id,
        currency: keeper.currency,
        expectedValue: 0,
        actualValue: excess.length,
        autoFixable: true,
        duplicateIds: excess.map((x) => x.id),
        duplicateKind: 'duplicate_voucher',
      });
    } else {
      // For repair / installment / shift_close: cluster strictly by identical date, currency, amount, description
      const subClusters = new Map<string, Voucher[]>();
      for (const v of group) {
        const subKey = `${v.date}|${v.currency}|${(Number(v.totalAmount) || 0).toFixed(
          2
        )}|${normArabic(v.description)}`;
        const arr = subClusters.get(subKey) || [];
        arr.push(v);
        subClusters.set(subKey, arr);
      }
      for (const sub of subClusters.values()) {
        if (sub.length <= 1) continue;
        const sorted = [...sub].sort(compareKeeperPriority);
        const keeper = sorted[0];
        const excess = sorted.slice(1);
        for (const ex of excess) flaggedVoucherIds.add(ex.id);
        findings.push({
          id: `dup_modvch_${keeper.id}`,
          category: 'duplicates',
          severity: 'critical',
          title: `تكرار سند آلي (${keeper.voucherNo}) — ${excess.length} نسخة مكررة`,
          details: `البيان "${keeper.description}" بمبلغ ${formatMoney(
            keeper.totalAmount,
            keeper.currency
          )} بتاريخ ${keeper.date} مكرر (${excess.map((x) => x.voucherNo).join('، ')}).`,
          entityType: 'voucher',
          entityId: excess[0].id,
          currency: keeper.currency,
          expectedValue: 0,
          actualValue: excess.length,
          autoFixable: true,
          duplicateIds: excess.map((x) => x.id),
          duplicateKind: 'duplicate_voucher',
        });
      }
    }
  }

  // 0c. Duplicate Invoices (same items, amounts, party, date — same invoiceNo OR created within double-click/sync window)
  const invSigGroups = new Map<string, Invoice[]>();
  for (const inv of activeInvoices) {
    totalChecks += 1;
    const sig = [
      String(inv.date || ''),
      inv.invoiceType,
      inv.paymentMethod,
      inv.currency,
      (Number(inv.total) || 0).toFixed(2),
      (Number(inv.paidAmount) || 0).toFixed(2),
      normArabic(inv.partyName),
      buildInvoiceItemsSignature(inv),
    ].join('|');
    const arr = invSigGroups.get(sig) || [];
    arr.push(inv);
    invSigGroups.set(sig, arr);
  }

  for (const bucket of invSigGroups.values()) {
    if (bucket.length <= 1) continue;
    const sorted = [...bucket].sort(compareKeeperPriority);
    const consumed = new Set<string>();
    for (let i = 0; i < sorted.length; i += 1) {
      const keeper = sorted[i];
      if (consumed.has(keeper.id)) continue;
      const partyNorm = normArabic(keeper.partyName);
      const isWalkIn = !partyNorm || partyNorm === 'عميل نقدي' || partyNorm === 'مورد نقدي';
      const keeperTs = extractTimestampMs(keeper.createdAt);
      const keeperNo = normDocNo(keeper.invoiceNo);
      const keeperOrig = normDocNo(keeper.originalNo);
      const twins: Invoice[] = [];

      for (let j = i + 1; j < sorted.length; j += 1) {
        const cand = sorted[j];
        if (consumed.has(cand.id)) continue;
        const candNo = normDocNo(cand.invoiceNo);
        const candOrig = normDocNo(cand.originalNo);
        const sameNo = Boolean(keeperNo && candNo && keeperNo === candNo);
        const sameRenumberedOrigin = Boolean(
          (keeperOrig && (keeperOrig === candNo || keeperOrig === candOrig)) ||
            (candOrig && candOrig === keeperNo)
        );
        const candTs = extractTimestampMs(cand.createdAt);
        const tsKnown = keeperTs > 0 && candTs > 0;
        const maxGapMs = isWalkIn ? 300_000 : 600_000;
        const closeInTime =
          tsKnown &&
          Math.abs(keeperTs - candTs) <= maxGapMs &&
          (!isWalkIn || (keeper.sourcePlatform || 'exe') === (cand.sourcePlatform || 'exe'));

        if (sameNo || sameRenumberedOrigin || closeInTime) {
          twins.push(cand);
          consumed.add(cand.id);
        }
      }

      if (twins.length > 0) {
        consumed.add(keeper.id);
        findings.push({
          id: `dup_inv_${keeper.id}`,
          category: 'duplicates',
          severity: 'critical',
          title: `فاتورة مكررة: ${keeper.invoiceNo} (${keeper.partyName || 'عميل نقدي'}) — ${twins.length} نسخة زائدة`,
          details: `الفاتورة ${keeper.invoiceNo} بتاريخ ${keeper.date} بمبلغ ${formatMoney(
            keeper.total,
            keeper.currency
          )} لها نسخ مطابقة (${twins.map((t) => t.invoiceNo).join('، ')}). سيتم الإبقاء على ${
            keeper.invoiceNo
          } وأرشفة النسخ الزائدة في سلة المهملات مع عكس المخزون والأرصدة.`,
          entityType: 'invoice',
          entityId: twins[0].id,
          currency: keeper.currency,
          expectedValue: 0,
          actualValue: twins.length,
          autoFixable: true,
          duplicateIds: twins.map((t) => t.id),
          duplicateKind: 'duplicate_invoice',
        });
      }
    }
  }

  // 0d. Duplicate Manual / Transfer / Quick-Expense Vouchers
  const manualSigGroups = new Map<string, Voucher[]>();
  for (const v of activeVouchers) {
    if (flaggedVoucherIds.has(v.id)) continue;
    if (v.sourceModule === 'invoice') continue;
    const sig = [
      String(v.date || ''),
      v.voucherType,
      v.currency,
      v.cashbox,
      (Number(v.totalAmount) || 0).toFixed(2),
      normArabic(v.partyName),
      normArabic(v.description),
      buildVoucherLinesSignature(v),
    ].join('|');
    const arr = manualSigGroups.get(sig) || [];
    arr.push(v);
    manualSigGroups.set(sig, arr);
  }

  for (const bucket of manualSigGroups.values()) {
    if (bucket.length <= 1) continue;
    const sorted = [...bucket].sort(compareKeeperPriority);
    const consumed = new Set<string>();
    for (let i = 0; i < sorted.length; i += 1) {
      const keeper = sorted[i];
      if (consumed.has(keeper.id)) continue;
      const keeperTs = extractTimestampMs(keeper.createdAt);
      const keeperNo = normDocNo(keeper.voucherNo);
      const keeperOrig = normDocNo(keeper.originalNo);
      const twins: Voucher[] = [];

      for (let j = i + 1; j < sorted.length; j += 1) {
        const cand = sorted[j];
        if (consumed.has(cand.id)) continue;
        const candNo = normDocNo(cand.voucherNo);
        const candOrig = normDocNo(cand.originalNo);
        const sameNo = Boolean(keeperNo && candNo && keeperNo === candNo);
        const sameRenumberedOrigin = Boolean(
          (keeperOrig && (keeperOrig === candNo || keeperOrig === candOrig)) ||
            (candOrig && candOrig === keeperNo)
        );
        const candTs = extractTimestampMs(cand.createdAt);
        const closeInTime = keeperTs > 0 && candTs > 0 && Math.abs(keeperTs - candTs) <= 900_000;

        if (sameNo || sameRenumberedOrigin || closeInTime) {
          twins.push(cand);
          consumed.add(cand.id);
        }
      }

      if (twins.length > 0) {
        consumed.add(keeper.id);
        for (const t of twins) flaggedVoucherIds.add(t.id);
        const typeLabel = VOUCHER_TYPE_LABELS[keeper.voucherType] || 'سند';
        findings.push({
          id: `dup_vch_${keeper.id}`,
          category: 'duplicates',
          severity: 'critical',
          title: `${typeLabel} مكرر: ${keeper.voucherNo}${
            keeper.partyName ? ` (${keeper.partyName})` : ''
          } — ${twins.length} نسخة زائدة`,
          details: `${typeLabel} بتاريخ ${keeper.date} بمبلغ ${formatMoney(
            keeper.totalAmount,
            keeper.currency
          )} (${keeper.description}) مكرر مع (${twins
            .map((t) => t.voucherNo)
            .join('، ')}). سيتم الإبقاء على ${
            keeper.voucherNo
          } وأرشفة النسخ الزائدة مع عكس أثرها من الأرصدة.`,
          entityType: 'voucher',
          entityId: twins[0].id,
          currency: keeper.currency,
          expectedValue: 0,
          actualValue: twins.length,
          autoFixable: true,
          duplicateIds: twins.map((t) => t.id),
          duplicateKind: 'duplicate_voucher',
        });
      }
    }
  }

  // 1. Audit Party Balances vs Historical Base Statement Engine (zero FX drift)
  const partyStatementMap = computeAllPartiesMultiCurrencyMap(
    activeParties,
    activeInvoices,
    activeVouchers,
    settings
  );

  const partyRepairVouchers = new Set(
    activeVouchers
      .filter((v) => v.sourceModule === 'repair' && v.sourceRef)
      .map((v) => String(v.sourceRef).trim())
  );

  for (const party of activeParties) {
    totalChecks += 1;
    const stmt = partyStatementMap.get(party.id);
    if (!stmt) continue;

    let openingBaseTotal = 0;
    const hasExplicitOpening = Boolean(
      party.openingBalances && typeof party.openingBalances === 'object'
    );
    if (hasExplicitOpening && party.openingBalances) {
      const openYer = Number(party.openingBalances.YER) || 0;
      const openSar = Number(party.openingBalances.SAR) || 0;
      const openUsd = Number(party.openingBalances.USD) || 0;
      openingBaseTotal =
        (baseCur === 'YER' ? openYer : convertToBase(openYer, Number(rates.YER) || 1)) +
        (baseCur === 'SAR' ? openSar : convertToBase(openSar, Number(rates.SAR) || 1)) +
        (baseCur === 'USD' ? openUsd : convertToBase(openUsd, Number(rates.USD) || 1));
    }

    const normName = normArabic(party.name);
    let unvoucheredRepairCreditBase = 0;
    for (const rep of activeRepairs) {
      if (rep.status !== 'delivered') continue;
      const rem = Number(rep.remainingAmount) || 0;
      if (rem <= 0) continue;
      const matchesParty =
        (rep.customerId && rep.customerId === party.id) ||
        (!rep.customerId && normName && normArabic(rep.customerName) === normName);
      if (!matchesParty) continue;
      if (partyRepairVouchers.has(String(rep.ticketNo || '').trim())) continue;
      const repCur: CurrencyCode = rep.currency || baseCur;
      const repFx =
        repCur === baseCur
          ? 1
          : Number(rep.exchangeRate) > 0
          ? Number(rep.exchangeRate)
          : Number(rates[repCur]) || 1;
      unvoucheredRepairCreditBase += repCur === baseCur ? rem : convertToBase(rem, repFx);
    }

    const historicalNetBase = Number(stmt.historicalBaseNetEffect ?? 0);
    const expectedBase = Number(
      (openingBaseTotal + historicalNetBase + unvoucheredRepairCreditBase).toFixed(2)
    );
    const actualBase = Number((Number(party.balance) || 0).toFixed(2));
    const diff = Math.abs(expectedBase - actualBase);

    if (diff >= 0.01) {
      const perCurSummary = ALL_CURRENCIES.map((c) => {
        const s = stmt.currencySummaries.find((x) => x.currency === c);
        return s && Math.abs(s.closingBalance) >= 0.01 ? formatMoney(s.closingBalance, c) : null;
      })
        .filter(Boolean)
        .join(' | ');

      if (hasExplicitOpening) {
        findings.push({
          id: `party_bal_${party.id}`,
          category: 'party_balance',
          severity: diff >= 100 ? 'critical' : 'warning',
          title: `فرق في الرصيد التراكمي للطرف: ${party.name}`,
          details: `الرصيد المسجل في البطاقة (${formatMoney(
            actualBase,
            baseCur
          )}) يختلف عن الرصيد الفعلي من دفتر الأستاذ وكشف الحساب (${formatMoney(
            expectedBase,
            baseCur
          )})${perCurSummary ? ` — الأرصدة بالعملات: ${perCurSummary}` : ''}`,
          entityType: 'party',
          entityId: party.id,
          currency: baseCur,
          expectedValue: expectedBase,
          actualValue: actualBase,
          autoFixable: true,
        });
      } else {
        findings.push({
          id: `party_legacy_bal_${party.id}`,
          category: 'party_balance',
          severity: 'warning',
          title: `فرق رصيد لبطاقة بدون رصيد افتتاحي محفوظ: ${party.name}`,
          details: `الرصيد المسجل في البطاقة (${formatMoney(
            actualBase,
            baseCur
          )}) بينما صافي الحركات التاريخية (${formatMoney(
            expectedBase,
            baseCur
          )}). إذا كان للطرف رصيد افتتاحي سابق يرجى تثبيته من بطاقة العميل/المورد ليتمكن المدقق من مطابقته آلياً.`,
          entityType: 'party',
          entityId: party.id,
          currency: baseCur,
          expectedValue: expectedBase,
          actualValue: actualBase,
          autoFixable: false,
        });
      }
    }
  }

  // 2. Audit ALL Leaf Accounts & Cashboxes (historical base debit/credit vs stored account.balance)
  const accountBaseMap = computeAllAccountsBaseBalanceMap(
    activeAccounts,
    activeVouchers,
    activeInvoices,
    settings
  );

  for (const acc of activeAccounts) {
    if (!acc || acc.isGroup) continue;
    totalChecks += 1;
    const baseInfo = accountBaseMap.get(acc.code);
    if (!baseInfo) continue;

    const expectedAccBase = baseInfo.expectedBaseBalance;
    const actualAccBase = Number((Number(acc.balance) || 0).toFixed(2));
    const diff = Math.abs(expectedAccBase - actualAccBase);
    if (diff < 0.01) continue;

    const hasExplicitOpening = Boolean(acc.openingBalances && typeof acc.openingBalances === 'object');
    const cbKey = CASHBOX_CODE_TO_KEY.get(acc.code);
    const displayLabel = cbKey ? `${CASHBOX_LABELS[cbKey]} (${acc.code})` : `${acc.name} (${acc.code})`;
    const canAutoFix =
      hasExplicitOpening || baseInfo.postedBaseDelta !== 0 || isOperationalLeafCode(acc.code);

    findings.push({
      id: `cashbox_bal_${acc.id}`,
      category: 'cashbox_balance',
      severity: cbKey ? 'critical' : canAutoFix ? 'warning' : 'info',
      title: `فرق مطابقة رصيد ${displayLabel}`,
      details: canAutoFix
        ? `رصيد الحساب المسجل (${formatMoney(
            actualAccBase,
            baseCur
          )}) يختلف عن رصيد حركات دفتر الأستاذ (${formatMoney(expectedAccBase, baseCur)}).`
        : `رصيد الحساب المسجل (${formatMoney(
            actualAccBase,
            baseCur
          )}) يختلف عن الحركات (${formatMoney(
            expectedAccBase,
            baseCur
          )}) بدون رصيد افتتاحي محفوظ — راجع البطاقة أو ثبّت الرصيد الافتتاحي.`,
      entityType: 'account',
      entityId: acc.id,
      accountCode: acc.code,
      currency: baseCur,
      expectedValue: expectedAccBase,
      actualValue: actualAccBase,
      autoFixable: canAutoFix,
    });
  }

  // 3. Audit Products Inventory & Cost Integrity
  for (const prod of activeProducts) {
    totalChecks += 1;
    const stock = Number(prod.stockQty) || 0;
    const cost = Number(prod.costPrice) || 0;
    const retail = Number(prod.retailPrice) || 0;

    if (stock < 0) {
      findings.push({
        id: `prod_neg_stock_${prod.id}`,
        category: 'inventory',
        severity: 'critical',
        title: `رصيد مخزني سالب للصنف: ${prod.name}`,
        details: `الكمية الحالية في المخزون (${stock}) أقل من صفر — يرجى مراجعة فواتير الشراء أو جرد المخزون.`,
        entityType: 'product',
        entityId: prod.id,
        expectedValue: 0,
        actualValue: stock,
        autoFixable: false,
      });
    }

    if (stock > 0 && cost <= 0) {
      findings.push({
        id: `prod_zero_cost_${prod.id}`,
        category: 'inventory',
        severity: 'warning',
        title: `صنف متوفر بدون سعر تكلفة: ${prod.name}`,
        details: `الكمية المتوفرة (${stock}) ولكن سعر التكلفة (0) — قد يؤثر على دقة احتساب الأرباح.`,
        entityType: 'product',
        entityId: prod.id,
        expectedValue: retail,
        actualValue: cost,
        autoFixable: false,
      });
    } else if (retail > 0 && cost > 0 && retail + 0.0005 < cost) {
      findings.push({
        id: `prod_below_cost_${prod.id}`,
        category: 'inventory',
        severity: 'warning',
        title: `سعر البيع أقل من سعر التكلفة: ${prod.name}`,
        details: `سعر البيع (${formatMoney(retail, baseCur)}) أقل من سعر التكلفة (${formatMoney(
          cost,
          baseCur
        )}).`,
        entityType: 'product',
        entityId: prod.id,
        expectedValue: cost,
        actualValue: retail,
        autoFixable: false,
      });
    }
  }

  // 4. Audit Invoices Arithmetic (total = subtotal - discount + tax AND remaining = total - paid)
  for (const inv of activeInvoices) {
    totalChecks += 1;
    const total = Math.max(0, Number(inv.total) || 0);
    const paid = Math.max(0, Number(inv.paidAmount) || 0);
    const rem = Math.max(0, Number(inv.remainingAmount) || 0);
    const expectedRem = Number(Math.max(0, total - paid).toFixed(2));

    if (typeof inv.subtotal === 'number' && Number.isFinite(inv.subtotal) && inv.subtotal > 0) {
      const subtotal = Math.max(0, Number(inv.subtotal) || 0);
      const discount = Math.max(0, Number(inv.discount) || 0);
      const tax = Math.max(0, Number(inv.tax) || 0);
      const expectedTotal = Number(Math.max(0, subtotal - discount + tax).toFixed(2));
      if (Math.abs(total - expectedTotal) >= 0.05) {
        findings.push({
          id: `inv_total_math_${inv.id}`,
          category: 'invoice_math',
          severity: 'critical',
          title: `عدم تطابق إجمالي الفاتورة ${inv.invoiceNo}`,
          details: `المجموع الفرعي (${formatMoney(
            subtotal,
            inv.currency
          )}) - الخصم (${formatMoney(discount, inv.currency)}) + الضريبة (${formatMoney(
            tax,
            inv.currency
          )}) = ${formatMoney(expectedTotal, inv.currency)}، بينما الإجمالي المسجل (${formatMoney(
            total,
            inv.currency
          )}).`,
          entityType: 'invoice',
          entityId: inv.id,
          currency: inv.currency,
          expectedValue: expectedTotal,
          actualValue: total,
          autoFixable: false,
        });
      }
    }

    if (isCreditReturnInvoice(inv) && paid > 0.005) {
      findings.push({
        id: `credit_ret_paid_${inv.id}`,
        category: 'invoice_math',
        severity: 'critical',
        title: `مبلغ مدفوع مسجل بالخطأ في مرتجع آجل (${inv.invoiceNo})`,
        details: `المرتجع الآجل ${inv.invoiceNo} (${inv.partyName || 'طرف مسجل'}) يحمل مدفوع (${formatMoney(
          paid,
          inv.currency
        )}) بينما يجب أن يكون المدفوع 0 والمتبقي ${formatMoney(total, inv.currency)} على حساب الطرف فقط.`,
        entityType: 'invoice',
        entityId: inv.id,
        currency: inv.currency,
        expectedValue: Number(total.toFixed(2)),
        actualValue: rem,
        autoFixable: true,
      });
    } else if (Math.abs(rem - expectedRem) >= 0.05) {
      findings.push({
        id: `inv_math_${inv.id}`,
        category: 'invoice_math',
        severity: 'critical',
        title: `عدم تطابق المبلغ المتبقي في الفاتورة ${inv.invoiceNo}`,
        details: `الإجمالي (${formatMoney(total, inv.currency)}) - المدفوع (${formatMoney(
          paid,
          inv.currency
        )}) = ${formatMoney(expectedRem, inv.currency)}، بينما المتبقي المسجل (${formatMoney(
          rem,
          inv.currency
        )}).`,
        entityType: 'invoice',
        entityId: inv.id,
        currency: inv.currency,
        expectedValue: expectedRem,
        actualValue: rem,
        autoFixable: true,
      });
    }
  }

  // 5. Audit Repairs Arithmetic
  for (const rep of activeRepairs) {
    if (rep.status === 'unrepairable') continue;
    totalChecks += 1;
    const total = Math.max(0, Number(rep.totalCost) || 0);
    const adv = Math.max(0, Number(rep.advancePaid) || 0);
    const rem = Math.max(0, Number(rep.remainingAmount) || 0);
    const expectedRem = Number(Math.max(0, total - adv).toFixed(2));
    const repCur = rep.currency || baseCur;

    if (rep.status !== 'delivered' && Math.abs(rem - expectedRem) >= 0.05) {
      findings.push({
        id: `rep_math_${rep.id}`,
        category: 'repair_math',
        severity: 'warning',
        title: `فرق في المتبقي لبطاقة الصيانة ${rep.ticketNo}`,
        details: `التكلفة (${formatMoney(total, repCur)}) - العربون (${formatMoney(
          adv,
          repCur
        )}) = ${formatMoney(expectedRem, repCur)}، بينما المتبقي المسجل (${formatMoney(
          rem,
          repCur
        )}).`,
        entityType: 'repair',
        entityId: rep.id,
        currency: repCur,
        expectedValue: expectedRem,
        actualValue: rem,
        autoFixable: true,
      });
    }
  }

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;

  return {
    checkedAt: new Date().toISOString(),
    totalChecks,
    criticalCount,
    warningCount,
    findings,
  };
}
