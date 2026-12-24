import { Clock, History } from 'lucide-react';

/**
 * Parses Firestore Timestamps, plain { seconds, nanoseconds } snapshots,
 * Date objects, epoch numbers, or ISO/date-time strings into epoch milliseconds.
 */
export function parseOperationTimestampMs(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return null;
    // Handle seconds vs milliseconds
    return val < 10_000_000_000 ? Math.round(val * 1000) : Math.round(val);
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    // Pure YYYY-MM-DD has no clock time; skip so we don't invent 00:00 or 03:00
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
    const parsed = Date.parse(trimmed.replace(' ', 'T'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.toMillis === 'function') {
      try {
        const ms = (obj.toMillis as () => number)();
        return Number.isFinite(ms) ? ms : null;
      } catch {
        return null;
      }
    }
    if (typeof obj.toDate === 'function') {
      try {
        const d = (obj.toDate as () => Date)();
        const ms = d?.getTime?.();
        return Number.isFinite(ms) ? ms : null;
      } catch {
        return null;
      }
    }
    const sec =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
        ? obj._seconds
        : null;
    if (sec !== null && Number.isFinite(sec) && sec > 0) {
      const ns =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
          ? obj._nanoseconds
          : 0;
      return Math.round(sec * 1000 + (Number.isFinite(ns) ? ns / 1_000_000 : 0));
    }
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatClockTimeHM(ms: number): string {
  const d = new Date(ms);
  const h24 = d.getHours();
  const m = d.getMinutes();
  const suffix = h24 >= 12 ? 'م' : 'ص';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${pad2(h12)}:${pad2(m)} ${suffix}`;
}

export function formatDateISOFromMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatMonthDayFromMs(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
}

export function formatFullDateTimeHM(ms: number): string {
  return `${formatDateISOFromMs(ms)} · ${formatClockTimeHM(ms)}`;
}

interface OperationTimeBadgeProps {
  createdAt?: unknown;
  updatedAt?: unknown;
  /** Optional transaction date (YYYY-MM-DD) so same-day edits show only HH:MM */
  referenceDate?: string;
  /** Visual surface tone */
  tone?: 'light' | 'dark';
  /** Stack vertically for narrow table columns */
  stacked?: boolean;
  className?: string;
}

/**
 * Compact, high-contrast operation timestamp indicator showing exact hour:minute
 * and — whenever modified later — a harmonious gold-amber edit indicator.
 * Uses dedicated theme-aware semantic classes so contrast stays WCAG AA+ across
 * both Dark-Gold and Classic Light themes.
 */
export function OperationTimeBadge({
  createdAt,
  updatedAt,
  referenceDate,
  tone = 'light',
  stacked = false,
  className = '',
}: OperationTimeBadgeProps) {
  const createdMs = parseOperationTimestampMs(createdAt);
  const updatedMs = parseOperationTimestampMs(updatedAt);

  if (createdMs === null && updatedMs === null) {
    return null;
  }

  const primaryMs = createdMs ?? updatedMs!;
  // Consider modified only when updatedAt is at least 60 seconds after createdAt
  const isEdited =
    createdMs !== null && updatedMs !== null && updatedMs - createdMs >= 60_000;

  const createdDay = formatDateISOFromMs(primaryMs);
  const updatedDay = updatedMs !== null ? formatDateISOFromMs(updatedMs) : '';
  const showDateOnCreated = Boolean(referenceDate && referenceDate !== createdDay);
  const showDateOnUpdated =
    isEdited && updatedMs !== null && updatedDay !== (referenceDate || createdDay);

  const createdBoxCls =
    tone === 'dark' ? 'amh-op-time-created-dark' : 'amh-op-time-created';

  const editedBoxCls =
    tone === 'dark' ? 'amh-op-time-edited-dark' : 'amh-op-time-edited';

  const createdLabel = showDateOnCreated
    ? `${formatMonthDayFromMs(primaryMs)} ${formatClockTimeHM(primaryMs)}`
    : formatClockTimeHM(primaryMs);

  const editedLabel =
    isEdited && updatedMs !== null
      ? showDateOnUpdated
        ? `تعديل ${formatMonthDayFromMs(updatedMs)} ${formatClockTimeHM(updatedMs)}`
        : `تعديل ${formatClockTimeHM(updatedMs)}`
      : '';

  return (
    <span
      className={`inline-flex ${
        stacked ? 'flex-col items-start gap-1' : 'flex-wrap items-center gap-1.5'
      } ${className}`}
    >
      <span
        title={`وقت التسجيل: ${formatFullDateTimeHM(primaryMs)}`}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] leading-tight font-semibold whitespace-nowrap tabular-nums ${createdBoxCls}`}
      >
        <Clock className="w-3 h-3 shrink-0 opacity-80" />
        <span className="font-mono-num" dir="ltr">
          {createdLabel}
        </span>
      </span>

      {isEdited && updatedMs !== null && (
        <span
          title={`آخر تعديل: ${formatFullDateTimeHM(updatedMs)}`}
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] leading-tight font-bold whitespace-nowrap tabular-nums ${editedBoxCls}`}
        >
          <History className="w-3 h-3 shrink-0 opacity-90" />
          <span className="font-mono-num">{editedLabel}</span>
        </span>
      )}
    </span>
  );
}
