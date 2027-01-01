import {
  CASHBOX_LABELS,
  CashboxType,
  CurrencyCode,
  formatMoney,
  WorkspaceSettings,
} from '../types/amh';
import { sendGroupBotBriefing } from './whatsappBackgroundClient';

export type MirrorOperationAction = 'create' | 'update' | 'delete';

export interface MirrorOperationPayload {
  action: MirrorOperationAction;
  /** Arabic title of operation, e.g. 'فاتورة مبيعات' | 'سند قبض' | 'بطاقة صيانة' | 'عقد تقسيط' */
  operationLabel: string;
  docRef: string;
  date?: string;
  partyName?: string;
  partyPhone?: string;
  amount?: number;
  currency?: CurrencyCode;
  paidAmount?: number;
  remainingAmount?: number;
  cashbox?: CashboxType | string;
  details?: string;
  recordedBy?: string;
  /** Indicates whether a copy was also queued/sent to the customer/account phone */
  sentToParty?: boolean;
}

export interface GroupMirrorLogItem {
  id: string;
  at: string;
  clockTime: string;
  action: MirrorOperationAction;
  operationLabel: string;
  docRef: string;
  partyName?: string;
  amountText?: string;
  ok: boolean;
  error?: string;
}

const RECENT_MIRROR_STORAGE_KEY = 'amh_group_mirror_log_v1';
const DEDUP_WINDOW_MS = 6500;
const recentFingerprints = new Map<string, number>();

function formatNowClockArabic(): { dateStr: string; timeStr: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const h24 = now.getHours();
  const min = String(now.getMinutes()).padStart(2, '0');
  const period = h24 >= 12 ? 'م' : 'ص';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    dateStr: `${y}-${m}-${d}`,
    timeStr: `${String(h12).padStart(2, '0')}:${min} ${period}`,
  };
}

function appendMirrorLog(entry: GroupMirrorLogItem): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(RECENT_MIRROR_STORAGE_KEY);
    const prev: GroupMirrorLogItem[] = raw ? JSON.parse(raw) : [];
    const next = [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 40);
    window.localStorage.setItem(RECENT_MIRROR_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota issues
  }
}

export function getRecentGroupMirrorLogs(): GroupMirrorLogItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_MIRROR_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function pruneFingerprints(nowMs: number): void {
  for (const [key, ts] of recentFingerprints.entries()) {
    if (nowMs - ts > DEDUP_WINDOW_MS * 2) {
      recentFingerprints.delete(key);
    }
  }
}

function resolveCashboxLabel(cashbox?: CashboxType | string): string {
  if (!cashbox) return '';
  return (CASHBOX_LABELS as Record<string, string>)[cashbox] || String(cashbox);
}

/**
 * Automatically broadcasts a structured, timestamped copy of EVERY system operation
 * (invoice, voucher, repair, installment, transfer, expense, shift close, etc.)
 * to the configured System WhatsApp Group in the background — without ever blocking UI saves.
 */
export function mirrorOperationToSystemGroup(
  settings: WorkspaceSettings,
  payload: MirrorOperationPayload
): void {
  if (settings.autoMirrorOperationsToGroup === false) return;

  const nowMs = Date.now();
  pruneFingerprints(nowMs);
  const fingerprint = `${payload.action}|${payload.operationLabel}|${payload.docRef}|${payload.partyName || ''}|${Math.round(
    (payload.amount || 0) * 100
  )}|${(payload.details || '').slice(0, 60)}`;
  const prevAt = recentFingerprints.get(fingerprint);
  if (prevAt && nowMs - prevAt < DEDUP_WINDOW_MS) {
    return;
  }
  recentFingerprints.set(fingerprint, nowMs);

  const { dateStr, timeStr } = formatNowClockArabic();
  const actionIcon =
    payload.action === 'create' ? '🆕' : payload.action === 'update' ? '✏️' : '🗑️';

  const cur: CurrencyCode = payload.currency || settings.baseCurrency || 'YER';
  const amountText =
    typeof payload.amount === 'number' && Number.isFinite(payload.amount)
      ? formatMoney(payload.amount, cur)
      : '';
  const cbLabel = resolveCashboxLabel(payload.cashbox);

  const lines: string[] = [
    `${actionIcon} *${payload.operationLabel}* #${payload.docRef || '—'} | ${settings.companyName || 'AMH'}`,
    ...(payload.partyName
      ? [`الطرف: *${payload.partyName}*${payload.partyPhone ? ` (${payload.partyPhone})` : ''}`]
      : []),
    ...(amountText
      ? [
          `المبلغ: *${amountText}*${
            typeof payload.paidAmount === 'number' &&
            typeof payload.remainingAmount === 'number' &&
            (payload.paidAmount > 0 || payload.remainingAmount > 0)
              ? ` | مدفوع: ${formatMoney(payload.paidAmount, cur)} | متبقي: ${formatMoney(
                  payload.remainingAmount,
                  cur
                )}`
              : ''
          }`,
        ]
      : []),
    [
      cbLabel ? `الصندوق: ${cbLabel}` : '',
      payload.recordedBy || 'المدير',
      `${payload.date || dateStr} ${timeStr}`,
    ]
      .filter(Boolean)
      .join(' | '),
    ...(payload.details ? [payload.details.slice(0, 140)] : []),
  ];

  const message = lines.join('\n');
  const dispatchMirror = () => {
    void sendGroupBotBriefing(message, 'system')
      .then((res) => {
        appendMirrorLog({
          id: `gm-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          at: new Date(nowMs).toISOString(),
          clockTime: timeStr,
          action: payload.action,
          operationLabel: payload.operationLabel,
          docRef: payload.docRef,
          partyName: payload.partyName,
          amountText: amountText || undefined,
          ok: Boolean(res?.ok),
          error: res?.ok ? undefined : res?.error,
        });
      })
      .catch(() => {
        // Never disturb user flow if group is not linked or offline
      });
  };

  // Let the customer's direct WhatsApp message (and invoice image generation) dispatch first so group mirroring never races it
  const delayMs = payload.sentToParty || payload.partyPhone ? 3800 : 250;
  if (typeof window !== 'undefined') {
    window.setTimeout(dispatchMirror, delayMs);
  } else {
    dispatchMirror();
  }
}
