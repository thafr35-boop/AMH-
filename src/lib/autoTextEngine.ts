import {
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  Invoice,
  Party,
  realTodayISO,
  todayISO,
  triggerSafeBrowserDownload,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import { CurrencyBalanceSummary } from './multiCurrencyStatement';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  cleanPhoneForSave,
  COLLECTION_WALLET_NUMBER,
  computePartyDebtAging,
  formatArabicDaysDuration,
  normalizeWhatsAppPhone,
} from './whatsapp';
import { isPhoneDevice } from './appMode';
import { suppressBeforeUnloadTemporarily } from './navigationSafety';

export type AutoTextChannel =
  | 'sms'
  | 'whatsapp'
  | 'whatsapp_business'
  | 'both'
  | 'call_reminder';

export type AutoTextSimSlot = 'default' | 'sim1' | 'sim2';

export type AutoTextRepeatMode =
  | 'once'
  | 'hourly'
  | 'daily'
  | 'weekly_days'
  | 'weekly'
  | 'monthly_days'
  | 'monthly'
  | 'custom_days';

export type AutoTextTaskStatus = 'pending' | 'running' | 'completed' | 'paused' | 'failed';

export interface AutoTextRecipient {
  id: string;
  partyId?: string;
  name: string;
  phone: string;
  customBalanceText?: string;
}

export interface AutoTextAccessibilitySettings {
  /** Enable Accessibility automation mode for hands-free WhatsApp sending */
  accessibilityEnabled: boolean;
  /** Wake & unlock screen automatically when a scheduled AutoText task fires */
  wakeAndUnlockScreen: boolean;
  /** Prompt Android lock screen PIN/biometric if device is locked when AutoText fires */
  requestPinWhenLocked: boolean;
  /** Optional local-only numeric PIN for hands-free unlock via Accessibility Service (never synced to cloud) */
  screenUnlockPin: string;
  /** Automatically open WhatsApp, populate message, and trigger send button via Accessibility */
  whatsappAutoClickSend: boolean;
  /** Default send mode: automatic without approval OR ask for approval before sending */
  defaultApprovalMode: 'auto' | 'ask';
  /** Automatically save detailed delivery reports for every sent/failed message */
  saveDeliveryReports: boolean;
  /** Preferred WhatsApp package on Android */
  preferredWhatsAppApp: 'whatsapp' | 'whatsapp_business';
  /** Automatically route scheduled SMS messages via connected Background WhatsApp when native SIM SMS bridge is unavailable */
  smsFallbackToBackgroundWa?: boolean;
}

export const DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS: AutoTextAccessibilitySettings = {
  accessibilityEnabled: true,
  wakeAndUnlockScreen: true,
  requestPinWhenLocked: true,
  screenUnlockPin: '',
  whatsappAutoClickSend: true,
  defaultApprovalMode: 'ask',
  saveDeliveryReports: true,
  preferredWhatsAppApp: 'whatsapp',
  smsFallbackToBackgroundWa: false,
};

export interface AutoTextTask {
  id: string;
  title: string;
  channel: AutoTextChannel;
  simSlot: AutoTextSimSlot;
  messageTemplate: string;
  recipients: AutoTextRecipient[];
  /** ISO local datetime string YYYY-MM-DDTHH:MM */
  scheduledAt: string;
  repeatMode: AutoTextRepeatMode;
  /** 0=Sun .. 6=Sat when repeatMode === 'weekly_days' */
  repeatWeekDays: number[];
  /** 1..31 days of month when repeatMode === 'monthly_days' */
  repeatMonthDays?: number[];
  /** Interval in days when repeatMode === 'custom_days' */
  repeatEveryDays: number;
  /** Delay in seconds between sequential recipients */
  delaySec: number;
  /** Ask user for confirmation before auto-sending when time arrives (AutoText.apk feature) */
  askBeforeSending: boolean;
  /** Use Accessibility automation to open WhatsApp, type message & press send automatically */
  useAccessibilityAutoSend?: boolean;
  /** Wake & unlock device screen automatically when due */
  wakeAndUnlockScreen?: boolean;
  /** Dynamically refresh customer's latest unmixed balances at send time */
  useLiveBalance: boolean;
  /** Keep task active or paused */
  enabled: boolean;
  status: AutoTextTaskStatus;
  createdAt: string;
  lastRunAt?: string;
  sentCount: number;
  failedCount: number;
}

export interface AutoTextLogEntry {
  id: string;
  taskId?: string;
  taskTitle: string;
  partyId?: string;
  recipientName: string;
  phone: string;
  channel: AutoTextChannel;
  simSlot: AutoTextSimSlot;
  message: string;
  status: 'sent' | 'failed' | 'skipped';
  reason?: string;
  timestamp: string;
  deliveryMethod?: string;
  approvalMode?: 'auto_no_approval' | 'approved' | 'manual_immediate';
  accessibilityUsed?: boolean;
  screenUnlocked?: boolean;
  whatsappAutoClicked?: boolean;
}

export interface AutoTextTemplate {
  id: string;
  name: string;
  category: 'debt' | 'urgent' | 'installment' | 'statement' | 'thanks' | 'custom';
  body: string;
  builtIn?: boolean;
}

export const AUTOTEXT_CHANNEL_LABELS: Record<AutoTextChannel, string> = {
  sms: 'رسالة SMS (شريحة الهاتف)',
  whatsapp: 'واتساب (WhatsApp)',
  whatsapp_business: 'واتساب أعمال (WA Business)',
  both: 'SMS + واتساب معاً',
  call_reminder: 'تذكير اتصال هاتفي',
};

export const AUTOTEXT_SIM_LABELS: Record<AutoTextSimSlot, string> = {
  default: 'الشريحة الافتراضية',
  sim1: 'الشريحة 1 (SIM 1)',
  sim2: 'الشريحة 2 (SIM 2)',
};

export const AUTOTEXT_REPEAT_LABELS: Record<AutoTextRepeatMode, string> = {
  once: 'مرة واحدة فقط',
  hourly: 'كل ساعة',
  daily: 'يومياً',
  weekly_days: 'أيام محددة في الأسبوع',
  weekly: 'أسبوعياً',
  monthly_days: 'أيام محددة في الشهر (1-31)',
  monthly: 'شهرياً',
  custom_days: 'كل عدة أيام',
};

export const ARABIC_WEEKDAYS: Array<{ day: number; short: string; full: string }> = [
  { day: 6, short: 'سبت', full: 'السبت' },
  { day: 0, short: 'أحد', full: 'الأحد' },
  { day: 1, short: 'إثنين', full: 'الإثنين' },
  { day: 2, short: 'ثلاثاء', full: 'الثلاثاء' },
  { day: 3, short: 'أربعاء', full: 'الأربعاء' },
  { day: 4, short: 'خميس', full: 'الخميس' },
  { day: 5, short: 'جمعة', full: 'الجمعة' },
];

export const DEBT_REMINDER_NO_AMOUNT_TEMPLATE = `أخي *{{customerName}}*، نرجو مراجعة وتصفية حسابكم لدى *{{companyName}}* {{companyPhone}}
{{dueDateLine}}
{{noteLine}}`;

export const DEBT_REMINDER_WITH_AMOUNT_TEMPLATE = `أخي *{{customerName}}*، عليكم *{{balance}}*
نرجو السداد ({{companyName}} | تحويل: {{walletNumber}})
{{dueDateLine}}
{{noteLine}}`;

export const SINGLE_SMS_MAX_CHARS = 70;

export const DEFAULT_SIM_SMS_DEBT_TEMPLATE = `أخي {{customerName}} عليكم {{balance}} نرجو السداد-AMH`;
export const DEFAULT_SIM_SMS_NO_AMOUNT_TEMPLATE = `أخي {{customerName}} نرجو مراجعة حسابكم لدى AMH`;

