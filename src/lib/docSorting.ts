import { todayISO } from '../types/amh';

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

function toAsciiDigits(raw: string): string {
  return raw.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGIT_MAP[ch] ?? ch);
}

/**
 * Normalizes any date string (ISO, YYYY/M/D, DD/MM/YYYY, Arabic-Indic digits)
 * into a strict YYYY-MM-DD date string, falling back cleanly to `fallback` (todayISO()).
 */
export function normalizeIsoDate(raw: unknown, fallback?: string): string {
  const safeFallback = fallback && /^\d{4}-\d{2}-\d{2}$/.test(fallback) ? fallback : todayISO();
  if (typeof raw !== 'string') return safeFallback;
  const cleaned = toAsciiDigits(raw).trim();
  if (!cleaned) return safeFallback;

  const isoPrefix = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoPrefix) {
    const y = Number(isoPrefix[1]);
    const m = Number(isoPrefix[2]);
    const d = Number(isoPrefix[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const dmyMatch = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return safeFallback;
}

/**
 * Extracts a numeric epoch timestamp (ms) from Firestore Timestamp,
 * plain `{ seconds, nanoseconds }`, ISO string, Date, or epoch number.
 */
export function extractTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e12 ? val : val * 1000;
  }
  if (val instanceof Date) {
    const t = val.getTime();
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      try {
        const ms = obj.toMillis();
        return Number.isFinite(ms) ? ms : 0;
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const ns = typeof obj.nanoseconds === 'number' && Number.isFinite(obj.nanoseconds) ? obj.nanoseconds : 0;
      return obj.seconds * 1000 + Math.floor(ns / 1e6);
    }
  }
  return 0;
}

/**
 * Extracts the trailing numeric sequence from document codes such as
 * `VCH-2026-1259`, `INV-2026-1002`, `SRT-2026-1246`, `REP-2026-045`.
 * Fixes lexicographical sorting bugs where `VCH-2026-999` sorted above `VCH-2026-1000`.
 */
export function extractTrailingSequence(docNo?: string): number {
  if (!docNo) return 0;
  const m = String(docNo).trim().match(/(\d+)(?!.*\d)/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Deterministic newest-first comparator for accounting documents (Vouchers, Invoices, Quotations, etc.):
 * 1) Document business date (YYYY-MM-DD) descending
 * 2) Actual creation timestamp (`createdAt`) descending — so newly entered operations ALWAYS appear first
 * 3) Trailing numeric document sequence descending (`1259 > 1000 > 999`)
 * 4) Lexicographical document code descending as final tie-breaker
 */
export function compareDocsNewestFirst(
  a: { date?: string; createdAt?: unknown; updatedAt?: unknown; docNo?: string },
  b: { date?: string; createdAt?: unknown; updatedAt?: unknown; docNo?: string }
): number {
  const dateA = typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a.date) ? a.date.slice(0, 10) : '';
  const dateB = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(b.date) ? b.date.slice(0, 10) : '';
  if (dateA !== dateB) {
    return dateB.localeCompare(dateA);
  }

  const tsA = extractTimestampMs(a.createdAt) || extractTimestampMs(a.updatedAt);
  const tsB = extractTimestampMs(b.createdAt) || extractTimestampMs(b.updatedAt);
  if (tsA !== tsB) {
    return tsB - tsA;
  }

  const seqA = extractTrailingSequence(a.docNo);
  const seqB = extractTrailingSequence(b.docNo);
  if (seqA !== seqB) {
    return seqB - seqA;
  }

  return (b.docNo || '').localeCompare(a.docNo || '');
}
