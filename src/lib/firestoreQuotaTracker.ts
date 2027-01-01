export interface DailyQuotaStats {
  dayKey: string; // Pacific date key (matches Firebase daily quota reset)
  reads: number;
  writes: number;
  deletes: number;
  maxSaverMode: boolean;
  updatedAtIso: string;
}

const STORAGE_KEY = 'amh_firestore_quota_meter_v1';
const MAX_SAVER_KEY = 'amh_firestore_max_saver_v1';
export const SPARK_DAILY_READ_LIMIT = 50_000;
export const SPARK_DAILY_WRITE_LIMIT = 20_000;

const listeners = new Set<(stats: DailyQuotaStats) => void>();

/** Firebase Spark daily quotas reset at midnight America/Los_Angeles. */
export function getFirestoreQuotaDayKey(now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function isMaxSaverModeEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MAX_SAVER_KEY) === '1';
  } catch {
    return false;
  }
}

export function setMaxSaverModeEnabled(enabled: boolean): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MAX_SAVER_KEY, enabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }
  notifyListeners();
}

export function getDailyQuotaStats(): DailyQuotaStats {
  const dayKey = getFirestoreQuotaDayKey();
  const maxSaverMode = isMaxSaverModeEnabled();
  const empty: DailyQuotaStats = {
    dayKey,
    reads: 0,
    writes: 0,
    deletes: 0,
    maxSaverMode,
    updatedAtIso: new Date().toISOString(),
  };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<DailyQuotaStats>;
    if (parsed.dayKey !== dayKey) return empty;
    return {
      dayKey,
      reads: Math.max(0, Number(parsed.reads) || 0),
      writes: Math.max(0, Number(parsed.writes) || 0),
      deletes: Math.max(0, Number(parsed.deletes) || 0),
      maxSaverMode,
      updatedAtIso: typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : empty.updatedAtIso,
    };
  } catch {
    return empty;
  }
}

function persistStats(stats: DailyQuotaStats): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage errors
  }
}

function notifyListeners(): void {
  const current = getDailyQuotaStats();
  listeners.forEach((fn) => {
    try {
      fn(current);
    } catch {
      // ignore listener errors
    }
  });
}

export function recordLocalFirestoreUsage(
  kind: 'reads' | 'writes' | 'deletes',
  count = 1
): void {
  if (!Number.isFinite(count) || count <= 0) return;
  const stats = getDailyQuotaStats();
  stats[kind] = Math.round(stats[kind] + count);
  stats.updatedAtIso = new Date().toISOString();
  persistStats(stats);
  notifyListeners();
}

export function resetDailyQuotaStats(): void {
  const empty: DailyQuotaStats = {
    dayKey: getFirestoreQuotaDayKey(),
    reads: 0,
    writes: 0,
    deletes: 0,
    maxSaverMode: isMaxSaverModeEnabled(),
    updatedAtIso: new Date().toISOString(),
  };
  persistStats(empty);
  notifyListeners();
}

export function subscribeDailyQuotaStats(fn: (stats: DailyQuotaStats) => void): () => void {
  listeners.add(fn);
  fn(getDailyQuotaStats());
  return () => {
    listeners.delete(fn);
  };
}