/**
 * Resolves whether a reminder message for `party` should include monetary balances.
 * Priority: explicit override -> per-customer `debtReminderIncludeAmount` -> global `autoSchedule.whatsappIncludeAmount` -> true.
 */
export function resolveEffectiveIncludeAmount(
  party?: Pick<Party, 'debtReminderIncludeAmount'> | null,
  autoSchedule?: { whatsappIncludeAmount?: boolean } | null,
  explicitOverride?: boolean
): boolean {
  if (typeof explicitOverride === 'boolean') return explicitOverride;
  if (typeof party?.debtReminderIncludeAmount === 'boolean') return party.debtReminderIncludeAmount;
  if (typeof autoSchedule?.whatsappIncludeAmount === 'boolean') return autoSchedule.whatsappIncludeAmount;
  return true;
}

export function resolveDebtReminderTemplateForMode(
  includeAmount: boolean,
  forSms = false
): string {
  if (forSms) {
    return includeAmount ? DEFAULT_SIM_SMS_DEBT_TEMPLATE : DEFAULT_SIM_SMS_NO_AMOUNT_TEMPLATE;
  }
  return includeAmount ? DEBT_REMINDER_WITH_AMOUNT_TEMPLATE : DEBT_REMINDER_NO_AMOUNT_TEMPLATE;
}

const COMPACT_SMS_CURRENCY_SUFFIX: Record<CurrencyCode, string> = {
  YER: 'ر.ي',
  SAR: 'ر.س',
  USD: '$',
};

/**
 * Detects legacy multi-part SIM SMS templates so stored schedules/tasks automatically
 * upgrade to the new single-segment (<= 70 chars) SMS template.
 */
export function isLegacyLongSimSmsTemplate(template?: string | null): boolean {
  const clean = (template || '').trim();
  if (!clean) return true;
  if (
    clean.includes('لتستمر خدمتنا معكم') ||
    clean.includes('نهاية سنة وتصفية') ||
    clean.includes('جزاكم الله خير الجزاء') ||
    clean.includes('نأمل منكم التكرم بسداد') ||
    clean.length > 85
  ) {
    return true;
  }
  return false;
}

/**
 * Formats a currency amount compactly for SMS without trailing .00 or thousands commas
 * so it consumes minimal UCS-2 characters (e.g. 15000ر.ي, 250$, 500ر.س).
 */
export function formatCompactSmsMoney(amount: number, currency: CurrencyCode): string {
  const safe = Number.isFinite(amount) ? Math.abs(amount) : 0;
  const rounded = Math.round(safe * 100) / 100;
  const numStr = Number.isInteger(rounded) ? String(Math.round(rounded)) : String(rounded);
  const suffix = COMPACT_SMS_CURRENCY_SUFFIX[currency] || currency;
  return `${numStr}${suffix}`;
}

/**
 * Builds an unmixed multi-currency balance string optimized for a single 70-char SMS
 * (e.g. "15000ر.ي" or "15000ر.ي+200$"). Never mixes currencies together.
 */
export function formatCompactSmsUnmixedBalance(
  summaries: CurrencyBalanceSummary[] = [],
  party?: Party | null,
  baseCurrency: CurrencyCode = 'YER'
): string {
  const positive = summaries.filter((s) => s.closingBalance > 0.009);
  if (positive.length > 0) {
    return positive.map((s) => formatCompactSmsMoney(s.closingBalance, s.currency)).join('+');
  }
  const nonZero = summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
  if (nonZero.length > 0) {
    return nonZero.map((s) => formatCompactSmsMoney(Math.abs(s.closingBalance), s.currency)).join('+');
  }
  if (summaries.length === 0 && party && Math.abs(party.balance) > 0.009) {
    return formatCompactSmsMoney(Math.abs(party.balance), baseCurrency);
  }
  return formatCompactSmsMoney(0, baseCurrency);
}

/**
 * Shortens a customer name for single-segment SMS so long 4-part names don't push the SMS over 70 chars.
 */
export function compactCustomerNameForSms(name: string, maxChars = 15): string {
  const cleaned = (name || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'الكريم';
  if (cleaned.length <= maxChars) return cleaned;
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length >= 2) {
    const twoWords = `${parts[0]} ${parts[1]}`;
    if (twoWords.length <= maxChars + 2) return twoWords;
  }
  return parts[0].slice(0, maxChars);
}

/**
 * Strips WhatsApp markdown formatting (*bold*, _italic_, ~strike~) and compacts the text
 * so SIM SMS messages arrive as a single plain Arabic SMS (<= 70 chars) that deducts only 1 SMS from balance.
 */
export function stripWhatsAppFormattingForSms(
  text: string,
  maxChars: number = SINGLE_SMS_MAX_CHARS
): string {
  let clean = (text || '')
    // Strip any appended multi-currency breakdown footer
    .split('تفصيل الرصيد حسب كل عملة')[0]
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/~([^~\n]+)~/g, '$1')
    .replace(/[💱📌🔔✅✓•]/g, '')
    // Compact formatted numbers like "15,000.00 ر.ي" -> "15000ر.ي"
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/\.00(?=\s|$|[^\d])/g, '')
    .replace(/\s+(ر\.ي|ر\.س|\$)/g, '$1')
    .replace(/\s*\+\s*/g, '+')
    .trim();

  if (!clean) return '';

  // If the text already fits in a single SMS (<= 70 chars), collapse newlines to single spaces and return
  const singleLine = clean.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (singleLine.length <= maxChars) {
    return singleLine;
  }

  // If a full multi-line WhatsApp debt reminder was passed in, extract customer name & balance into 1 SMS
  const nameMatch =
    clean.match(/(?:السلام عليكم(?:\s+أخي الكريم)?|الأخ(?:\s+الكريم)?\s*\/?|أخي)\s+([^\n،,:]+)/) ||
    clean.match(/^([^\n،,:]{2,25})/);
  const balanceMatch =
    clean.match(
      /(?:المبلغ المتبقي عليكم|المتبقي إجمالي عليكم مبلغ|المبلغ المطلوب|إجمالي الرصيد المتبقي عليكم|الرصيد المستحق|المتبقي عليكم)\s*:?\s*([^\n]+)/
    ) || clean.match(/عليكم\s*:?\s*(\d[^\n]*?)(?:\s+نرجو|\n|$)/);

  if (balanceMatch) {
    const rawName = nameMatch ? nameMatch[1].replace(/[،,:]/g, '').trim() : '';
    const shortName = compactCustomerNameForSms(rawName || 'الكريم', 14);
    const shortBalance = balanceMatch[1]
      .replace(/\s+/g, '')
      .replace(/ريال\s*يمني/g, 'ر.ي')
      .replace(/ريال\s*سعودي/g, 'ر.س')
      .replace(/دولار(?:\s*أمريكي)?/g, '$')
      .slice(0, 26);

    let candidate = `أخي ${shortName} عليكم ${shortBalance} نرجو السداد-AMH`;
    if (candidate.length > maxChars) {
      const tighterName = compactCustomerNameForSms(shortName, Math.max(6, maxChars - (candidate.length - shortName.length)));
      candidate = `أخي ${tighterName} عليكم ${shortBalance} نرجو السداد-AMH`;
    }
    if (candidate.length > maxChars) {
      candidate = `أخي ${ compactCustomerNameForSms(shortName, 10) } عليكم ${shortBalance} نرجو السداد`;
    }
    return candidate.slice(0, maxChars).trim();
  }

  return singleLine.slice(0, maxChars).trim();
}

