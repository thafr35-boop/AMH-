/**
 * High-precision decimal accounting math and pure pre-save anomaly detectors.
 * Prevents binary floating-point drift (e.g. 0.1 + 0.2 = 0.30000000000000004)
 * and flags common human entry errors before posting.
 */

import type { CurrencyCode, InvoiceItem, Voucher } from '../types/amh';

export function roundMoney(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor;
}

export function safeAdd(a: number, b: number, decimals = 2): number {
  return roundMoney((Number(a) || 0) + (Number(b) || 0), decimals);
}

export function safeSub(a: number, b: number, decimals = 2): number {
  return roundMoney((Number(a) || 0) - (Number(b) || 0), decimals);
}

export function safeMul(a: number, b: number, decimals = 2): number {
  return roundMoney((Number(a) || 0) * (Number(b) || 0), decimals);
}

export function safeSum(values: readonly number[], decimals = 2): number {
  const factor = Math.pow(10, decimals);
  let scaled = 0;
  for (let i = 0; i < values.length; i++) {
    const n = Number(values[i]);
    if (Number.isFinite(n)) scaled += Math.round((n + Number.EPSILON * Math.sign(n)) * factor);
  }
  return scaled / factor;
}

export function nearlyEqual(a: number, b: number, tolerance = 0.009): boolean {
  return Math.abs((Number(a) || 0) - (Number(b) || 0)) <= tolerance;
}

export function parseSafeAmount(raw: string | number | null | undefined, decimals = 2): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? roundMoney(raw, decimals) : 0;
  if (!raw) return 0;
  const normalized = String(raw)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u066C\u00A0\s,]/g, '')
    .replace(/\u066B/g, '.')
    .trim();
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? roundMoney(parsed, decimals) : 0;
}

export function detectFutureDateWarning(dateIso: string, todayIso: string): boolean {
  const d = (dateIso || '').slice(0, 10);
  const t = (todayIso || '').slice(0, 10);
  return Boolean(d && t && d > t);
}

export interface DuplicateVoucherHit {
  voucherNo: string;
  date: string;
  amount: number;
  currency: CurrencyCode;
}

export function detectDuplicateVoucherToday(params: {
  vouchers: Voucher[];
  partyId?: string;
  voucherType: 'receipt' | 'payment' | 'journal' | 'opening';
  amount: number;
  currency: CurrencyCode;
  dateIso: string;
  excludeVoucherId?: string;
}): DuplicateVoucherHit | null {
  const { vouchers, partyId, voucherType, amount, currency, dateIso, excludeVoucherId } = params;
  if (!partyId || !(amount > 0.009) || !dateIso) return null;
  const targetDay = dateIso.slice(0, 10);
  for (const v of vouchers) {
    if (!v || v.id === excludeVoucherId) continue;
    if ((v as { isDeleted?: boolean }).isDeleted === true) continue;
    if (v.status === 'reversed' || v.sourceRef === 'TRANSFER') continue;
    if (v.voucherType !== voucherType) continue;
    if (v.partyId !== partyId) continue;
    if ((v.date || '').slice(0, 10) !== targetDay) continue;
    const vCur = (v.currency || 'YER') as CurrencyCode;
    if (vCur !== currency) continue;
    const vAmt = Number(v.nativeAmount ?? v.totalAmount ?? 0);
    if (nearlyEqual(vAmt, amount, 0.01)) {
      return {
        voucherNo: v.voucherNo || v.id,
        date: targetDay,
        amount: roundMoney(vAmt, currency === 'YER' ? 0 : 2),
        currency: vCur,
      };
    }
  }
  return null;
}

export interface BelowCostItemHit {
  name: string;
  unitPrice: number;
  costPrice: number;
  lossPerUnit: number;
}

export function detectBelowCostItems(
  items: InvoiceItem[],
  currencyRate = 1
): BelowCostItemHit[] {
  const rate = currencyRate > 0 ? currencyRate : 1;
  const hits: BelowCostItemHit[] = [];
  for (const it of items) {
    const costBase = Number(it.costPrice) || 0;
    const unitPrice = Number(it.unitPrice) || 0;
    if (costBase <= 0 || unitPrice <= 0) continue;
    const costInCur = roundMoney(costBase / rate, 2);
    if (unitPrice + 0.009 < costInCur) {
      hits.push({
        name: it.name || it.sku || 'صنف',
        unitPrice: roundMoney(unitPrice, 2),
        costPrice: costInCur,
        lossPerUnit: safeSub(costInCur, unitPrice, 2),
      });
    }
  }
  return hits;
}

export interface BalanceImpactPreview {
  before: number;
  delta: number;
  after: number;
}

/**
 * Computes expected party balance impact (positive = debit / عليه, negative = credit / له).
 * Receipt voucher reduces debit (credit to party = -amount).
 * Payment voucher increases debit (debit to party = +amount).
 */
export function computeBalanceImpact(
  currentBalance: number,
  voucherType: 'receipt' | 'payment' | 'journal' | 'opening',
  amount: number
): BalanceImpactPreview {
  const before = roundMoney(Number(currentBalance) || 0, 2);
  const safeAmt = Math.max(0, roundMoney(Number(amount) || 0, 2));
  const delta =
    voucherType === 'receipt'
      ? -safeAmt
      : voucherType === 'payment'
      ? safeAmt
      : 0;
  return {
    before,
    delta,
    after: safeAdd(before, delta, 2),
  };
}
