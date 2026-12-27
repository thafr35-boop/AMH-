import {
  CustomerReminderItem,
  CustomerReminderRepeat,
  Party,
  realTodayISO,
} from '../types/amh';
import {
  dispatchSystemBarNotification,
  requestSystemNotificationPermission,
} from './systemNotifications';

export interface DueCustomerReminderEntry {
  party: Party;
  reminder: CustomerReminderItem;
  scheduledAtMs: number;
  isDueNow: boolean;
  isSnoozed: boolean;
}

export function createCustomerReminderId(): string {
  return `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function parseReminderTimestampMs(dateStr: string, timeStr: string): number {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') ? dateStr : realTodayISO();
  const cleanTime = /^\d{2}:\d{2}$/.test(timeStr || '') ? timeStr : '09:00';
  const [y, m, d] = cleanDate.split('-').map(Number);
  const [hh, mm] = cleanTime.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

export function advanceDateByDays(dateStr: string, days: number): string {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') ? dateStr : realTodayISO();
  const [y, m, d] = cleanDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getNextReminderDateForRepeat(
  dateStr: string,
  repeat: CustomerReminderRepeat,
  repeatDays?: number
): string | null {
  if (repeat === 'daily') return advanceDateByDays(dateStr, 1);
  if (repeat === 'weekly') return advanceDateByDays(dateStr, 7);
  if (repeat === 'custom_days') {
    const step = Math.max(1, Math.min(365, Math.round(Number(repeatDays) || 3)));
    return advanceDateByDays(dateStr, step);
  }
  return null;
}

export function getReminderRepeatLabel(
  repeat: CustomerReminderRepeat,
  repeatDays?: number
): string {
  if (repeat === 'daily') return 'يومياً';
  if (repeat === 'weekly') return 'أسبوعياً';
  if (repeat === 'custom_days') {
    const n = Math.max(1, Math.round(Number(repeatDays) || 3));
    return `كل ${n} أيام`;
  }
  return 'مرة واحدة';
}

export function collectAllCustomerReminders(
  parties: Party[],
  nowMs = Date.now()
): DueCustomerReminderEntry[] {
  const rows: DueCustomerReminderEntry[] = [];
  for (const party of parties) {
    const list = Array.isArray(party.customReminders) ? party.customReminders : [];
    for (const reminder of list) {
      if (!reminder || !reminder.id) continue;
      const baseMs = parseReminderTimestampMs(reminder.date, reminder.time);
      const isSnoozed = Boolean(reminder.snoozedUntilMs && reminder.snoozedUntilMs > nowMs);
      const effectiveMs =
        reminder.snoozedUntilMs && reminder.snoozedUntilMs > baseMs
          ? reminder.snoozedUntilMs
          : baseMs;
      const isDueNow =
        reminder.enabled &&
        !isSnoozed &&
        nowMs >= effectiveMs &&
        (!reminder.lastFiredAtMs || reminder.lastFiredAtMs < effectiveMs);
      rows.push({
        party,
        reminder,
        scheduledAtMs: effectiveMs,
        isDueNow,
        isSnoozed,
      });
    }
  }
  rows.sort((a, b) => {
    if (a.isDueNow !== b.isDueNow) return a.isDueNow ? -1 : 1;
    if (a.reminder.enabled !== b.reminder.enabled) return a.reminder.enabled ? -1 : 1;
    return a.scheduledAtMs - b.scheduledAtMs;
  });
  return rows;
}

/**
 * Checks if a scheduled WhatsApp auto-send day matches the global repeat rule.
 */
export function isAutoSendDayAllowed(
  autoSchedule: {
    whatsappRepeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
    whatsappRepeatWeekDays?: number[];
    whatsappRepeatEveryDays?: number;
  } | null | undefined,
  dateObj = new Date()
): boolean {
  if (!autoSchedule) return true;
  const mode = autoSchedule.whatsappRepeatMode || 'daily';
  if (mode === 'daily') return true;
  if (mode === 'weekly_days') {
    const allowed = Array.isArray(autoSchedule.whatsappRepeatWeekDays)
      ? autoSchedule.whatsappRepeatWeekDays
      : [6, 0, 1, 2, 3, 4];
    if (allowed.length === 0) return true;
    return allowed.includes(dateObj.getDay());
  }
  if (mode === 'every_x_days') {
    const every = Math.max(1, Math.min(90, Math.round(Number(autoSchedule.whatsappRepeatEveryDays) || 1)));
    const dayIndex = Math.floor(
      Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()) / 86_400_000
    );
    return dayIndex % every === 0;
  }
  return true;
}

/**
 * Evaluates all enabled per-customer Call & WhatsApp reminders, fires real OS/Mobile
 * notifications with sound & vibration, and returns any updated party reminder arrays
 * so callers can persist them cleanly.
 */
export function evaluateDueCustomerReminders(
  parties: Party[],
  nowMs = Date.now(),
  onNotify = true
): Array<{ partyId: string; customReminders: CustomerReminderItem[]; fired: CustomerReminderItem[] }> {
  const updates: Array<{
    partyId: string;
    customReminders: CustomerReminderItem[];
    fired: CustomerReminderItem[];
  }> = [];

  for (const party of parties) {
    const list = Array.isArray(party.customReminders) ? party.customReminders : [];
    if (list.length === 0) continue;

    let changed = false;
    const firedItems: CustomerReminderItem[] = [];
    const nextList = list.map((rem) => {
      if (!rem || !rem.enabled) return rem;
      const baseMs = parseReminderTimestampMs(rem.date, rem.time);
      if (rem.snoozedUntilMs && rem.snoozedUntilMs > nowMs) return rem;
      const effectiveMs =
        rem.snoozedUntilMs && rem.snoozedUntilMs > baseMs ? rem.snoozedUntilMs : baseMs;
      // Do not spam alerts older than 24h after repeat; only fire if never fired for this slot
      if (nowMs < effectiveMs) return rem;
      if (rem.lastFiredAtMs && rem.lastFiredAtMs >= effectiveMs) return rem;

      changed = true;
      firedItems.push(rem);

      const nextDate = getNextReminderDateForRepeat(rem.date, rem.repeat, rem.repeatDays);
      if (nextDate && nextDate !== rem.date) {
        return {
          ...rem,
          date: nextDate,
          snoozedUntilMs: undefined,
          lastFiredAtMs: nowMs,
          updatedAtMs: nowMs,
        };
      }
      return {
        ...rem,
        enabled: rem.repeat === 'none' ? false : rem.enabled,
        snoozedUntilMs: undefined,
        lastFiredAtMs: nowMs,
        updatedAtMs: nowMs,
      };
    });

    if (changed) {
      if (onNotify) {
        void requestSystemNotificationPermission();
        for (const rem of firedItems) {
          const isCall = rem.kind === 'call';
          const title = isCall
            ? `📞 تذكير مكالمة: ${party.name}`
            : `💬 تذكير واتساب: ${party.name}`;
          const modeLabel =
            !isCall && rem.includeAmount === false
              ? ' (بدون مبلغ)'
              : !isCall
              ? ' (مع المبلغ)'
              : '';
          const body = rem.note?.trim()
            ? `${rem.note.trim()}${modeLabel}`
            : isCall
            ? `حان موعد الاتصال بالعميل ${party.name}${party.phone ? ` (${party.phone})` : ''}`
            : `حان موعد إرسال تذكير واتساب للعميل ${party.name}${modeLabel}`;

          dispatchSystemBarNotification(title, body, {
            kind: 'reminder',
            tag: `amh-cust-rem-${party.id}-${rem.id}`,
            navTarget: 'collections',
            actionKind: 'open_collections',
            requireInteraction: true,
            vibrate: [250, 120, 250, 120, 300],
            partyId: party.id,
            partyPhone: party.phone,
            reminderId: rem.id,
            reminderKind: rem.kind,
          });
        }
      }
      updates.push({ partyId: party.id, customReminders: nextList, fired: firedItems });
    }
  }

  return updates;
}