export const BUILTIN_AUTOTEXT_TEMPLATES: AutoTextTemplate[] = [
  {
    id: 'tpl_single_sms_short',
    name: '0. رسالة SMS قصيرة واحدة (تختصم رسالة واحدة فقط ≤ 70 حرف)',
    category: 'debt',
    builtIn: true,
    body: DEFAULT_SIM_SMS_DEBT_TEMPLATE,
  },
  {
    id: 'tpl_polite_debt',
    name: '1. تذكير وتحصيل ديون مع المبلغ المتبقي (الافتراضي)',
    category: 'debt',
    builtIn: true,
    body: DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
  },
  {
    id: 'tpl_debt_no_amount',
    name: '2. تذكير وتحصيل ديون بدون ذكر المبلغ',
    category: 'debt',
    builtIn: true,
    body: DEBT_REMINDER_NO_AMOUNT_TEMPLATE,
  },
  {
    id: 'tpl_urgent_no_amount',
    name: 'تذكير تحصيل عاجل (بدون ذكر المبلغ)',
    category: 'urgent',
    builtIn: true,
    body: `أخي *{{customerName}}*، نرجو مراجعة *{{companyName}}* اليوم لتسوية حسابكم {{companyPhone}}`,
  },
  {
    id: 'tpl_urgent_debt',
    name: 'تذكير عاجل ومؤكد للسداد (مع ذكر المبلغ)',
    category: 'urgent',
    builtIn: true,
    body: `أخي *{{customerName}}*، حان سداد *{{balance}}* لدى *{{companyName}}*. نرجو المبادرة اليوم {{companyPhone}}`,
  },
  {
    id: 'tpl_installment',
    name: 'تذكير موعد قسط / دفعة متفق عليها',
    category: 'installment',
    builtIn: true,
    body: `أخي *{{customerName}}*، تذكير بدفعة ({{today}}) — المتبقي *{{balance}}* | *{{companyName}}* {{companyPhone}}`,
  },
  {
    id: 'tpl_weekly_summary',
    name: 'ملخص رصيد أسبوعي مفصّل بالعملات',
    category: 'statement',
    builtIn: true,
    body: `أخي *{{customerName}}*، رصيدكم ({{today}}): يمني {{yerBalance}} | سعودي {{sarBalance}} | دولار {{usdBalance}} — *{{companyName}}*`,
  },
  {
    id: 'tpl_thanks_payment',
    name: 'رسالة شكر بعد التحصيل والسداد',
    category: 'thanks',
    builtIn: true,
    body: `أخي *{{customerName}}*، شكراً لتعاملكم والتزامكم معنا — *{{companyName}}* {{companyPhone}}`,
  },
];

export const AUTOTEXT_VARIABLE_CHIPS: Array<{ token: string; label: string }> = [
  { token: '{{customerName}}', label: 'اسم العميل' },
  { token: '{{balance}}', label: 'الرصيد المستحق (كل العملات)' },
  { token: '{{lastInvoiceLine}}', label: 'أيام آخر فاتورة' },
  { token: '{{paymentDelayLine}}', label: 'مدة تأخر السداد' },
  { token: '{{yerBalance}}', label: 'رصيد اليمني' },
  { token: '{{sarBalance}}', label: 'رصيد السعودي' },
  { token: '{{usdBalance}}', label: 'رصيد الدولار' },
  { token: '{{companyName}}', label: 'اسم المحل' },
  { token: '{{companyPhone}}', label: 'هاتف المحل' },
  { token: '{{dueDateLine}}', label: 'تاريخ المتابعة' },
  { token: '{{noteLine}}', label: 'ملاحظة العميل' },
  { token: '{{today}}', label: 'تاريخ اليوم' },
];

const TASKS_STORAGE_KEY = 'amh_autotext_tasks_v2';
const LOGS_STORAGE_KEY = 'amh_autotext_logs_v2';
const TEMPLATES_STORAGE_KEY = 'amh_autotext_templates_v2';
const ACCESSIBILITY_STORAGE_KEY = 'amh_autotext_accessibility_v1';

export function formatLocalDateTimeInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

export function formatLocalDateTimeStamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

export function formatLocalMinuteStamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function extractLocalDateKey(rawTimestamp?: string | null): string {
  const raw = String(rawTimestamp || '').trim();
  if (!raw) return '';
  if (raw.includes('T') || raw.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

export function formatHumanDateTime(isoLocal: string): string {
  if (!isoLocal) return '—';
  const d = new Date(isoLocal);
  if (Number.isNaN(d.getTime())) return isoLocal.replace('T', ' ');
  const datePart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  const hours24 = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, '0');
  const period = hours24 >= 12 ? 'م' : 'ص';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${datePart} · ${hours12}:${mins} ${period}`;
}

export function formatCountdownUntil(isoLocal: string, nowMs: number = Date.now()): string {
  const target = new Date(isoLocal).getTime();
  if (Number.isNaN(target)) return 'غير محدد';
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return 'حان موعد الإرسال الآن!';
  if (diffSec < 60) return `خلال ${diffSec} ثانية`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `خلال ${mins} دقيقة`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `خلال ${hours} س و ${remMins} د` : `خلال ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `خلال ${days} يوم و ${remHours} س` : `خلال ${days} يوم`;
}

export function isFridayLocal(date: Date = new Date()): boolean {
  return date.getDay() === 5;
}

function advancePastFriday(d: Date): Date {
  if (d.getDay() === 5) {
    d.setDate(d.getDate() + 1);
  }
  return d;
}

/**
 * Computes the next scheduled local datetime (YYYY-MM-DDTHH:MM) for repeating AutoText tasks.
 * Automatically skips Friday (day 5) so automatic reminders pause on Friday and resume Saturday.
 * Returns null if repeatMode === 'once'.
 */
export function computeNextAutoTextRun(
  task: Pick<
    AutoTextTask,
    'scheduledAt' | 'repeatMode' | 'repeatWeekDays' | 'repeatMonthDays' | 'repeatEveryDays'
  >,
  referenceDate: Date = new Date()
): string | null {
  if (task.repeatMode === 'once') return null;

  const base = new Date(task.scheduledAt);
  const next = Number.isNaN(base.getTime()) ? new Date(referenceDate) : new Date(base);

  const ensureFuture = (stepFn: (d: Date) => void, skipFriday = true) => {
    let guard = 0;
    do {
      stepFn(next);
      if (skipFriday && next.getDay() === 5) {
        next.setDate(next.getDate() + 1);
      }
      guard += 1;
    } while ((next.getTime() <= referenceDate.getTime() || (skipFriday && next.getDay() === 5)) && guard < 400);
  };

  if (task.repeatMode === 'hourly') {
    ensureFuture((d) => d.setHours(d.getHours() + 1), true);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  if (task.repeatMode === 'daily') {
    ensureFuture((d) => d.setDate(d.getDate() + 1), true);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  if (task.repeatMode === 'weekly') {
    ensureFuture((d) => d.setDate(d.getDate() + 7), true);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  if (task.repeatMode === 'monthly') {
    ensureFuture((d) => d.setMonth(d.getMonth() + 1), true);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  if (task.repeatMode === 'custom_days') {
    const step = Math.max(1, Math.min(365, Number(task.repeatEveryDays) || 2));
    ensureFuture((d) => d.setDate(d.getDate() + step), true);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  if (task.repeatMode === 'weekly_days') {
    const days = (task.repeatWeekDays || []).filter((d) => d >= 0 && d <= 6 && d !== 5);
    if (days.length === 0) {
      ensureFuture((d) => d.setDate(d.getDate() + 1), true);
      return formatLocalDateTimeInput(advancePastFriday(next));
    }
    let guard = 0;
    do {
      next.setDate(next.getDate() + 1);
      guard += 1;
    } while ((!days.includes(next.getDay()) || next.getTime() <= referenceDate.getTime()) && guard < 400);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  if (task.repeatMode === 'monthly_days') {
    const monthDays = Array.from(
      new Set((task.repeatMonthDays || []).filter((d) => d >= 1 && d <= 31))
    ).sort((a, b) => a - b);
    if (monthDays.length === 0) {
      ensureFuture((d) => d.setMonth(d.getMonth() + 1), true);
      return formatLocalDateTimeInput(advancePastFriday(next));
    }
    const targetHours = next.getHours();
    const targetMins = next.getMinutes();
    const probe = new Date(referenceDate);
    probe.setSeconds(0, 0);
    for (let guard = 0; guard < 400; guard += 1) {
      const candidate = new Date(
        probe.getFullYear(),
        probe.getMonth(),
        probe.getDate(),
        targetHours,
        targetMins,
        0,
        0
      );
      if (
        monthDays.includes(candidate.getDate()) &&
        candidate.getDay() !== 5 &&
        candidate.getTime() > referenceDate.getTime()
      ) {
        return formatLocalDateTimeInput(candidate);
      }
      probe.setDate(probe.getDate() + 1);
    }
    ensureFuture((d) => d.setMonth(d.getMonth() + 1), true);
    return formatLocalDateTimeInput(advancePastFriday(next));
  }

  return null;
}

/**
 * Renders an AutoText message with strictly UNMIXED multi-currency balances (YER / SAR / USD).
 * Never combines different currencies into a single misleading converted number.
 */
export function renderUnmixedAutoTextMessage(
  template: string,
  recipient: {
    name: string;
    party?: Party | null;
    summaries?: CurrencyBalanceSummary[];
    customBalanceText?: string;
    invoices?: Invoice[];
    vouchers?: Voucher[];
  },
  settings: WorkspaceSettings,
  options?: { forSms?: boolean; includeAmount?: boolean }
): string {
  const summaries = recipient.summaries || [];
  const effectiveIncludeAmount = resolveEffectiveIncludeAmount(
    recipient.party,
    settings.autoSchedule,
    options?.includeAmount
  );
  const isSmsCompact =
    Boolean(options?.forSms) ||
    (typeof template === 'string' &&
      (template.trim() === DEFAULT_SIM_SMS_DEBT_TEMPLATE ||
        template.trim() === DEFAULT_SIM_SMS_NO_AMOUNT_TEMPLATE));

  const getByCur = (cur: CurrencyCode): number => {
    const found = summaries.find((s) => s.currency === cur);
    return found ? found.closingBalance : 0;
  };

  const positiveSummaries = summaries.filter((s) => s.closingBalance > 0.009);

  let balanceText = recipient.customBalanceText?.trim() || '';
  if (!balanceText) {
    if (isSmsCompact) {
      balanceText = formatCompactSmsUnmixedBalance(
        summaries,
        recipient.party,
        settings.baseCurrency
      );
    } else if (positiveSummaries.length > 0) {
      balanceText = positiveSummaries
        .map((s) => formatMoney(s.closingBalance, s.currency))
        .join(' + ');
    } else {
      const nonZero = summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
      if (nonZero.length > 0) {
        balanceText = nonZero
          .map(
            (s) =>
              `${formatMoney(Math.abs(s.closingBalance), s.currency)} (${
                s.closingBalance > 0 ? 'عليه' : 'له'
              })`
          )
          .join(' + ');
      } else if (summaries.length === 0 && recipient.party && recipient.party.balance > 0.009) {
        balanceText = formatMoney(recipient.party.balance, settings.baseCurrency);
      } else {
        balanceText = formatMoney(0, settings.baseCurrency);
      }
    }
  } else if (isSmsCompact) {
    balanceText = balanceText
      .replace(/(\d),(\d{3})/g, '$1$2')
      .replace(/\.00(?=\s|$|[^\d])/g, '')
      .replace(/\s+(ر\.ي|ر\.س|\$)/g, '$1')
      .replace(/\s*\+\s*/g, '+');
  }

  const yerVal = getByCur('YER');
  const sarVal = getByCur('SAR');
  const usdVal = getByCur('USD');
  const aging = computePartyDebtAging(recipient.party, recipient.invoices, recipient.vouchers);

  const rawCustomerName = recipient.name || recipient.party?.name || 'عميلنا الكريم';
  const customerNameForVars = isSmsCompact
    ? compactCustomerNameForSms(rawCustomerName, 14)
    : rawCustomerName;

  const vars: Record<string, string> = {
    customerName: customerNameForVars,
    balance: effectiveIncludeAmount ? balanceText : '',
    grandTotal: effectiveIncludeAmount ? balanceText : '',
    totalRemainingOnCustomer: effectiveIncludeAmount ? balanceText : '',
    lastInvoiceDate: aging.lastInvoiceDate || '',
    lastInvoiceDays:
      aging.daysSinceLastInvoice !== null ? formatArabicDaysDuration(aging.daysSinceLastInvoice) : '',
    lastInvoiceLine: aging.lastInvoiceLine,
    paymentDelayDays:
      aging.paymentDelayDays !== null ? formatArabicDaysDuration(aging.paymentDelayDays) : '',
    paymentDelayLine: aging.paymentDelayLine,
    walletNumber: COLLECTION_WALLET_NUMBER,
    yerBalance: effectiveIncludeAmount
      ? isSmsCompact
        ? formatCompactSmsMoney(yerVal, 'YER')
        : formatMoney(yerVal, 'YER')
      : '',
    sarBalance: effectiveIncludeAmount
      ? isSmsCompact
        ? formatCompactSmsMoney(sarVal, 'SAR')
        : formatMoney(sarVal, 'SAR')
      : '',
    usdBalance: effectiveIncludeAmount
      ? isSmsCompact
        ? formatCompactSmsMoney(usdVal, 'USD')
        : formatMoney(usdVal, 'USD')
      : '',
    companyName: settings.companyName || 'AMH',
    companyPhone: settings.companyPhone || '',
    dueDate: recipient.party?.nextReminderDate || '',
    dueDateLine: recipient.party?.nextReminderDate
      ? `موعد السداد: ${recipient.party.nextReminderDate}`
      : '',
    note: recipient.party?.debtReminderNote || '',
    noteLine: recipient.party?.debtReminderNote
      ? `ملاحظة: ${recipient.party.debtReminderNote}`
      : '',
    today: realTodayISO(),
  };

  const hasAmountPlaceholder = (t: string) =>
    /\{\{(balance|grandTotal|totalRemainingOnCustomer|yerBalance|sarBalance|usdBalance)\}\}/.test(t);

  const rawTemplate = template || '';
  const activeTemplate = isSmsCompact
    ? !effectiveIncludeAmount
      ? rawTemplate && !hasAmountPlaceholder(rawTemplate)
        ? rawTemplate
        : DEFAULT_SIM_SMS_NO_AMOUNT_TEMPLATE
      : isLegacyLongSimSmsTemplate(rawTemplate)
      ? DEFAULT_SIM_SMS_DEBT_TEMPLATE
      : rawTemplate || DEFAULT_SIM_SMS_DEBT_TEMPLATE
    : !effectiveIncludeAmount
    ? rawTemplate && !hasAmountPlaceholder(rawTemplate)
      ? rawTemplate
      : DEBT_REMINDER_NO_AMOUNT_TEMPLATE
    : rawTemplate || DEBT_REMINDER_WITH_AMOUNT_TEMPLATE;

  const filled = activeTemplate.replace(
    /\{\{(\w+)\}\}/g,
    (_, key: string) => vars[key] ?? ''
  );

  let cleaned = filled
    .split('\n')
    .filter((line, idx, arr) => {
      if (line.trim() !== '') return true;
      const prev = idx > 0 ? arr[idx - 1].trim() : '';
      return prev !== '';
    })
    .join('\n')
    .trim();

  if (isSmsCompact) {
    return stripWhatsAppFormattingForSms(cleaned, SINGLE_SMS_MAX_CHARS);
  }

  // If the customer has multiple positive currencies and template didn't list individual currencies,
  // append a crisp itemized breakdown without mixing them (for WhatsApp only, and only when includeAmount is true).
  const safeTemplate = String(activeTemplate || '');
  if (
    effectiveIncludeAmount &&
    positiveSummaries.length > 1 &&
    !safeTemplate.includes('{{yerBalance}}') &&
    !safeTemplate.includes('{{sarBalance}}') &&
    !safeTemplate.includes('{{usdBalance}}')
  ) {
    const parts = positiveSummaries
      .map((s) => `${CURRENCY_NAMES[s.currency]}: ${formatMoney(s.closingBalance, s.currency)}`)
      .join(' | ');
    cleaned = `${cleaned}\nتفصيل: ${parts}`;
  }

  return cleaned;
}

/**
 * Builds a guaranteed single-segment (<= 70 chars) Arabic SMS reminder for a customer
 * so that telecom carriers deduct only 1 SMS from the SIM card balance.
 */
export function buildSingleSegmentCustomerSms(
  party: Party,
  summaries: CurrencyBalanceSummary[],
  settings: WorkspaceSettings,
  customTemplate?: string,
  includeAmount?: boolean
): string {
  const effectiveInclude = resolveEffectiveIncludeAmount(
    party,
    settings.autoSchedule,
    includeAmount
  );
  return renderUnmixedAutoTextMessage(
    customTemplate || resolveDebtReminderTemplateForMode(effectiveInclude, true),
    {
      name: party.name,
      party,
      summaries,
    },
    settings,
    { forSms: true, includeAmount: effectiveInclude }
  );
}

export interface AmhNativeSmsBridge {
  isReady?: () => boolean;
  requestSmsPermission?: () => boolean;
  getActiveSimsJson?: () => string;
  sendSms?: (phone: string, message: string) => boolean | string;
  sendSmsWithSim?: (phone: string, message: string, simSlot: number) => boolean | string;
}

export interface DetectedSimCard {
  slot: number;
  subId: number;
  name: string;
}

export function getDetectedAndroidSims(): DetectedSimCard[] {
  const bridge = getNativeAndroidSmsBridge();
  if (!bridge || typeof bridge.getActiveSimsJson !== 'function') return [];
  try {
    const raw = bridge.getActiveSimsJson();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export interface AmhNativeAccessibilityBridge {
  isAccessibilityEnabled?: () => boolean;
  openAccessibilitySettings?: () => void;
  isDeviceLocked?: () => boolean;
  requestPinUnlock?: () => boolean;
  wakeAndUnlockScreen?: (unlockPin?: string, requestPinPrompt?: boolean) => boolean;
  sendWhatsAppAuto?: (
    phone: string,
    message: string,
    packageName: string,
    wakeUnlock: boolean,
    autoClickSend: boolean,
    unlockPin?: string,
    requestPinPrompt?: boolean
  ) => boolean | string;
}

export function getNativeAndroidSmsBridge(): AmhNativeSmsBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { AMHNativeSms?: AmhNativeSmsBridge };
  if (w.AMHNativeSms && typeof w.AMHNativeSms.sendSms === 'function') {
    return w.AMHNativeSms;
  }
  return null;
}

export function getNativeAndroidAccessibilityBridge(): AmhNativeAccessibilityBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { AMHNativeAccessibility?: AmhNativeAccessibilityBridge };
  if (w.AMHNativeAccessibility) {
    return w.AMHNativeAccessibility;
  }
  return null;
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

/**
 * Opens Android's Accessibility Settings screen directly when running on Android,
 * or invokes the native bridge method if embedded inside the Android APK.
 */
export function openAndroidAccessibilitySettings(): boolean {
  const bridge = getNativeAndroidAccessibilityBridge();
  if (bridge && typeof bridge.openAccessibilitySettings === 'function') {
    try {
      bridge.openAccessibilitySettings();
      return true;
    } catch {
      // fall through to intent URI
    }
  }
  if (isAndroidDevice()) {
    triggerHiddenLink(
      'intent:#Intent;action=android.settings.ACCESSIBILITY_SETTINGS;end',
      false
    );
    return true;
  }
  return false;
}

export function isValidAutoTextPhone(rawPhone?: string, countryCode = '967'): boolean {
  const normalized = normalizeWhatsAppPhone(rawPhone, countryCode);
  return normalized.length >= 9;
}

function triggerHiddenLink(href: string, newTab = false): void {
  suppressBeforeUnloadTemporarily(3000);
  const link = document.createElement('a');
  link.href = href;
  if (newTab) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export interface AutoTextDispatchResult {
  ok: boolean;
  phone: string;
  method: string;
  reason?: string;
  accessibilityUsed?: boolean;
  screenUnlocked?: boolean;
  whatsappAutoClicked?: boolean;
  sentSmsNatively?: boolean;
  needsManualSmsTap?: boolean;
  smsUrl?: string;
}

/**
 * Dispatches a single AutoText message cleanly across SMS (Native Dual-SIM bridge or sms: URI),
 * WhatsApp, WhatsApp Business, Both, or Phone Call Reminder — with Accessibility Service &
 * Screen Wake/Unlock automation support.
 */
export function dispatchAutoTextMessage(params: {
  phone: string;
  message: string;
  channel: AutoTextChannel;
  simSlot: AutoTextSimSlot;
  countryCode: string;
  /** True when fired by a background timer (no direct user click gesture) */
  automated?: boolean;
  accessibilityOptions?: {
    accessibilityEnabled: boolean;
    wakeAndUnlockScreen: boolean;
    whatsappAutoClickSend: boolean;
    requestPinWhenLocked?: boolean;
    screenUnlockPin?: string;
  };
}): AutoTextDispatchResult {
  const { phone, message, channel, simSlot, countryCode, automated = false, accessibilityOptions } =
    params;
  const normalized = normalizeWhatsAppPhone(phone, countryCode);
  const cleanedPhone = cleanPhoneForSave(phone, countryCode) || String(phone || '').trim();

  if (!normalized || normalized.length < 9) {
    return {
      ok: false,
      phone: cleanedPhone || 'بدون رقم',
      method: 'failed',
      reason: 'رقم الهاتف غير صالح أو غير مسجل للعميل',
    };
  }

  const internationalPhone = `+${normalized}`;
  const bridge = getNativeAndroidSmsBridge();
  const accBridge = getNativeAndroidAccessibilityBridge();
  const simIndex = simSlot === 'sim1' ? 0 : simSlot === 'sim2' ? 1 : -1;

  const wantsAcc = Boolean(accessibilityOptions?.accessibilityEnabled);
  const wantsWake = Boolean(accessibilityOptions?.wakeAndUnlockScreen);
  const wantsAutoClick = Boolean(accessibilityOptions?.whatsappAutoClickSend);
  const wantsPinPrompt = accessibilityOptions?.requestPinWhenLocked ?? true;
  const unlockPin = (accessibilityOptions?.screenUnlockPin || '').replace(/\D/g, '').slice(0, 12);

  let screenUnlocked = false;
  if (wantsWake && accBridge && typeof accBridge.wakeAndUnlockScreen === 'function') {
    try {
      screenUnlocked = Boolean(accBridge.wakeAndUnlockScreen(unlockPin, wantsPinPrompt));
    } catch {
      screenUnlocked = false;
    }
  } else if (wantsWake) {
    screenUnlocked = true; // Screen Wake Lock kept active in foreground
  }

  if (channel === 'call_reminder') {
    triggerHiddenLink(`tel:${internationalPhone}`, false);
    return {
      ok: true,
      phone: internationalPhone,
      method: 'تم فتح الاتصال المباشر بالعميل ☎️',
      screenUnlocked,
    };
  }

  let methodLabel = '';
  let accessibilityUsed = false;
  let whatsappAutoClicked = false;
  let sentSmsNatively = false;
  let needsManualSmsTap = false;
  let smsUrlForTap: string | undefined;

  if (channel === 'sms' && !isPhoneDevice() && !bridge) {
    return {
      ok: false,
      phone: internationalPhone,
      method: 'blocked_sms_desktop',
      reason: 'إرسال الرسائل النصية SMS متاح عبر الهاتف فقط.',
      screenUnlocked,
    };
  }

  if ((channel === 'sms' || channel === 'both') && (isPhoneDevice() || Boolean(bridge))) {
    const cleanSmsText = stripWhatsAppFormattingForSms(message);
    if (bridge) {
      const hasPerm = typeof bridge.isReady === 'function' ? Boolean(bridge.isReady()) : true;
      if (!hasPerm) {
        try {
          bridge.requestSmsPermission?.();
        } catch {
          // ignore
        }
        if (channel === 'sms') {
          return {
            ok: false,
            phone: internationalPhone,
            method: 'sim_permission_required',
            reason:
              'يرجى الموافقة على صلاحية إرسال الرسائل SMS من شريحة الهاتف في النافذة المنبثقة ثم اضغط استئناف.',
            screenUnlocked,
            sentSmsNatively: false,
          };
        }
      } else {
        try {
          if (simIndex >= 0 && typeof bridge.sendSmsWithSim === 'function') {
            const res = bridge.sendSmsWithSim(internationalPhone, cleanSmsText, simIndex);
            sentSmsNatively = res === true || res === 'true' || res === 'ok';
            if (sentSmsNatively) {
              methodLabel = `SMS مباشر عبر ${AUTOTEXT_SIM_LABELS[simSlot]} ✓`;
            }
          } else if (typeof bridge.sendSms === 'function') {
            const res = bridge.sendSms(internationalPhone, cleanSmsText);
            sentSmsNatively = res === true || res === 'true' || res === 'ok';
            if (sentSmsNatively) {
              methodLabel = 'SMS مباشر تلقائي عبر شريحة الهاتف ✓';
            }
          }
        } catch {
          sentSmsNatively = false;
        }
      }
    }

    if (!sentSmsNatively) {
      const smsUrl = buildSmsUrl(internationalPhone, cleanSmsText, countryCode);
      smsUrlForTap = smsUrl;
      if (automated) {
        // Modern mobile browsers block non-gesture sms: links fired from timers.
        // Surface an interactive 1-tap SIM SMS action item instead of falsely claiming sent or rerouting to WhatsApp.
        needsManualSmsTap = true;
        if (channel === 'sms') {
          return {
            ok: false,
            phone: internationalPhone,
            method: 'queued_sms_tap',
            reason:
              'متصفح الهاتف يتطلب ضغطة واحدة لفتح تطبيق الرسائل SMS — أُضيفت الرسالة لشريط رسائل الشريحة بالأسفل (وللإرسال الصامت التلقائي من الشريحة استخدم تطبيق الأندرويد المثبّت APK).',
            screenUnlocked,
            sentSmsNatively: false,
            needsManualSmsTap: true,
            smsUrl,
          };
        }
        methodLabel = 'SMS جاهز في شريط الشريحة بضغطة واحدة';
      } else {
        triggerHiddenLink(smsUrl, false);
        methodLabel = 'تجهيز وإرسال رسالة SMS عبر تطبيق الهاتف';
      }
    }
  }

  if (channel === 'whatsapp' || channel === 'whatsapp_business' || channel === 'both') {
    const waPkg = channel === 'whatsapp_business' ? 'com.whatsapp.w4b' : 'com.whatsapp';
    let sentViaAccessibility = false;

    if (wantsAcc && accBridge && typeof accBridge.sendWhatsAppAuto === 'function') {
      try {
        const res = accBridge.sendWhatsAppAuto(
          internationalPhone,
          message,
          waPkg,
          wantsWake,
          wantsAutoClick,
          unlockPin,
          wantsPinPrompt
        );
        sentViaAccessibility = res === true || res === 'true' || res === 'ok';
        if (sentViaAccessibility) {
          accessibilityUsed = true;
          whatsappAutoClicked = wantsAutoClick;
          methodLabel =
            channel === 'both'
              ? `${methodLabel} + إرسال تلقائي عبر إمكانية الوصول (واتساب) ✓`
              : `تم فتح ${
                  channel === 'whatsapp_business' ? 'واتساب أعمال' : 'واتساب'
                } وكتابة الرسالة والضغط على الإرسال تلقائياً (إمكانية الوصول) ✓`;
        }
      } catch {
        sentViaAccessibility = false;
      }
    }

    if (!sentViaAccessibility) {
      const waUrl = buildWhatsAppUrl(
        internationalPhone,
        message,
        countryCode,
        channel === 'whatsapp_business' ? 'whatsapp_business' : 'whatsapp'
      );

      // Always navigate in-place via native whatsapp:// or intent:// scheme so Chrome never opens a web tab
      triggerHiddenLink(waUrl, false);
      accessibilityUsed = wantsAcc;
      methodLabel =
        channel === 'both'
          ? `${methodLabel} + فتح تطبيق واتساب المثبّت بالرسالة جاهزة`
          : channel === 'whatsapp_business'
          ? wantsAcc
            ? 'فتح تطبيق واتساب أعمال المثبّت بالرسالة جاهزة (إمكانية الوصول)'
            : 'تم فتح تطبيق واتساب أعمال المثبّت بالرسالة جاهزة'
          : wantsAcc
          ? 'فتح تطبيق واتساب المثبّت بالرسالة جاهزة (إمكانية الوصول)'
          : 'تم فتح تطبيق واتساب المثبّت بالرسالة جاهزة';
    }
  }

  return {
    ok: true,
    phone: internationalPhone,
    method: methodLabel || 'تم الإرسال بنجاح ✓',
    accessibilityUsed,
    screenUnlocked,
    whatsappAutoClicked,
    sentSmsNatively,
    needsManualSmsTap,
    smsUrl: smsUrlForTap,
  };
}

// LocalStorage Persistence Helpers
export function loadAutoTextTasks(): AutoTextTask[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TASKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((task: AutoTextTask) => {
      if (!task) return task;
      if (task.channel === 'sms' && isLegacyLongSimSmsTemplate(task.messageTemplate)) {
        return {
          ...task,
          messageTemplate: DEFAULT_SIM_SMS_DEBT_TEMPLATE,
        };
      }
      if (
        (task.channel === 'whatsapp' || task.channel === 'whatsapp_business') &&
        task.messageTemplate &&
        (task.messageTemplate.includes('يرجى سرعة سداد ما عليكم لتستمر خدمتنا معكم') ||
          task.messageTemplate.includes('نهاية سنة وتصفية وعلينا التزامات') ||
          task.messageTemplate.includes('جزاكم الله خير الجزاء'))
      ) {
        return {
          ...task,
          messageTemplate: DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
        };
      }
      return task;
    });
  } catch {
    return [];
  }
}

export function saveAutoTextTasks(tasks: AutoTextTask[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(tasks));
  } catch {
    // ignore storage quota errors
  }
}

export function loadAutoTextLogs(): AutoTextLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAutoTextLogs(logs: AutoTextLogEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(logs.slice(0, 300)));
  } catch {
    // ignore
  }
}

export function loadCustomAutoTextTemplates(): AutoTextTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomAutoTextTemplates(templates: AutoTextTemplate[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // ignore
  }
}

export function loadAutoTextAccessibilitySettings(): AutoTextAccessibilitySettings {
  if (typeof window === 'undefined') return { ...DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS };
  try {
    const raw = window.localStorage.getItem(ACCESSIBILITY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return { ...DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS };
  }
}

export function saveAutoTextAccessibilitySettings(
  cfg: AutoTextAccessibilitySettings
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACCESSIBILITY_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function exportAutoTextReportsCsv(logs: AutoTextLogEntry[]): void {
  if (typeof document === 'undefined' || logs.length === 0) return;
  const headers = [
    'التوقيت',
    'اسم المهمة',
    'اسم العميل',
    'رقم الهاتف',
    'القناة',
    'الحالة',
    'وضع الموافقة',
    'إمكانية الوصول',
    'فتح الشاشة',
    'ضغط إرسال تلقائي',
    'طريقة التنفيذ / السبب',
    'نص الرسالة',
  ];
  const escapeCell = (val: string) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const rows = logs.map((l) => [
    l.timestamp,
    l.taskTitle,
    l.recipientName,
    l.phone,
    AUTOTEXT_CHANNEL_LABELS[l.channel] || l.channel,
    l.status === 'sent' ? 'تم الإرسال' : l.status === 'skipped' ? 'تم التخطي' : 'فشل',
    l.approvalMode === 'approved'
      ? 'بموافقة'
      : l.approvalMode === 'manual_immediate'
      ? 'إرسال فوري'
      : 'تلقائي بدون موافقة',
    l.accessibilityUsed ? 'نعم' : 'لا',
    l.screenUnlocked ? 'نعم' : 'لا',
    l.whatsappAutoClicked ? 'نعم' : 'فتح مباشر',
    l.deliveryMethod || l.reason || '',
    l.message,
  ]);
  const csv =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  triggerSafeBrowserDownload(`AMH-AutoText-Reports-${todayISO()}.csv`, csv, 'text/csv');
}

export interface SmsSegmentStats {
  chars: number;
  isUnicode: boolean;
  perSegment: number;
  segments: number;
}

export function computeSmsSegmentStats(text: string): SmsSegmentStats {
  const str = String(text ?? '');
  const chars = str.length;
  // Detect non-ASCII / Arabic / extended emoji characters requiring UCS-2 (70/67 limit)
  const isUnicode = /[^\u0000-\u007F]/.test(str);
  const singleLimit = isUnicode ? 70 : 160;
  const concatLimit = isUnicode ? 67 : 153;
  const segments =
    chars === 0 ? 1 : chars <= singleLimit ? 1 : Math.ceil(chars / concatLimit);
  return {
    chars,
    isUnicode,
    perSegment: segments > 1 ? concatLimit : singleLimit,
    segments,
  };
}

export const AUTOTEXT_SYNC_APPLIED_EVENT = 'amh:autotext-sync-applied';
export const AUTOTEXT_LOCAL_CHANGED_EVENT = 'amh:autotext-local-changed';
const AUTOTEXT_SYNC_UPDATED_AT_KEY = 'amh_autotext_sync_updated_at_v1';
const SIM_SMS_SCHEDULE_STORAGE_KEY = 'amh_sim_sms_auto_schedule_v1';

const CUSTOMER_AUTO_SCHEDULE_STORAGE_KEY = 'amh_debt_auto_schedule_v2';
const OMAR_DAILY_SCHEDULE_STORAGE_KEY = 'amh_omar_daily_customers_report_v1';
const DAILY_WA_LOCK_STORAGE_KEY = 'amh_daily_wa_lock_v1';

function pruneDailyWaMap(raw: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  if (!raw || typeof raw !== 'object') return out;
  const dateKeys = Object.keys(raw as Record<string, unknown>)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-7);
  for (const dateKey of dateKeys) {
    const bucket = (raw as Record<string, unknown>)[dateKey];
    if (!bucket || typeof bucket !== 'object') continue;
    const cleanBucket: Record<string, string> = {};
    for (const [k, v] of Object.entries(bucket as Record<string, unknown>)) {
      const cleanKey = String(k || '').trim().slice(0, 120);
      if (cleanKey && typeof v === 'string' && v.trim()) {
        cleanBucket[cleanKey] = v.trim().slice(0, 40);
      }
    }
    if (Object.keys(cleanBucket).length > 0) {
      out[dateKey] = cleanBucket;
    }
  }
  return out;
}

export function readDailyWaDispatchedMap(): Record<string, Record<string, string>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DAILY_WA_LOCK_STORAGE_KEY);
    if (!raw) return {};
    return pruneDailyWaMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function hasDailyWaDispatchedKey(dateKey: string, keys: string[]): boolean {
  if (!dateKey || !Array.isArray(keys) || keys.length === 0) return false;
  const all = readDailyWaDispatchedMap();
  const bucket = all[dateKey];
  if (!bucket) return false;
  return keys.some((k) => Boolean(k && bucket[k]));
}

export function markDailyWaDispatchedKeys(
  dateKey: string,
  keys: string[],
  stamp: string = formatLocalDateTimeStamp()
): void {
  if (typeof window === 'undefined' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
  const validKeys = keys.map((k) => String(k || '').trim().slice(0, 120)).filter(Boolean);
  if (validKeys.length === 0) return;
  try {
    const all = readDailyWaDispatchedMap();
    const bucket = { ...(all[dateKey] || {}) };
    for (const k of validKeys) {
      if (!bucket[k]) bucket[k] = stamp;
    }
    all[dateKey] = bucket;
    window.localStorage.setItem(DAILY_WA_LOCK_STORAGE_KEY, JSON.stringify(pruneDailyWaMap(all)));
  } catch {
    // ignore storage errors
  }
}

export function clearDailyWaDispatchedKeys(dateKey: string, keys: string[]): void {
  if (typeof window === 'undefined' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
  const validKeys = new Set(keys.map((k) => String(k || '').trim().slice(0, 120)).filter(Boolean));
  if (validKeys.size === 0) return;
  try {
    const all = readDailyWaDispatchedMap();
    const bucket = { ...(all[dateKey] || {}) };
    let changed = false;
    for (const k of validKeys) {
      if (bucket[k]) {
        delete bucket[k];
        changed = true;
      }
    }
    if (!changed) return;
    if (Object.keys(bucket).length === 0) {
      delete all[dateKey];
    } else {
      all[dateKey] = bucket;
    }
    window.localStorage.setItem(DAILY_WA_LOCK_STORAGE_KEY, JSON.stringify(pruneDailyWaMap(all)));
  } catch {
    // ignore storage errors
  }
}

export interface AutoTextCloudSyncBundle {
  version: 2;
  updatedAtMs: number;
  tasks: AutoTextTask[];
  customTemplates: AutoTextTemplate[];
  dailyWaDispatched?: Record<string, Record<string, string>>;
  simSmsSchedule?: {
    enabled: boolean;
    sendTime: string;
    simSlot: AutoTextSimSlot;
    delaySec: number;
    targetMode: 'due_scheduled' | 'all_debtors';
    messageTemplate: string;
  };
  customerAutoSchedule?: {
    enabled: boolean;
    sendTime: string;
    channel: 'whatsapp' | 'whatsapp_business';
    delaySec: number;
  };
  omarDailySchedule?: {
    enabled: boolean;
    sendTime: string;
    recipientPhone: string;
    includeZeroBalance: boolean;
  };
  accessibility?: Partial<Omit<AutoTextAccessibilitySettings, 'screenUnlockPin'>>;
}

export function getAutoTextSyncUpdatedAtMs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const val = Number(window.localStorage.getItem(AUTOTEXT_SYNC_UPDATED_AT_KEY) || '0');
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export function bumpAutoTextSyncUpdatedAtMs(ts = Date.now()): number {
  if (typeof window === 'undefined') return ts;
  try {
    window.localStorage.setItem(AUTOTEXT_SYNC_UPDATED_AT_KEY, String(ts));
  } catch {
    // ignore
  }
  return ts;
}

export function notifyLocalAutoTextChanged(): void {
  const ts = bumpAutoTextSyncUpdatedAtMs();
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(AUTOTEXT_LOCAL_CHANGED_EVENT, { detail: { updatedAtMs: ts } }));
}

export function readLocalAutoTextSyncBundle(): AutoTextCloudSyncBundle {
  let simSmsSchedule: AutoTextCloudSyncBundle['simSmsSchedule'];
  let customerAutoSchedule: AutoTextCloudSyncBundle['customerAutoSchedule'];
  let omarDailySchedule: AutoTextCloudSyncBundle['omarDailySchedule'];
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(SIM_SMS_SCHEDULE_STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Record<string, unknown>;
        simSmsSchedule = {
          enabled: Boolean(p.enabled),
          sendTime:
            typeof p.sendTime === 'string' && /^\d{2}:\d{2}$/.test(p.sendTime)
              ? p.sendTime
              : '18:30',
          simSlot: p.simSlot === 'sim1' || p.simSlot === 'sim2' ? p.simSlot : 'default',
          delaySec: Math.min(120, Math.max(1, Number(p.delaySec) || 6)),
          targetMode: p.targetMode === 'all_debtors' ? 'all_debtors' : 'due_scheduled',
          messageTemplate:
            typeof p.messageTemplate === 'string' && p.messageTemplate.trim()
              ? p.messageTemplate.trim().slice(0, 600)
              : DEFAULT_SIM_SMS_DEBT_TEMPLATE,
        };
      }
    } catch {
      // ignore
    }
    try {
      const rawWa = window.localStorage.getItem(CUSTOMER_AUTO_SCHEDULE_STORAGE_KEY);
      if (rawWa) {
        const w = JSON.parse(rawWa) as Record<string, unknown>;
        customerAutoSchedule = {
          enabled: Boolean(w.enabled),
          sendTime:
            typeof w.sendTime === 'string' && /^\d{2}:\d{2}$/.test(w.sendTime)
              ? w.sendTime
              : '19:00',
          channel: w.channel === 'whatsapp_business' ? 'whatsapp_business' : 'whatsapp',
          delaySec: Math.min(180, Math.max(2, Number(w.delaySec) || 8)),
        };
      }
    } catch {
      // ignore
    }
    try {
      const rawOmar = window.localStorage.getItem(OMAR_DAILY_SCHEDULE_STORAGE_KEY);
      if (rawOmar) {
        const o = JSON.parse(rawOmar) as Record<string, unknown>;
        omarDailySchedule = {
          enabled: Boolean(o.enabled),
          sendTime:
            typeof o.sendTime === 'string' && /^\d{2}:\d{2}$/.test(o.sendTime)
              ? o.sendTime
              : '21:00',
          recipientPhone:
            typeof o.recipientPhone === 'string' ? o.recipientPhone.trim().slice(0, 40) : '',
          includeZeroBalance: Boolean(o.includeZeroBalance),
        };
      }
    } catch {
      // ignore
    }
  }
  const acc = loadAutoTextAccessibilitySettings();
  const { screenUnlockPin: _omitPin, ...syncableAcc } = acc;
  const dailyWaDispatched = readDailyWaDispatchedMap();
  return {
    version: 2,
    updatedAtMs: getAutoTextSyncUpdatedAtMs(),
    tasks: loadAutoTextTasks().slice(0, 80),
    customTemplates: loadCustomAutoTextTemplates().slice(0, 40),
    ...(Object.keys(dailyWaDispatched).length > 0 ? { dailyWaDispatched } : {}),
    ...(simSmsSchedule ? { simSmsSchedule } : {}),
    ...(customerAutoSchedule ? { customerAutoSchedule } : {}),
    ...(omarDailySchedule ? { omarDailySchedule } : {}),
    accessibility: syncableAcc,
  };
}

export function applyRemoteAutoTextSyncBundle(rawBundle: unknown): boolean {
  if (typeof window === 'undefined' || !rawBundle) return false;
  let bundle: Partial<AutoTextCloudSyncBundle> | null = null;
  if (typeof rawBundle === 'string') {
    try {
      bundle = JSON.parse(rawBundle) as Partial<AutoTextCloudSyncBundle>;
    } catch {
      return false;
    }
  } else if (typeof rawBundle === 'object') {
    bundle = rawBundle as Partial<AutoTextCloudSyncBundle>;
  }
  if (!bundle || typeof bundle !== 'object') return false;

  // Always union-merge daily WhatsApp dispatch locks even if incoming timestamp differs slightly
  if (bundle.dailyWaDispatched && typeof bundle.dailyWaDispatched === 'object') {
    try {
      const incomingLocks = pruneDailyWaMap(bundle.dailyWaDispatched);
      const localLocks = readDailyWaDispatchedMap();
      const merged: Record<string, Record<string, string>> = { ...localLocks };
      for (const [dateKey, bucket] of Object.entries(incomingLocks)) {
        merged[dateKey] = { ...(merged[dateKey] || {}), ...bucket };
      }
      window.localStorage.setItem(DAILY_WA_LOCK_STORAGE_KEY, JSON.stringify(pruneDailyWaMap(merged)));
    } catch {
      // ignore storage errors
    }
  }

  const incomingMs = Number(bundle.updatedAtMs) || 0;
  const localMs = getAutoTextSyncUpdatedAtMs();
  // Allow up to 60s clock skew tolerance so Phone edits aren't silently dropped by PC clock drift
  if (incomingMs > 0 && localMs > 0 && incomingMs + 60_000 < localMs) {
    return false;
  }
  if (incomingMs > 0 && localMs > 0 && incomingMs === localMs) {
    return false;
  }

  if (Array.isArray(bundle.tasks)) {
    saveAutoTextTasks(bundle.tasks);
  }
  if (Array.isArray(bundle.customTemplates)) {
    saveCustomAutoTextTemplates(bundle.customTemplates);
  }
  if (bundle.simSmsSchedule && typeof bundle.simSmsSchedule === 'object') {
    try {
      const prevRaw = window.localStorage.getItem(SIM_SMS_SCHEDULE_STORAGE_KEY);
      const prevObj = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        SIM_SMS_SCHEDULE_STORAGE_KEY,
        JSON.stringify({
          ...prevObj,
          ...bundle.simSmsSchedule,
        })
      );
    } catch {
      // ignore
    }
  }
  if (bundle.customerAutoSchedule && typeof bundle.customerAutoSchedule === 'object') {
    try {
      const prevRaw = window.localStorage.getItem(CUSTOMER_AUTO_SCHEDULE_STORAGE_KEY);
      const prevObj = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        CUSTOMER_AUTO_SCHEDULE_STORAGE_KEY,
        JSON.stringify({
          ...prevObj,
          ...bundle.customerAutoSchedule,
        })
      );
    } catch {
      // ignore
    }
  }
  if (bundle.omarDailySchedule && typeof bundle.omarDailySchedule === 'object') {
    try {
      const prevRaw = window.localStorage.getItem(OMAR_DAILY_SCHEDULE_STORAGE_KEY);
      const prevObj = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        OMAR_DAILY_SCHEDULE_STORAGE_KEY,
        JSON.stringify({
          ...prevObj,
          ...bundle.omarDailySchedule,
        })
      );
    } catch {
      // ignore
    }
  }
  if (bundle.accessibility && typeof bundle.accessibility === 'object') {
    const currentAcc = loadAutoTextAccessibilitySettings();
    saveAutoTextAccessibilitySettings({
      ...currentAcc,
      ...bundle.accessibility,
      // Never wipe or overwrite local device PIN
      screenUnlockPin: currentAcc.screenUnlockPin,
    });
  }
  if (incomingMs > 0) {
    bumpAutoTextSyncUpdatedAtMs(Math.max(incomingMs, Date.now()));
  }
  window.dispatchEvent(new CustomEvent(AUTOTEXT_SYNC_APPLIED_EVENT, { detail: bundle }));
  return true;
}

