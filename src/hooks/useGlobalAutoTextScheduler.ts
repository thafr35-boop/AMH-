import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AutoTextAccessibilitySettings,
  AutoTextLogEntry,
  AutoTextRecipient,
  AutoTextSimSlot,
  AutoTextTask,
  AutoTextTemplate,
  AUTOTEXT_SYNC_APPLIED_EVENT,
  buildSingleSegmentCustomerSms,
  bumpAutoTextSyncUpdatedAtMs,
  clearDailyWaDispatchedKeys,
  computeNextAutoTextRun,
  DEFAULT_SIM_SMS_DEBT_TEMPLATE,
  dispatchAutoTextMessage,
  extractLocalDateKey,
  formatLocalDateTimeInput,
  formatLocalDateTimeStamp,
  formatLocalMinuteStamp,
  getNativeAndroidSmsBridge,
  hasDailyWaDispatchedKey,
  isFridayLocal,
  isLegacyLongSimSmsTemplate,
  isValidAutoTextPhone,
  loadAutoTextAccessibilitySettings,
  loadAutoTextLogs,
  loadAutoTextTasks,
  loadCustomAutoTextTemplates,
  markDailyWaDispatchedKeys,
  notifyLocalAutoTextChanged,
  renderUnmixedAutoTextMessage,
  saveAutoTextAccessibilitySettings,
  saveAutoTextTasks,
  saveAutoTextLogs,
  saveCustomAutoTextTemplates,
  SINGLE_SMS_MAX_CHARS,
  stripWhatsAppFormattingForSms,
} from '../lib/autoTextEngine';
import {
  evaluateDueCustomerReminders,
  isAutoSendDayAllowed,
} from '../lib/customerReminders';
import {
  canRunBackgroundAutoSendOnThisDevice,
  isPhoneDevice,
  subscribePhoneOnlyAutoSendSetting,
} from '../lib/appMode';
import {
  computeAllPartiesMultiCurrencyMap,
  computePartyMultiCurrencyStatement,
  CurrencyBalanceSummary,
  MultiCurrencyStatementResult,
} from '../lib/multiCurrencyStatement';
import {
  buildAllCustomersBalancesAndPhonesReportMessage,
  buildSmsUrl,
  DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE,
  isLegacyNoAmountDebtTemplate,
  normalizeWhatsAppPhone,
  OMAR_DAILY_REPORT_NAME,
  OMAR_DAILY_REPORT_PHONE,
  openInstalledWhatsAppApp,
} from '../lib/whatsapp';
import { suppressBeforeUnloadTemporarily } from '../lib/navigationSafety';
import {
  BackgroundWaStatus,
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  requestExpandBackgroundWaPanel,
  sendBackgroundWaDocument,
  sendBackgroundWaMessage,
  subscribeBackgroundWaStatus,
} from '../lib/whatsappBackgroundClient';
import { generateAllCustomersReportPdfFile } from '../lib/customersReportPdf';
import { savePdfDocumentToDevice } from '../lib/statementPdf';
import { requestSendConfirmation } from '../lib/preSendConfirmBus';
import {
  computeNextReminderDate,
  DebtReminderFrequency,
  DEFAULT_AUTO_SCHEDULE_SETTINGS,
  Invoice,
  normalizeAutoScheduleSettings,
  Party,
  realTodayISO,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import type { ActiveRunnerState } from '../components/modules/AutoTextWorkspace';

/**
 * Independent WhatsApp Automatic Schedule Configuration (completely separate from SIM SMS)
 */
export interface CustomerAutoScheduleConfig {
  enabled: boolean;
  sendTime: string;
  channel: 'whatsapp' | 'whatsapp_business';
  delaySec: number;
  includeAmount?: boolean;
  repeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
  repeatWeekDays?: number[];
  repeatEveryDays?: number;
  dispatchedTodayMap: Record<string, string>;
}

/**
 * Independent Phone SIM-Card SMS Automatic Schedule Configuration (completely separate from WhatsApp)
 */
export interface SimSmsAutoScheduleConfig {
  enabled: boolean;
  sendTime: string;
  simSlot: AutoTextSimSlot;
  delaySec: number;
  targetMode: 'due_scheduled' | 'all_debtors';
  messageTemplate: string;
  dispatchedTodayMap: Record<string, string>;
}

export interface OmarDailyCustomersReportConfig {
  enabled: boolean;
  recipientName: string;
  recipientPhone: string;
  sendTime: string;
  includeZeroBalance: boolean;
  lastSentDate: string;
  lastSentAt: string;
}

export interface PendingSmsQueueItem {
  id: string;
  taskId?: string;
  taskTitle: string;
  partyId?: string;
  recipientName: string;
  phone: string;
  simSlot: AutoTextSimSlot;
  message: string;
  smsUrl: string;
  createdAt: string;
}

const CUSTOMER_AUTO_SCHEDULE_KEY = 'amh_debt_auto_schedule_v2';
const SIM_SMS_AUTO_SCHEDULE_KEY = 'amh_sim_sms_auto_schedule_v1';
const SIM_SMS_EXPLICIT_ONLY_MIGRATION_KEY = 'amh_sim_sms_explicit_only_v2';
const OMAR_DAILY_CUSTOMERS_REPORT_KEY = 'amh_omar_daily_customers_report_v1';

function loadOmarDailyCustomersReportConfig(): OmarDailyCustomersReportConfig {
  const fallback: OmarDailyCustomersReportConfig = {
    enabled: true,
    recipientName: OMAR_DAILY_REPORT_NAME,
    recipientPhone: OMAR_DAILY_REPORT_PHONE,
    sendTime: '20:00',
    includeZeroBalance: true,
    lastSentDate: '',
    lastSentAt: '',
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(OMAR_DAILY_CUSTOMERS_REPORT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OmarDailyCustomersReportConfig>;
      return {
        enabled: parsed.enabled ?? true,
        recipientName:
          typeof parsed.recipientName === 'string' && parsed.recipientName.trim()
            ? parsed.recipientName.trim()
            : OMAR_DAILY_REPORT_NAME,
        recipientPhone:
          typeof parsed.recipientPhone === 'string' && parsed.recipientPhone.trim()
            ? parsed.recipientPhone.trim()
            : OMAR_DAILY_REPORT_PHONE,
        sendTime:
          typeof parsed.sendTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.sendTime)
            ? parsed.sendTime
            : '20:00',
        includeZeroBalance: parsed.includeZeroBalance ?? true,
        lastSentDate: typeof parsed.lastSentDate === 'string' ? parsed.lastSentDate : '',
        lastSentAt: typeof parsed.lastSentAt === 'string' ? parsed.lastSentAt : '',
      };
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function resolveActiveDebtTemplate(stored?: string): string {
  const clean = (stored || '').trim();
  if (isLegacyNoAmountDebtTemplate(clean)) {
    return DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE;
  }
  return clean;
}

function loadCustomerAutoSchedule(): CustomerAutoScheduleConfig {
  if (typeof window === 'undefined') {
    return {
      enabled: true,
      sendTime: '19:00',
      channel: 'whatsapp',
      delaySec: 6,
      includeAmount: true,
      repeatMode: 'daily',
      repeatWeekDays: [6, 0, 1, 2, 3, 4],
      repeatEveryDays: 1,
      dispatchedTodayMap: {},
    };
  }
  try {
    const raw = window.localStorage.getItem(CUSTOMER_AUTO_SCHEDULE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CustomerAutoScheduleConfig> & { channel?: string };
      return {
        enabled: parsed.enabled ?? true,
        sendTime:
          typeof parsed.sendTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.sendTime)
            ? parsed.sendTime
            : '19:00',
        channel: parsed.channel === 'whatsapp_business' ? 'whatsapp_business' : 'whatsapp',
        delaySec: Math.max(3, Number(parsed.delaySec) || 6),
        includeAmount: typeof parsed.includeAmount === 'boolean' ? parsed.includeAmount : true,
        repeatMode:
          parsed.repeatMode === 'weekly_days' || parsed.repeatMode === 'every_x_days'
            ? parsed.repeatMode
            : 'daily',
        repeatWeekDays: Array.isArray(parsed.repeatWeekDays)
          ? parsed.repeatWeekDays
          : [6, 0, 1, 2, 3, 4],
        repeatEveryDays: Math.max(1, Math.min(90, Math.round(Number(parsed.repeatEveryDays) || 1))),
        dispatchedTodayMap:
          parsed.dispatchedTodayMap && typeof parsed.dispatchedTodayMap === 'object'
            ? parsed.dispatchedTodayMap
            : {},
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    enabled: true,
    sendTime: '19:00',
    channel: 'whatsapp',
    delaySec: 6,
    includeAmount: true,
    repeatMode: 'daily',
    repeatWeekDays: [6, 0, 1, 2, 3, 4],
    repeatEveryDays: 1,
    dispatchedTodayMap: {},
  };
}

function loadSimSmsAutoSchedule(): SimSmsAutoScheduleConfig {
  const disabledDefault: SimSmsAutoScheduleConfig = {
    enabled: false,
    sendTime: '18:30',
    simSlot: 'default',
    delaySec: 6,
    targetMode: 'due_scheduled',
    messageTemplate: DEFAULT_SIM_SMS_DEBT_TEMPLATE,
    dispatchedTodayMap: {},
  };
  if (typeof window === 'undefined') {
    return disabledDefault;
  }
  try {
    const migratedExplicitOnly =
      window.localStorage.getItem(SIM_SMS_EXPLICIT_ONLY_MIGRATION_KEY) === '1';
    const raw = window.localStorage.getItem(SIM_SMS_AUTO_SCHEDULE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SimSmsAutoScheduleConfig>;
      const resolved: SimSmsAutoScheduleConfig = {
        // Stop unwanted broadcast auto-SMS once on upgrade; user explicitly re-enables per account
        enabled: migratedExplicitOnly ? Boolean(parsed.enabled) : false,
        sendTime:
          typeof parsed.sendTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.sendTime)
            ? parsed.sendTime
            : '18:30',
        simSlot:
          parsed.simSlot === 'sim1' || parsed.simSlot === 'sim2' ? parsed.simSlot : 'default',
        delaySec: Math.max(3, Number(parsed.delaySec) || 6),
        // Always restrict auto SMS to explicitly scheduled customers only
        targetMode: 'due_scheduled',
        messageTemplate:
          typeof parsed.messageTemplate === 'string' &&
          parsed.messageTemplate.trim() &&
          !isLegacyNoAmountDebtTemplate(parsed.messageTemplate) &&
          !isLegacyLongSimSmsTemplate(parsed.messageTemplate)
            ? parsed.messageTemplate
            : DEFAULT_SIM_SMS_DEBT_TEMPLATE,
        dispatchedTodayMap:
          parsed.dispatchedTodayMap && typeof parsed.dispatchedTodayMap === 'object'
            ? parsed.dispatchedTodayMap
            : {},
      };
      if (!migratedExplicitOnly) {
        window.localStorage.setItem(SIM_SMS_EXPLICIT_ONLY_MIGRATION_KEY, '1');
        window.localStorage.setItem(SIM_SMS_AUTO_SCHEDULE_KEY, JSON.stringify(resolved));
      }
      return resolved;
    }
    if (!migratedExplicitOnly) {
      window.localStorage.setItem(SIM_SMS_EXPLICIT_ONLY_MIGRATION_KEY, '1');
      window.localStorage.setItem(SIM_SMS_AUTO_SCHEDULE_KEY, JSON.stringify(disabledDefault));
    }
  } catch {
    // ignore storage errors
  }
  return disabledDefault;
}

export interface UseGlobalAutoTextSchedulerParams {
  parties: Party[];
  invoices: Invoice[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
  isDataReady?: boolean;
  syncingNow?: boolean;
  lastSyncedAt?: string | null;
  isCloudAuthenticated?: boolean;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onSaveSettings?: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
}

export function useGlobalAutoTextScheduler({
  parties,
  invoices,
  vouchers,
  settings,
  isDataReady = true,
  syncingNow = false,
  lastSyncedAt = null,
  isCloudAuthenticated = false,
  onUpdateParty,
  onSaveSettings,
}: UseGlobalAutoTextSchedulerParams) {
  const countryCode = settings.whatsappCountryCode || '967';

  const [autoTasks, setAutoTasks] = useState<AutoTextTask[]>(() => loadAutoTextTasks());
  const [autoLogs, setAutoLogs] = useState<AutoTextLogEntry[]>(() => loadAutoTextLogs());
  const [customTemplates, setCustomTemplates] = useState<AutoTextTemplate[]>(() =>
    loadCustomAutoTextTemplates()
  );
  const [autoAccessibility, setAutoAccessibility] = useState<AutoTextAccessibilitySettings>(() =>
    loadAutoTextAccessibilitySettings()
  );

  // 1) Independent WhatsApp Schedule & Runner
  const [customerAutoSchedule, setCustomerAutoSchedule] = useState<CustomerAutoScheduleConfig>(() =>
    loadCustomerAutoSchedule()
  );
  const [activeRunner, setActiveRunner] = useState<ActiveRunnerState | null>(null);
  const waInFlightRef = useRef<boolean>(false);
  const attemptedWaPartyKeysRef = useRef<Set<string>>(new Set());

  // 2) Independent Phone SIM SMS Schedule & Runner (completely separate from WhatsApp!)
  const [simSmsAutoSchedule, setSimSmsAutoSchedule] = useState<SimSmsAutoScheduleConfig>(() =>
    loadSimSmsAutoSchedule()
  );
  const [activeSmsRunner, setActiveSmsRunner] = useState<ActiveRunnerState | null>(null);
  const smsInFlightRef = useRef<boolean>(false);
  const attemptedSmsPartyKeysRef = useRef<Set<string>>(new Set());

  // 3) Daily All-Customers Balances & Phone Numbers Report to Omar (777853253)
  const [omarDailySchedule, setOmarDailySchedule] = useState<OmarDailyCustomersReportConfig>(() =>
    loadOmarDailyCustomersReportConfig()
  );
  const [sendingOmarReport, setSendingOmarReport] = useState(false);
  const omarInFlightRef = useRef(false);
  const attemptedOmarDateRef = useRef<Set<string>>(new Set());
  const schedulerConfirmInFlightRef = useRef(false);
  const waScheduleConfirmInFlightRef = useRef(false);
  const smsScheduleConfirmInFlightRef = useRef(false);
  const instantBatchConfirmInFlightRef = useRef(false);

  const [pendingConfirmTask, setPendingConfirmTask] = useState<AutoTextTask | null>(null);
  const [pendingSmsQueue, setPendingSmsQueue] = useState<PendingSmsQueueItem[]>([]);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);
  const [bgWaStatus, setBgWaStatus] = useState<BackgroundWaStatus>(() =>
    getCachedBackgroundWaStatus()
  );
  const [canRunBgOnThisDevice, setCanRunBgOnThisDevice] = useState<boolean>(() =>
    canRunBackgroundAutoSendOnThisDevice()
  );
  const [nativeSmsBridgePresent, setNativeSmsBridgePresent] = useState<boolean>(() =>
    Boolean(getNativeAndroidSmsBridge())
  );
  const [nativeSmsPermissionGranted, setNativeSmsPermissionGranted] = useState<boolean>(() => {
    const b = getNativeAndroidSmsBridge();
    return Boolean(b && (typeof b.isReady === 'function' ? b.isReady() : true));
  });

  const debtTemplate = useMemo(
    () => resolveActiveDebtTemplate(settings.whatsappDebtReminderTemplate),
    [settings.whatsappDebtReminderTemplate]
  );

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const partiesRef = useRef(parties);
  partiesRef.current = parties;
  const invoicesRef = useRef(invoices);
  invoicesRef.current = invoices;
  const vouchersRef = useRef(vouchers);
  vouchersRef.current = vouchers;
  const autoLogsRef = useRef(autoLogs);
  autoLogsRef.current = autoLogs;
  const customerAutoScheduleRef = useRef(customerAutoSchedule);
  customerAutoScheduleRef.current = customerAutoSchedule;
  const simSmsAutoScheduleRef = useRef(simSmsAutoSchedule);
  simSmsAutoScheduleRef.current = simSmsAutoSchedule;
  const omarDailyScheduleRef = useRef(omarDailySchedule);
  omarDailyScheduleRef.current = omarDailySchedule;
  const suppressNextAutoTextNotifyRef = useRef(false);
  const autoTextMountedRef = useRef(false);

  // Startup hydration & initial cloud-delta settle gate:
  // Prevents automatic reminders from rendering stale balances or early default settings right after boot.
  const [startupSettleElapsed, setStartupSettleElapsed] = useState(false);
  useEffect(() => {
    if (!isDataReady) {
      setStartupSettleElapsed(false);
      return;
    }
    if (!isCloudAuthenticated || Boolean(lastSyncedAt) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setStartupSettleElapsed(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setStartupSettleElapsed(true);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [isDataReady, isCloudAuthenticated, lastSyncedAt]);

  const startupAutoGateReady =
    Boolean(isDataReady) &&
    parties.length > 0 &&
    Boolean(settings?.companyName && settings.companyName.trim()) &&
    !syncingNow &&
    (Boolean(lastSyncedAt) || startupSettleElapsed);

  // Listen to incoming Phone <-> PC AutoText, WhatsApp, Omar & SIM-SMS relay/cloud sync events
  useEffect(() => {
    const handleRemoteAutoTextApplied = (ev?: Event) => {
      suppressNextAutoTextNotifyRef.current = true;
      setAutoTasks(loadAutoTextTasks());
      setCustomTemplates(loadCustomAutoTextTemplates());
      setAutoAccessibility(loadAutoTextAccessibilitySettings());
      const nextSms = loadSimSmsAutoSchedule();
      simSmsAutoScheduleRef.current = nextSms;
      setSimSmsAutoSchedule(nextSms);
      const detail = (ev as CustomEvent | undefined)?.detail as
        | {
            customerAutoSchedule?: {
              enabled?: boolean;
              sendTime?: string;
              channel?: 'whatsapp' | 'whatsapp_business';
              delaySec?: number;
            };
            omarDailySchedule?: {
              enabled?: boolean;
              sendTime?: string;
              recipientPhone?: string;
              includeZeroBalance?: boolean;
            };
          }
        | undefined;
      if (detail?.customerAutoSchedule) {
        const wa = detail.customerAutoSchedule;
        setCustomerAutoSchedule((prev) => {
          const next: CustomerAutoScheduleConfig = {
            ...prev,
            enabled: wa.enabled ?? prev.enabled,
            sendTime: wa.sendTime || prev.sendTime,
            channel: wa.channel || prev.channel,
            delaySec: Number(wa.delaySec) || prev.delaySec,
          };
          customerAutoScheduleRef.current = next;
          try {
            window.localStorage.setItem(CUSTOMER_AUTO_SCHEDULE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
      if (detail?.omarDailySchedule) {
        const omar = detail.omarDailySchedule;
        setOmarDailySchedule((prev) => {
          const next: OmarDailyCustomersReportConfig = {
            ...prev,
            enabled: omar.enabled ?? prev.enabled,
            sendTime: omar.sendTime || prev.sendTime,
            recipientPhone:
              typeof omar.recipientPhone === 'string' ? omar.recipientPhone : prev.recipientPhone,
            includeZeroBalance: omar.includeZeroBalance ?? prev.includeZeroBalance,
          };
          omarDailyScheduleRef.current = next;
          try {
            window.localStorage.setItem(OMAR_DAILY_CUSTOMERS_REPORT_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    };
    window.addEventListener(AUTOTEXT_SYNC_APPLIED_EVENT, handleRemoteAutoTextApplied);
    return () => {
      window.removeEventListener(AUTOTEXT_SYNC_APPLIED_EVENT, handleRemoteAutoTextApplied);
    };
  }, []);

  // Sync WhatsApp debt schedule, SIM SMS schedule & Omar daily schedule from WorkspaceSettings.autoSchedule
  const cloudAutoSchedule = settings.autoSchedule;
  useEffect(() => {
    if (!cloudAutoSchedule) return;
    setCustomerAutoSchedule((prev) => {
      const nextInclude =
        typeof cloudAutoSchedule.whatsappIncludeAmount === 'boolean'
          ? cloudAutoSchedule.whatsappIncludeAmount
          : prev.includeAmount !== false;
      const nextRepeatMode = cloudAutoSchedule.whatsappRepeatMode || prev.repeatMode || 'daily';
      const nextWeekDays = Array.isArray(cloudAutoSchedule.whatsappRepeatWeekDays)
        ? cloudAutoSchedule.whatsappRepeatWeekDays
        : prev.repeatWeekDays || [6, 0, 1, 2, 3, 4];
      const nextEveryDays = Math.max(
        1,
        Math.round(Number(cloudAutoSchedule.whatsappRepeatEveryDays) || prev.repeatEveryDays || 1)
      );
      if (
        prev.enabled === cloudAutoSchedule.whatsappEnabled &&
        prev.sendTime === cloudAutoSchedule.whatsappSendTime &&
        prev.channel === cloudAutoSchedule.whatsappChannel &&
        prev.delaySec === cloudAutoSchedule.whatsappDelaySec &&
        (prev.includeAmount !== false) === nextInclude &&
        (prev.repeatMode || 'daily') === nextRepeatMode &&
        JSON.stringify(prev.repeatWeekDays || [6, 0, 1, 2, 3, 4]) === JSON.stringify(nextWeekDays) &&
        (prev.repeatEveryDays || 1) === nextEveryDays
      ) {
        return prev;
      }
      const next: CustomerAutoScheduleConfig = {
        ...prev,
        enabled: cloudAutoSchedule.whatsappEnabled,
        sendTime: cloudAutoSchedule.whatsappSendTime,
        channel: cloudAutoSchedule.whatsappChannel,
        delaySec: cloudAutoSchedule.whatsappDelaySec,
        includeAmount: nextInclude,
        repeatMode: nextRepeatMode,
        repeatWeekDays: nextWeekDays,
        repeatEveryDays: nextEveryDays,
      };
      customerAutoScheduleRef.current = next;
      return next;
    });
    setSimSmsAutoSchedule((prev) => {
      const nextEnabled = cloudAutoSchedule.smsEnabled ?? prev.enabled;
      const nextTime = cloudAutoSchedule.smsSendTime || prev.sendTime;
      const nextSlot = cloudAutoSchedule.smsSimSlot || prev.simSlot;
      const nextDelay = Math.max(3, Number(cloudAutoSchedule.smsDelaySec) || prev.delaySec);
      // Enforce explicit per-customer selection only — never broadcast to all debtors
      const nextTarget: 'due_scheduled' = 'due_scheduled';
      const nextTpl = cloudAutoSchedule.smsMessageTemplate || prev.messageTemplate;
      if (
        prev.enabled === nextEnabled &&
        prev.sendTime === nextTime &&
        prev.simSlot === nextSlot &&
        prev.delaySec === nextDelay &&
        prev.targetMode === nextTarget &&
        prev.messageTemplate === nextTpl
      ) {
        return prev;
      }
      const next: SimSmsAutoScheduleConfig = {
        ...prev,
        enabled: nextEnabled,
        sendTime: nextTime,
        simSlot: nextSlot,
        delaySec: nextDelay,
        targetMode: nextTarget,
        messageTemplate: nextTpl,
      };
      simSmsAutoScheduleRef.current = next;
      return next;
    });
    setOmarDailySchedule((prev) => {
      if (
        prev.enabled === cloudAutoSchedule.omarEnabled &&
        prev.sendTime === cloudAutoSchedule.omarSendTime &&
        prev.recipientPhone === cloudAutoSchedule.omarRecipientPhone &&
        prev.includeZeroBalance === cloudAutoSchedule.omarIncludeZeroBalance
      ) {
        return prev;
      }
      const next: OmarDailyCustomersReportConfig = {
        ...prev,
        enabled: cloudAutoSchedule.omarEnabled,
        sendTime: cloudAutoSchedule.omarSendTime,
        recipientPhone: cloudAutoSchedule.omarRecipientPhone || prev.recipientPhone,
        includeZeroBalance: cloudAutoSchedule.omarIncludeZeroBalance,
      };
      omarDailyScheduleRef.current = next;
      return next;
    });
  }, [
    cloudAutoSchedule?.whatsappEnabled,
    cloudAutoSchedule?.whatsappSendTime,
    cloudAutoSchedule?.whatsappChannel,
    cloudAutoSchedule?.whatsappDelaySec,
    cloudAutoSchedule?.whatsappIncludeAmount,
    cloudAutoSchedule?.whatsappRepeatMode,
    cloudAutoSchedule?.whatsappRepeatWeekDays,
    cloudAutoSchedule?.whatsappRepeatEveryDays,
    cloudAutoSchedule?.smsEnabled,
    cloudAutoSchedule?.smsSendTime,
    cloudAutoSchedule?.smsSimSlot,
    cloudAutoSchedule?.smsDelaySec,
    cloudAutoSchedule?.smsTargetMode,
    cloudAutoSchedule?.smsMessageTemplate,
    cloudAutoSchedule?.omarEnabled,
    cloudAutoSchedule?.omarSendTime,
    cloudAutoSchedule?.omarRecipientPhone,
    cloudAutoSchedule?.omarIncludeZeroBalance,
  ]);

  const setCustomerAutoScheduleSynced: React.Dispatch<
    React.SetStateAction<CustomerAutoScheduleConfig>
  > = useCallback(
    (action) => {
      const prev = customerAutoScheduleRef.current;
      const rawNext = typeof action === 'function' ? action(prev) : action;
      const guardedNext: CustomerAutoScheduleConfig = {
        ...rawNext,
        sendTime: /^\d{2}:\d{2}$/.test(rawNext.sendTime || '') ? rawNext.sendTime : prev.sendTime,
        includeAmount: typeof rawNext.includeAmount === 'boolean' ? rawNext.includeAmount : prev.includeAmount !== false,
        repeatMode: rawNext.repeatMode || prev.repeatMode || 'daily',
        repeatWeekDays: Array.isArray(rawNext.repeatWeekDays)
          ? rawNext.repeatWeekDays
          : prev.repeatWeekDays || [6, 0, 1, 2, 3, 4],
        repeatEveryDays: Math.max(
          1,
          Math.min(90, Math.round(Number(rawNext.repeatEveryDays ?? prev.repeatEveryDays ?? 1)))
        ),
      };
      customerAutoScheduleRef.current = guardedNext;
      setCustomerAutoSchedule(guardedNext);
      try {
        window.localStorage.setItem(CUSTOMER_AUTO_SCHEDULE_KEY, JSON.stringify(guardedNext));
      } catch {
        // ignore storage quota errors
      }

      const syncableChanged =
        guardedNext.enabled !== prev.enabled ||
        guardedNext.sendTime !== prev.sendTime ||
        guardedNext.channel !== prev.channel ||
        guardedNext.delaySec !== prev.delaySec ||
        guardedNext.includeAmount !== prev.includeAmount ||
        guardedNext.repeatMode !== prev.repeatMode ||
        JSON.stringify(guardedNext.repeatWeekDays) !== JSON.stringify(prev.repeatWeekDays) ||
        guardedNext.repeatEveryDays !== prev.repeatEveryDays;
      if (syncableChanged) {
        bumpAutoTextSyncUpdatedAtMs();
        notifyLocalAutoTextChanged();
        if (onSaveSettings) {
          void onSaveSettings({
            autoSchedule: normalizeAutoScheduleSettings({
              ...(settingsRef.current.autoSchedule || DEFAULT_AUTO_SCHEDULE_SETTINGS),
              whatsappEnabled: guardedNext.enabled,
              whatsappSendTime: guardedNext.sendTime,
              whatsappChannel: guardedNext.channel,
              whatsappDelaySec: guardedNext.delaySec,
              whatsappIncludeAmount: guardedNext.includeAmount,
              whatsappRepeatMode: guardedNext.repeatMode,
              whatsappRepeatWeekDays: guardedNext.repeatWeekDays,
              whatsappRepeatEveryDays: guardedNext.repeatEveryDays,
              updatedAtMs: Date.now(),
            }),
          });
        }
      }
    },
    [onSaveSettings]
  );

  const setSimSmsAutoScheduleSynced: React.Dispatch<
    React.SetStateAction<SimSmsAutoScheduleConfig>
  > = useCallback(
    (action) => {
      const prev = simSmsAutoScheduleRef.current;
      const rawNext = typeof action === 'function' ? action(prev) : action;
      const guardedNext: SimSmsAutoScheduleConfig = {
        ...rawNext,
        sendTime: /^\d{2}:\d{2}$/.test(rawNext.sendTime || '') ? rawNext.sendTime : prev.sendTime,
        // Policy: Never allow automatic SMS broadcast to all debtors
        targetMode: 'due_scheduled',
      };
      simSmsAutoScheduleRef.current = guardedNext;
      setSimSmsAutoSchedule(guardedNext);
      try {
        window.localStorage.setItem(SIM_SMS_AUTO_SCHEDULE_KEY, JSON.stringify(guardedNext));
      } catch {
        // ignore storage quota errors
      }

      const syncableChanged =
        guardedNext.enabled !== prev.enabled ||
        guardedNext.sendTime !== prev.sendTime ||
        guardedNext.simSlot !== prev.simSlot ||
        guardedNext.delaySec !== prev.delaySec ||
        guardedNext.targetMode !== prev.targetMode ||
        guardedNext.messageTemplate !== prev.messageTemplate;
      if (syncableChanged) {
        bumpAutoTextSyncUpdatedAtMs();
        notifyLocalAutoTextChanged();
        if (onSaveSettings) {
          void onSaveSettings({
            autoSchedule: normalizeAutoScheduleSettings({
              ...(settingsRef.current.autoSchedule || DEFAULT_AUTO_SCHEDULE_SETTINGS),
              smsEnabled: guardedNext.enabled,
              smsSendTime: guardedNext.sendTime,
              smsSimSlot: guardedNext.simSlot,
              smsDelaySec: guardedNext.delaySec,
              smsTargetMode: guardedNext.targetMode,
              smsMessageTemplate: guardedNext.messageTemplate,
              updatedAtMs: Date.now(),
            }),
          });
        }
      }
    },
    [onSaveSettings]
  );

  const setOmarDailyScheduleSynced: React.Dispatch<
    React.SetStateAction<OmarDailyCustomersReportConfig>
  > = useCallback(
    (action) => {
      const prev = omarDailyScheduleRef.current;
      const rawNext = typeof action === 'function' ? action(prev) : action;
      const guardedNext: OmarDailyCustomersReportConfig = {
        ...rawNext,
        // Policy: Schedule send time editing ONLY via Phone
        sendTime: isPhoneDevice() ? rawNext.sendTime : prev.sendTime,
      };
      omarDailyScheduleRef.current = guardedNext;
      setOmarDailySchedule(guardedNext);
      try {
        window.localStorage.setItem(OMAR_DAILY_CUSTOMERS_REPORT_KEY, JSON.stringify(guardedNext));
      } catch {
        // ignore storage quota errors
      }

      const syncableChanged =
        guardedNext.enabled !== prev.enabled ||
        guardedNext.sendTime !== prev.sendTime ||
        guardedNext.recipientPhone !== prev.recipientPhone ||
        guardedNext.includeZeroBalance !== prev.includeZeroBalance;
      if (syncableChanged) {
        bumpAutoTextSyncUpdatedAtMs();
        notifyLocalAutoTextChanged();
        if (onSaveSettings) {
          void onSaveSettings({
            autoSchedule: normalizeAutoScheduleSettings({
              ...(settingsRef.current.autoSchedule || DEFAULT_AUTO_SCHEDULE_SETTINGS),
              omarEnabled: guardedNext.enabled,
              omarSendTime: guardedNext.sendTime,
              omarRecipientPhone: guardedNext.recipientPhone,
              omarIncludeZeroBalance: guardedNext.includeZeroBalance,
              updatedAtMs: Date.now(),
            }),
          });
        }
      }
    },
    [onSaveSettings]
  );

  // Persist configurations to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(
        CUSTOMER_AUTO_SCHEDULE_KEY,
        JSON.stringify(customerAutoSchedule)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [customerAutoSchedule]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SIM_SMS_AUTO_SCHEDULE_KEY,
        JSON.stringify(simSmsAutoSchedule)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [simSmsAutoSchedule]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        OMAR_DAILY_CUSTOMERS_REPORT_KEY,
        JSON.stringify(omarDailySchedule)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [omarDailySchedule]);

  useEffect(() => {
    saveAutoTextTasks(autoTasks);
    saveCustomAutoTextTemplates(customTemplates);
    saveAutoTextAccessibilitySettings(autoAccessibility);
    if (!autoTextMountedRef.current) {
      autoTextMountedRef.current = true;
      return;
    }
    if (suppressNextAutoTextNotifyRef.current) {
      suppressNextAutoTextNotifyRef.current = false;
      return;
    }
    bumpAutoTextSyncUpdatedAtMs();
    notifyLocalAutoTextChanged();
  }, [autoTasks, customTemplates, autoAccessibility]);

  useEffect(() => {
    saveAutoTextLogs(autoLogs);
  }, [autoLogs]);

  const refreshNativeSmsStatus = useCallback(() => {
    const b = getNativeAndroidSmsBridge();
    setNativeSmsBridgePresent(Boolean(b));
    setNativeSmsPermissionGranted(Boolean(b && (typeof b.isReady === 'function' ? b.isReady() : true)));
  }, []);

  const requestNativeSmsPermission = useCallback(() => {
    const b = getNativeAndroidSmsBridge();
    if (!b) return false;
    try {
      const ok = Boolean(b.requestSmsPermission?.());
      window.setTimeout(refreshNativeSmsStatus, 800);
      return ok;
    } catch {
      return false;
    }
  }, [refreshNativeSmsStatus]);

  // Subscribe to Background WhatsApp status and device auto-send policy
  useEffect(() => {
    const unsubWa = subscribeBackgroundWaStatus(setBgWaStatus);
    const unsubPhoneOnly = subscribePhoneOnlyAutoSendSetting(() => {
      setCanRunBgOnThisDevice(canRunBackgroundAutoSendOnThisDevice());
    });
    return () => {
      unsubWa();
      unsubPhoneOnly();
    };
  }, []);

  // Live clock tick every 30 seconds + immediate wake-up on visibility/focus (prevents 3s full-tree mobile re-renders!)
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        refreshNativeSmsStatus();
      }
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [refreshNativeSmsStatus]);

  // Keep Screen Awake via Wake Lock API while scheduled tasks or either runner are active
  const hasEnabledAutoTasks = useMemo(
    () =>
      autoTasks.some((t) => t.enabled && t.status === 'pending') ||
      simSmsAutoSchedule.enabled ||
      (customerAutoSchedule.enabled &&
        parties.some(
          (p) => p.debtReminderEnabled && p.debtReminderFrequency && p.debtReminderFrequency !== 'none'
        )),
    [autoTasks, customerAutoSchedule.enabled, simSmsAutoSchedule.enabled, parties]
  );

  useEffect(() => {
    const shouldKeepAwake =
      autoAccessibility.wakeAndUnlockScreen &&
      (Boolean(activeRunner) || Boolean(activeSmsRunner) || hasEnabledAutoTasks);
    if (!shouldKeepAwake) {
      setWakeLockActive(false);
      return;
    }
    const nav = navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
      };
    };
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      return;
    }
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        sentinel = await nav.wakeLock!.request('screen');
        if (!cancelled) setWakeLockActive(true);
      } catch {
        if (!cancelled) setWakeLockActive(false);
      }
    };
    void acquire();
    const onVisChange = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisChange);
      setWakeLockActive(false);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [autoAccessibility.wakeAndUnlockScreen, activeRunner, activeSmsRunner, hasEnabledAutoTasks]);

  const partyById = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of parties) map.set(p.id, p);
    return map;
  }, [parties]);

  const partyMultiCurrencyMap = useMemo<Map<string, MultiCurrencyStatementResult>>(() => {
    return computeAllPartiesMultiCurrencyMap(parties, invoices, vouchers, settings, {
      includeDetails: false,
    });
  }, [parties, invoices, vouchers, settings]);

  const getPartyCurrencySummaries = useCallback(
    (p: Party): CurrencyBalanceSummary[] => {
      const res = partyMultiCurrencyMap.get(p.id);
      return res ? res.currencySummaries : [];
    },
    [partyMultiCurrencyMap]
  );

  const partyByIdRef = useRef(partyById);
  partyByIdRef.current = partyById;

  const hasDebtInAnyCurrency = useCallback(
    (p: Party): boolean => {
      const summaries = getPartyCurrencySummaries(p);
      if (summaries.length > 0) {
        return summaries.some((s) => s.closingBalance > 0.009);
      }
      return false;
    },
    [getPartyCurrencySummaries]
  );

  const realToday = realTodayISO();

  const debtorCustomers = useMemo(() => {
    return parties.filter((p) => p.partyType !== 'supplier' && hasDebtInAnyCurrency(p));
  }, [parties, hasDebtInAnyCurrency]);

  const dueCustomerList = useMemo(() => {
    return debtorCustomers.filter((p) => {
      if (!p.debtReminderEnabled) return false;
      const next = p.nextReminderDate || realToday;
      return next <= realToday;
    });
  }, [debtorCustomers, realToday]);

  const dueSmsCustomerList = useMemo(() => {
    return debtorCustomers.filter((p) => {
      if (!p.smsReminderEnabled) return false;
      if (!p.smsReminderFrequency || p.smsReminderFrequency === 'none') return false;
      const next = p.nextSmsReminderDate || realToday;
      return next <= realToday;
    });
  }, [debtorCustomers, realToday]);

  const buildDailyWaDedupeKeys = useCallback(
    (partyId?: string | null, rawPhone?: string | null): string[] => {
      const keys: string[] = [];
      const cleanId = String(partyId || '').trim();
      if (cleanId) keys.push(`party:${cleanId}`);
      const normPhone = normalizeWhatsAppPhone(rawPhone || '', countryCode);
      if (normPhone) keys.push(`phone:${normPhone}`);
      return keys;
    },
    [countryCode]
  );

  const hasAlreadySentAutoWaToday = useCallback(
    (party: Party | null | undefined, rawPhone: string | null | undefined, dateKey: string): boolean => {
      const pid = party?.id || '';
      const phone = party?.phone || rawPhone || '';
      const normPhone = normalizeWhatsAppPhone(phone, countryCode);
      const keys = buildDailyWaDedupeKeys(pid, phone);

      if (hasDailyWaDispatchedKey(dateKey, keys)) return true;
      if (pid && customerAutoScheduleRef.current.dispatchedTodayMap[pid] === dateKey) return true;
      if (extractLocalDateKey(party?.lastReminderSentAt) === dateKey) return true;
      if (pid && attemptedWaPartyKeysRef.current.has(`${dateKey}:${pid}`)) return true;
      if (normPhone && attemptedWaPartyKeysRef.current.has(`${dateKey}:phone:${normPhone}`)) return true;

      return autoLogsRef.current.some((l) => {
        if (l.status !== 'sent') return false;
        if (l.approvalMode === 'manual_immediate') return false;
        if (l.channel !== 'whatsapp' && l.channel !== 'whatsapp_business' && l.channel !== 'both') {
          return false;
        }
        if (extractLocalDateKey(l.timestamp) !== dateKey) return false;
        if (pid && l.partyId === pid) return true;
        if (normPhone && normalizeWhatsAppPhone(l.phone || '', countryCode) === normPhone) return true;
        return false;
      });
    },
    [countryCode, buildDailyWaDedupeKeys]
  );

  const handleMarkReminderDispatched = useCallback(
    async (party: Party) => {
      const todayNow = realTodayISO();
      const freq = party.debtReminderFrequency || 'none';
      const nextDate =
        party.debtReminderEnabled && freq !== 'none'
          ? computeNextReminderDate(todayNow, freq)
          : party.nextReminderDate || '';
      await onUpdateParty(party.id, {
        lastReminderSentAt: formatLocalMinuteStamp(new Date()),
        nextReminderDate: nextDate,
      });
    },
    [onUpdateParty]
  );

  const markWaDispatchedToday = useCallback(
    (partyId: string, rawPhone?: string) => {
      const todayNow = realTodayISO();
      const keys = buildDailyWaDedupeKeys(partyId, rawPhone);
      if (keys.length > 0) {
        markDailyWaDispatchedKeys(todayNow, keys, formatLocalDateTimeStamp());
      }
      if (partyId) {
        attemptedWaPartyKeysRef.current.add(`${todayNow}:${partyId}`);
      }
      const normPhone = normalizeWhatsAppPhone(rawPhone || '', countryCode);
      if (normPhone) {
        attemptedWaPartyKeysRef.current.add(`${todayNow}:phone:${normPhone}`);
      }
      if (partyId) {
        setCustomerAutoSchedule((prev) => {
          const nextMap: Record<string, string> = {};
          Object.entries(prev.dispatchedTodayMap).forEach(([k, v]) => {
            if (v === todayNow) nextMap[k] = v;
          });
          nextMap[partyId] = todayNow;
          return { ...prev, dispatchedTodayMap: nextMap };
        });
      }
      bumpAutoTextSyncUpdatedAtMs();
      notifyLocalAutoTextChanged();
    },
    [buildDailyWaDedupeKeys, countryCode]
  );

  const markSimSmsDispatchedToday = useCallback((partyId: string) => {
    const todayNow = realTodayISO();
    setSimSmsAutoSchedule((prev) => {
      const nextMap: Record<string, string> = {};
      Object.entries(prev.dispatchedTodayMap).forEach(([k, v]) => {
        if (v === todayNow) nextMap[k] = v;
      });
      nextMap[partyId] = todayNow;
      return { ...prev, dispatchedTodayMap: nextMap };
    });
  }, []);

  const enqueueManualSmsItem = useCallback((item: Omit<PendingSmsQueueItem, 'id' | 'createdAt'>) => {
    setPendingSmsQueue((prev) => {
      const duplicate = prev.some(
        (x) =>
          x.phone === item.phone &&
          x.taskTitle === item.taskTitle &&
          x.message === item.message
      );
      if (duplicate) return prev;
      return [
        ...prev,
        {
          ...item,
          id: `smsq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          createdAt: formatLocalMinuteStamp(new Date()).slice(11, 16),
        },
      ].slice(-50);
    });
  }, []);

  // Advance repeating AutoText task schedule once when triggered
  const advanceTaskAfterTrigger = useCallback((task: AutoTextTask) => {
    const nextRun = computeNextAutoTextRun(task, new Date());
    setAutoTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? {
              ...t,
              lastRunAt: formatLocalDateTimeInput(new Date()),
              scheduledAt: nextRun || t.scheduledAt,
              status: nextRun ? 'pending' : 'completed',
              enabled: nextRun ? t.enabled : false,
            }
          : t
      )
    );
  }, []);

  // Start Independent SIM SMS Runner (strictly Phone only — NEVER on Computer!)
  const startSmsRunnerForTask = useCallback(
    (
      task: AutoTextTask,
      approvalMode: 'auto_no_approval' | 'approved' | 'manual_immediate' = 'auto_no_approval',
      shouldAdvanceSchedule = true
    ) => {
      if (task.recipients.length === 0) return;
      if (!isPhoneDevice() && !getNativeAndroidSmsBridge()) {
        setNotifFeedback('إرسال الرسائل النصية SMS متاح عبر الهاتف فقط.');
        return;
      }

      const launchSmsRunner = () => {
        smsInFlightRef.current = false;
        setActiveSmsRunner({
          taskId: task.id,
          taskTitle: task.title,
          channel: 'sms',
          simSlot: task.simSlot || simSmsAutoSchedule.simSlot || 'default',
          delaySec: Math.max(3, task.delaySec || 6),
          messageTemplate: task.messageTemplate,
          useLiveBalance: task.useLiveBalance,
          useAccessibilityAutoSend: false,
          wakeAndUnlockScreen: task.wakeAndUnlockScreen ?? autoAccessibility.wakeAndUnlockScreen,
          approvalMode: 'approved',
          recipients: task.recipients,
          index: 0,
          countdown: 1,
          paused: false,
        });
        if (shouldAdvanceSchedule) {
          advanceTaskAfterTrigger(task);
        }
      };

      if (approvalMode === 'approved') {
        launchSmsRunner();
        return;
      }

      if (instantBatchConfirmInFlightRef.current) return;
      instantBatchConfirmInFlightRef.current = true;
      const firstRec = task.recipients[0];
      const firstParty = firstRec?.partyId ? partyByIdRef.current.get(firstRec.partyId) || null : null;
      const sampleMsg = firstRec
        ? stripWhatsAppFormattingForSms(
            renderUnmixedAutoTextMessage(
              task.messageTemplate,
              {
                name: firstParty?.name || firstRec.name,
                party: firstParty,
                summaries: firstParty ? getPartyCurrencySummaries(firstParty) : [],
                customBalanceText: task.useLiveBalance ? undefined : firstRec.customBalanceText,
                invoices: invoicesRef.current,
                vouchers: vouchersRef.current,
              },
              settingsRef.current,
              { forSms: true }
            ),
            SINGLE_SMS_MAX_CHARS
          )
        : task.messageTemplate;

      void requestSendConfirmation({
        channel: 'sms',
        channelLabel: 'رسالة نصية SMS عبر الشريحة',
        title: `هل تريد بدء إرسال (${task.recipients.length}) رسالة SMS؟`,
        recipientLabel:
          task.recipients.length === 1
            ? firstRec.name
            : `${task.recipients.length} مستلم (${task.title})`,
        recipientPhone: task.recipients.length === 1 ? firstRec.phone : undefined,
        recipientCount: task.recipients.length,
        recipientsPreview: task.recipients
          .slice(0, 5)
          .map((r) => `${r.name}${r.phone ? ` (${r.phone})` : ''}`),
        previewText: sampleMsg,
        isAutomatic: approvalMode === 'auto_no_approval',
        dedupeKey: `sms_task_${task.id}`,
      })
        .then((approved) => {
          if (approved) {
            launchSmsRunner();
          } else {
            if (shouldAdvanceSchedule) {
              advanceTaskAfterTrigger(task);
            }
            setNotifFeedback('تم إلغاء إرسال رسائل SMS بناءً على اختيارك.');
          }
        })
        .finally(() => {
          instantBatchConfirmInFlightRef.current = false;
        });
    },
    [
      simSmsAutoSchedule.simSlot,
      autoAccessibility.wakeAndUnlockScreen,
      advanceTaskAfterTrigger,
      getPartyCurrencySummaries,
    ]
  );

  // Start Runner for any AutoText task — routes SMS strictly to Phone and auto-WhatsApp strictly to Computer!
  const startRunnerForTask = useCallback(
    (
      task: AutoTextTask,
      approvalMode: 'auto_no_approval' | 'approved' | 'manual_immediate' = 'auto_no_approval'
    ) => {
      if (task.recipients.length === 0) return;

      if (task.channel === 'sms') {
        startSmsRunnerForTask(task, approvalMode, true);
        return;
      }

      const allowWaOnThisDevice =
        approvalMode === 'manual_immediate' ||
        approvalMode === 'approved' ||
        canRunBackgroundAutoSendOnThisDevice();

      const launchWaAndDualRunners = () => {
        if (task.channel === 'both') {
          // Split cleanly into TWO independent runners: auto-WhatsApp strictly on Computer, SIM SMS strictly on Phone
          if (allowWaOnThisDevice) {
            waInFlightRef.current = false;
            setActiveRunner({
              taskId: task.id,
              taskTitle: `${task.title} (واتساب)`,
              channel: 'whatsapp',
              simSlot: 'default',
              delaySec: Math.max(2, task.delaySec || 5),
              messageTemplate: task.messageTemplate,
              useLiveBalance: task.useLiveBalance,
              useAccessibilityAutoSend:
                task.useAccessibilityAutoSend ?? autoAccessibility.accessibilityEnabled,
              wakeAndUnlockScreen: task.wakeAndUnlockScreen ?? autoAccessibility.wakeAndUnlockScreen,
              approvalMode: 'approved',
              recipients: task.recipients,
              index: 0,
              countdown: 1,
              paused: false,
            });
          }
          if (isPhoneDevice() || Boolean(getNativeAndroidSmsBridge())) {
            startSmsRunnerForTask(
              { ...task, title: `${task.title} (SMS الشريحة)`, channel: 'sms' },
              'approved',
              false
            );
          }
          advanceTaskAfterTrigger(task);
          return;
        }

        if (!allowWaOnThisDevice) {
          return;
        }

        waInFlightRef.current = false;
        setActiveRunner({
          taskId: task.id,
          taskTitle: task.title,
          channel: task.channel,
          simSlot: task.simSlot,
          delaySec: Math.max(2, task.delaySec || 5),
          messageTemplate: task.messageTemplate,
          useLiveBalance: task.useLiveBalance,
          useAccessibilityAutoSend:
            task.useAccessibilityAutoSend ?? autoAccessibility.accessibilityEnabled,
          wakeAndUnlockScreen: task.wakeAndUnlockScreen ?? autoAccessibility.wakeAndUnlockScreen,
          approvalMode: 'approved',
          recipients: task.recipients,
          index: 0,
          countdown: 1,
          paused: false,
        });
        advanceTaskAfterTrigger(task);
      };

      if (approvalMode === 'approved') {
        launchWaAndDualRunners();
        return;
      }

      if (!allowWaOnThisDevice && !(task.channel === 'both' && (isPhoneDevice() || Boolean(getNativeAndroidSmsBridge())))) {
        return;
      }

      if (instantBatchConfirmInFlightRef.current) return;
      instantBatchConfirmInFlightRef.current = true;
      const firstRec = task.recipients[0];
      const firstParty = firstRec?.partyId ? partyByIdRef.current.get(firstRec.partyId) || null : null;
      const sampleMsg = firstRec
        ? renderUnmixedAutoTextMessage(
            task.messageTemplate,
            {
              name: firstParty?.name || firstRec.name,
              party: firstParty,
              summaries: firstParty ? getPartyCurrencySummaries(firstParty) : [],
              customBalanceText: task.useLiveBalance ? undefined : firstRec.customBalanceText,
              invoices: invoicesRef.current,
              vouchers: vouchersRef.current,
            },
            settingsRef.current
          )
        : task.messageTemplate;

      void requestSendConfirmation({
        channel: 'whatsapp',
        channelLabel:
          task.channel === 'both' ? 'واتساب + SMS الشريحة' : 'واتساب بالخلفية',
        title: `هل تريد بدء إرسال «${task.title}» (${task.recipients.length} مستلم)؟`,
        recipientLabel:
          task.recipients.length === 1
            ? firstRec.name
            : `${task.recipients.length} مستلم`,
        recipientPhone: task.recipients.length === 1 ? firstRec.phone : undefined,
        recipientCount: task.recipients.length,
        recipientsPreview: task.recipients
          .slice(0, 5)
          .map((r) => `${r.name}${r.phone ? ` (${r.phone})` : ''}`),
        previewText: sampleMsg,
        isAutomatic: approvalMode === 'auto_no_approval',
        dedupeKey: `wa_task_${task.id}`,
      })
        .then((approved) => {
          if (approved) {
            launchWaAndDualRunners();
          } else {
            advanceTaskAfterTrigger(task);
            setNotifFeedback(`تم إلغاء إرسال المهمة «${task.title}» بناءً على اختيارك.`);
          }
        })
        .finally(() => {
          instantBatchConfirmInFlightRef.current = false;
        });
    },
    [
      startSmsRunnerForTask,
      autoAccessibility.accessibilityEnabled,
      autoAccessibility.wakeAndUnlockScreen,
      advanceTaskAfterTrigger,
      getPartyCurrencySummaries,
    ]
  );

  // =========================================================================
  // RUNNER 1: INDEPENDENT SIM SMS EXECUTOR (PHONE SIM CARD ONLY — ZERO WHATSAPP MIXING)
  // =========================================================================
  const executeCurrentSmsRecipient = useCallback(
    async (runner: ActiveRunnerState) => {
      if (smsInFlightRef.current) return;
      const recipient = runner.recipients[runner.index];
      if (!recipient) {
        setActiveSmsRunner(null);
        return;
      }
      smsInFlightRef.current = true;

      try {
        const liveParty = recipient.partyId ? partyById.get(recipient.partyId) || null : null;
        const phoneToUse = (liveParty?.phone || recipient.phone || '').trim();
        const recipientName = liveParty?.name || recipient.name;
        const rawMessage = renderUnmixedAutoTextMessage(
          runner.messageTemplate,
          {
            name: recipientName,
            party: liveParty,
            summaries: liveParty ? getPartyCurrencySummaries(liveParty) : [],
            customBalanceText: runner.useLiveBalance ? undefined : recipient.customBalanceText,
            invoices,
            vouchers,
          },
          settings,
          { forSms: true }
        );
        const cleanSmsMessage = stripWhatsAppFormattingForSms(rawMessage, SINGLE_SMS_MAX_CHARS);

        const bridge = getNativeAndroidSmsBridge();
        if (bridge && typeof bridge.isReady === 'function' && !bridge.isReady()) {
          // Inside Android Phone APK, permission not yet granted -> request & pause cleanly
          try {
            bridge.requestSmsPermission?.();
          } catch {
            // ignore
          }
          setActiveSmsRunner((prev) =>
            prev && prev.taskId === runner.taskId ? { ...prev, paused: true } : prev
          );
          setNotifFeedback(
            'تم إيقاف جدولة رسائل الشريحة SMS مؤقتاً — يرجى الموافقة على صلاحية إرسال SMS في الهاتف ثم اضغط «استئناف».'
          );
          return;
        }

        const res = dispatchAutoTextMessage({
          phone: phoneToUse,
          message: cleanSmsMessage,
          channel: 'sms',
          simSlot: runner.simSlot,
          countryCode,
          automated: true,
        });

        if (res.needsManualSmsTap && res.smsUrl) {
          enqueueManualSmsItem({
            taskId: runner.taskId,
            taskTitle: runner.taskTitle,
            partyId: recipient.partyId,
            recipientName,
            phone: res.phone,
            simSlot: runner.simSlot,
            message: cleanSmsMessage,
            smsUrl: res.smsUrl,
          });
        }

        const stamp = formatLocalDateTimeStamp(new Date());
        const logEntry: AutoTextLogEntry = {
          id: `smslog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          taskId: runner.taskId,
          taskTitle: runner.taskTitle,
          partyId: recipient.partyId,
          recipientName,
          phone: res.phone,
          channel: 'sms',
          simSlot: runner.simSlot,
          message: cleanSmsMessage,
          status: res.ok ? 'sent' : 'failed',
          reason: res.reason,
          timestamp: stamp,
          deliveryMethod: res.method,
          approvalMode: runner.approvalMode || 'auto_no_approval',
          accessibilityUsed: false,
          screenUnlocked: res.screenUnlocked,
          whatsappAutoClicked: false,
        };

        if (autoAccessibility.saveDeliveryReports || !res.ok) {
          setAutoLogs((prev) => [logEntry, ...prev.slice(0, 299)]);
        }
        setAutoTasks((prev) =>
          prev.map((t) =>
            t.id === runner.taskId
              ? {
                  ...t,
                  sentCount: t.sentCount + (res.ok ? 1 : 0),
                  failedCount: t.failedCount + (res.ok ? 0 : 1),
                }
              : t
          )
        );

        // ONLY mark SIM SMS dispatched today after real SIM send succeeds!
        // Note: does NOT overwrite WhatsApp's dispatchedTodayMap!
        if (res.ok && liveParty) {
          markSimSmsDispatchedToday(liveParty.id);
          if (
            liveParty.smsReminderEnabled &&
            liveParty.smsReminderFrequency &&
            liveParty.smsReminderFrequency !== 'none'
          ) {
            const todayNow = realTodayISO();
            const nextSmsDate = computeNextReminderDate(todayNow, liveParty.smsReminderFrequency);
            void onUpdateParty(liveParty.id, {
              lastSmsSentAt: formatLocalMinuteStamp(new Date()),
              nextSmsReminderDate: nextSmsDate,
            });
          }
        }

        const nextIndex = runner.index + 1;
        if (nextIndex >= runner.recipients.length) {
          setActiveSmsRunner(null);
          setNotifFeedback(
            res.needsManualSmsTap && !res.ok
              ? `تم تجهيز (${runner.recipients.length}) رسالة SMS للشريحة في شريط الإرسال السريع بالأسفل بضغطة واحدة.`
              : `اكتمل إرسال (${runner.recipients.length}) رسالة SMS عبر شريحة الهاتف لـ «${runner.taskTitle}» ✓`
          );
        } else {
          setActiveSmsRunner((prev) =>
            prev && prev.taskId === runner.taskId
              ? { ...prev, index: nextIndex, countdown: prev.delaySec }
              : prev
          );
        }
      } finally {
        smsInFlightRef.current = false;
      }
    },
    [
      partyById,
      getPartyCurrencySummaries,
      invoices,
      vouchers,
      settings,
      countryCode,
      autoAccessibility.saveDeliveryReports,
      enqueueManualSmsItem,
      markSimSmsDispatchedToday,
      onUpdateParty,
    ]
  );

  // Clean 1-second timer for independent SIM SMS runner
  useEffect(() => {
    if (!activeSmsRunner || activeSmsRunner.paused) return;
    if (activeSmsRunner.countdown <= 0) {
      void executeCurrentSmsRecipient(activeSmsRunner);
      return;
    }
    const timer = window.setTimeout(() => {
      setActiveSmsRunner((prev) =>
        prev && !prev.paused ? { ...prev, countdown: Math.max(0, prev.countdown - 1) } : prev
      );
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [activeSmsRunner, executeCurrentSmsRecipient]);

  // =========================================================================
  // RUNNER 2: INDEPENDENT WHATSAPP / CALL EXECUTOR (SEPARATE FROM SIM SMS)
  // =========================================================================
  const executeCurrentRunnerRecipient = useCallback(
    async (runner: ActiveRunnerState) => {
      if (waInFlightRef.current) return;
      const recipient = runner.recipients[runner.index];
      if (!recipient) {
        setActiveRunner(null);
        return;
      }
      waInFlightRef.current = true;

      const advanceRunnerQueue = () => {
        const nextIndex = runner.index + 1;
        if (nextIndex >= runner.recipients.length) {
          setActiveRunner(null);
          setNotifFeedback(
            `اكتمل إرسال مهمة واتساب المجدولة «${runner.taskTitle}» لـ ${runner.recipients.length} مستلم ✓`
          );
        } else {
          setActiveRunner((prev) =>
            prev && prev.taskId === runner.taskId
              ? { ...prev, index: nextIndex, countdown: prev.delaySec }
              : prev
          );
        }
      };

      try {
        // Always read freshest state refs at exact dispatch time (zero stale closure balances/names)
        const latestParties = partiesRef.current;
        const latestInvoices = invoicesRef.current;
        const latestVouchers = vouchersRef.current;
        const latestSettings = settingsRef.current;
        const liveParty = recipient.partyId ? partyByIdRef.current.get(recipient.partyId) || null : null;
        const phoneToUse = (liveParty?.phone || recipient.phone || '').trim();
        const recipientName = liveParty?.name || recipient.name;
        const todayRealNow = realTodayISO();
        const isAutomatedMode = runner.approvalMode !== 'manual_immediate';
        const isWaChannel =
          runner.channel === 'whatsapp' || runner.channel === 'whatsapp_business';

        const freshSummaries = liveParty
          ? computePartyMultiCurrencyStatement(
              liveParty,
              latestInvoices,
              latestVouchers,
              latestSettings,
              {
                includeInvoiceDetails: false,
                includeVoucherDetails: false,
                allParties: latestParties,
              }
            ).currencySummaries
          : [];

        // Guard 1: Skip duplicate same-day automated WhatsApp reminders before dispatch
        if (isWaChannel && isAutomatedMode && hasAlreadySentAutoWaToday(liveParty, phoneToUse, todayRealNow)) {
          setAutoLogs((prev) => [
            {
              id: `skip_dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              taskId: runner.taskId,
              taskTitle: runner.taskTitle,
              partyId: recipient.partyId,
              recipientName,
              phone: phoneToUse || 'بدون رقم',
              channel: runner.channel,
              simSlot: runner.simSlot,
              message: 'تم إرسال رسالة تذكير اليوم مسبقاً — تخطي لمنع التكرار (الحد: رسالة واحدة يومياً).',
              status: 'skipped',
              reason: 'مقفل يومياً: تم إرسال تذكير اليوم لهذا العميل مسبقاً ✓',
              timestamp: formatLocalDateTimeStamp(new Date()),
              approvalMode: runner.approvalMode || 'auto_no_approval',
            },
            ...prev.slice(0, 299),
          ]);
          advanceRunnerQueue();
          return;
        }

        // Guard 2: Skip customers whose live balance settled to <= 0 before send
        if (
          isAutomatedMode &&
          liveParty &&
          runner.useLiveBalance &&
          !freshSummaries.some((s) => s.closingBalance > 0.009)
        ) {
          setAutoLogs((prev) => [
            {
              id: `skip_zero_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              taskId: runner.taskId,
              taskTitle: runner.taskTitle,
              partyId: recipient.partyId,
              recipientName,
              phone: phoneToUse || 'بدون رقم',
              channel: runner.channel,
              simSlot: runner.simSlot,
              message: 'تم التخطي تلقائياً لعدم وجود رصيد مستحق بعد تحديث البيانات.',
              status: 'skipped',
              reason: 'الرصيد الفعلي صفر أو دائن بعد آخر مزامنة ✓',
              timestamp: formatLocalDateTimeStamp(new Date()),
              approvalMode: runner.approvalMode || 'auto_no_approval',
            },
            ...prev.slice(0, 299),
          ]);
          advanceRunnerQueue();
          return;
        }

        const message = renderUnmixedAutoTextMessage(
          runner.messageTemplate,
          {
            name: recipientName,
            party: liveParty,
            summaries: freshSummaries,
            customBalanceText: runner.useLiveBalance ? undefined : recipient.customBalanceText,
            invoices: latestInvoices,
            vouchers: latestVouchers,
          },
          latestSettings
        );

        let liveBg = getCachedBackgroundWaStatus();
        if (isWaChannel && !liveBg.connected) {
          liveBg = await fetchBackgroundWaStatus();
        }
        const liveBgConnected = liveBg.connected || liveBg.hasSavedSession;

        if (isWaChannel && !liveBgConnected && getStrictBackgroundWaOnly()) {
          setActiveRunner((prev) =>
            prev && prev.taskId === runner.taskId ? { ...prev, paused: true } : prev
          );
          requestExpandBackgroundWaPanel();
          setNotifFeedback(
            'تم إيقاف جدولة واتساب مؤقتاً لأن واتساب بالخلفية غير مربوط حالياً — اربط رقمك مرة واحدة ثم اضغط استئناف (جدولة SMS الشريحة تستمر بشكل منفصل).'
          );
          return;
        }

        const dedupeKeys = buildDailyWaDedupeKeys(liveParty?.id || recipient.partyId, phoneToUse);
        if (isWaChannel && isAutomatedMode && dedupeKeys.length > 0) {
          markDailyWaDispatchedKeys(todayRealNow, dedupeKeys, formatLocalDateTimeStamp());
          if (liveParty?.id) attemptedWaPartyKeysRef.current.add(`${todayRealNow}:${liveParty.id}`);
          const normPhone = normalizeWhatsAppPhone(phoneToUse, countryCode);
          if (normPhone) attemptedWaPartyKeysRef.current.add(`${todayRealNow}:phone:${normPhone}`);
        }

        let res: ReturnType<typeof dispatchAutoTextMessage>;
        let alreadySentOnServer = false;
        if (isWaChannel && liveBgConnected) {
          const normPhone = normalizeWhatsAppPhone(phoneToUse, countryCode);
          const bgRes = await sendBackgroundWaMessage(
            phoneToUse,
            message,
            countryCode,
            {
              skipConfirm: runner.approvalMode === 'approved',
              recipientLabel: recipientName,
              ...(isAutomatedMode
                ? {
                    autoDedupe: {
                      kind: 'debt_reminder',
                      dateKey: todayRealNow,
                      recipientKey: liveParty?.id || recipient.partyId || normPhone || phoneToUse,
                    },
                  }
                : {}),
            }
          );
          alreadySentOnServer = Boolean(bgRes.alreadySentToday);
          if (isAutomatedMode && !bgRes.ok && !alreadySentOnServer && dedupeKeys.length > 0) {
            clearDailyWaDispatchedKeys(todayRealNow, dedupeKeys);
          }
          res = {
            ok: bgRes.ok,
            phone: bgRes.phone,
            method: 'واتساب بالخلفية (تلقائي بدون فتح التطبيق)',
            reason: alreadySentOnServer
              ? bgRes.error || 'تم إرسال تذكير اليوم لهذا العميل مسبقاً (الحد: رسالة واحدة يومياً).'
              : bgRes.ok
              ? 'تم الإرسال تلقائياً عبر واتساب بالخلفية (بدون فتح التطبيق) ✓'
              : bgRes.error || 'تعذر الإرسال عبر واتساب بالخلفية.',
            accessibilityUsed: false,
            screenUnlocked: false,
            whatsappAutoClicked: bgRes.ok,
          };
        } else {
          res = dispatchAutoTextMessage({
            phone: phoneToUse,
            message,
            channel: runner.channel,
            simSlot: runner.simSlot,
            countryCode,
            automated: true,
            accessibilityOptions: {
              accessibilityEnabled:
                runner.useAccessibilityAutoSend ?? autoAccessibility.accessibilityEnabled,
              wakeAndUnlockScreen:
                runner.wakeAndUnlockScreen ?? autoAccessibility.wakeAndUnlockScreen,
              whatsappAutoClickSend: autoAccessibility.whatsappAutoClickSend,
              requestPinWhenLocked: autoAccessibility.requestPinWhenLocked,
              screenUnlockPin: autoAccessibility.screenUnlockPin,
            },
          });
          if (isWaChannel && isAutomatedMode && !res.ok && dedupeKeys.length > 0) {
            clearDailyWaDispatchedKeys(todayRealNow, dedupeKeys);
          }
        }

        const stamp = formatLocalDateTimeStamp(new Date());
        const logEntry: AutoTextLogEntry = {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          taskId: runner.taskId,
          taskTitle: runner.taskTitle,
          partyId: recipient.partyId,
          recipientName,
          phone: res.phone,
          channel: runner.channel,
          simSlot: runner.simSlot,
          message,
          status: alreadySentOnServer ? 'skipped' : res.ok ? 'sent' : 'failed',
          reason: res.reason,
          timestamp: stamp,
          deliveryMethod: res.method,
          approvalMode: runner.approvalMode || 'auto_no_approval',
          accessibilityUsed: res.accessibilityUsed,
          screenUnlocked: res.screenUnlocked,
          whatsappAutoClicked: res.whatsappAutoClicked,
        };

        if (autoAccessibility.saveDeliveryReports || !res.ok) {
          setAutoLogs((prev) => [logEntry, ...prev.slice(0, 299)]);
        }
        setAutoTasks((prev) =>
          prev.map((t) =>
            t.id === runner.taskId
              ? {
                  ...t,
                  sentCount: t.sentCount + (res.ok ? 1 : 0),
                  failedCount: t.failedCount + (!res.ok && !alreadySentOnServer ? 1 : 0),
                }
              : t
          )
        );

        if (res.ok || alreadySentOnServer) {
          markWaDispatchedToday(liveParty?.id || recipient.partyId || '', phoneToUse);
          if (liveParty) {
            try {
              await handleMarkReminderDispatched(liveParty);
            } catch {
              // do not interrupt queue if Firestore update transiently fails
            }
          }
        }

        advanceRunnerQueue();
      } finally {
        waInFlightRef.current = false;
      }
    },
    [
      autoAccessibility,
      countryCode,
      hasAlreadySentAutoWaToday,
      buildDailyWaDedupeKeys,
      markWaDispatchedToday,
      handleMarkReminderDispatched,
    ]
  );

  // Clean 1-second timer for independent WhatsApp runner
  useEffect(() => {
    if (!activeRunner || activeRunner.paused) return;
    if (activeRunner.countdown <= 0) {
      void executeCurrentRunnerRecipient(activeRunner);
      return;
    }
    const timer = window.setTimeout(() => {
      setActiveRunner((prev) =>
        prev && !prev.paused ? { ...prev, countdown: Math.max(0, prev.countdown - 1) } : prev
      );
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [activeRunner, executeCurrentRunnerRecipient]);

  // =========================================================================
  // WATCHER 1: DUE AUTOTEXT SCHEDULED TASKS (ALWAYS CONFIRM YES/NO FIRST!)
  // =========================================================================
  useEffect(() => {
    if (!startupAutoGateReady) return;
    if (pendingConfirmTask || schedulerConfirmInFlightRef.current) return;
    // Skip Friday (يوم الجمعة) for all automatic scheduled tasks
    if (isFridayLocal(new Date(nowMs))) return;

    // 1A. Check due SIM SMS tasks independently (Phone / Native SIM APK only, never blocked by WhatsApp!)
    const canRunSimSmsHere = isPhoneDevice() || Boolean(getNativeAndroidSmsBridge());
    if (canRunSimSmsHere && !activeSmsRunner) {
      const dueSmsTask = autoTasks.find((t) => {
        if (t.channel !== 'sms') return false;
        if (!t.enabled || t.status !== 'pending' || t.recipients.length === 0) return false;
        const scheduledTime = new Date(t.scheduledAt).getTime();
        return !Number.isNaN(scheduledTime) && scheduledTime <= nowMs;
      });
      if (dueSmsTask) {
        schedulerConfirmInFlightRef.current = true;
        const firstRec = dueSmsTask.recipients[0];
        const firstParty = firstRec?.partyId ? partyByIdRef.current.get(firstRec.partyId) || null : null;
        const previewMsg = firstRec
          ? stripWhatsAppFormattingForSms(
              renderUnmixedAutoTextMessage(
                dueSmsTask.messageTemplate,
                {
                  name: firstParty?.name || firstRec.name,
                  party: firstParty,
                  summaries: firstParty ? getPartyCurrencySummaries(firstParty) : [],
                  customBalanceText: dueSmsTask.useLiveBalance ? undefined : firstRec.customBalanceText,
                  invoices: invoicesRef.current,
                  vouchers: vouchersRef.current,
                },
                settingsRef.current,
                { forSms: true }
              ),
              SINGLE_SMS_MAX_CHARS
            )
          : dueSmsTask.messageTemplate;

        void requestSendConfirmation({
          channel: 'sms',
          channelLabel: 'مهمة SMS مجدولة عبر الشريحة',
          title: `حان موعد مهمة SMS «${dueSmsTask.title}» — هل تريد الإرسال؟`,
          recipientLabel:
            dueSmsTask.recipients.length === 1
              ? firstRec.name
              : `${dueSmsTask.recipients.length} مستلم`,
          recipientPhone: dueSmsTask.recipients.length === 1 ? firstRec.phone : undefined,
          recipientCount: dueSmsTask.recipients.length,
          recipientsPreview: dueSmsTask.recipients
            .slice(0, 5)
            .map((r) => `${r.name}${r.phone ? ` (${r.phone})` : ''}`),
          previewText: previewMsg,
          isAutomatic: true,
          isScheduled: true,
          dedupeKey: `due_sms_${dueSmsTask.id}_${dueSmsTask.scheduledAt}`,
        })
          .then((approved) => {
            if (approved) {
              startSmsRunnerForTask(dueSmsTask, 'approved', true);
            } else {
              advanceTaskAfterTrigger(dueSmsTask);
              setNotifFeedback(`تم إلغاء إرسال مهمة SMS «${dueSmsTask.title}» بناءً على اختيارك.`);
            }
          })
          .finally(() => {
            schedulerConfirmInFlightRef.current = false;
          });
        return;
      }
    }

    // 1B. Check due WhatsApp / Call / Both tasks independently
    if (canRunBgOnThisDevice && !activeRunner) {
      const dueWaTask = autoTasks.find((t) => {
        if (t.channel === 'sms') return false;
        if (!t.enabled || t.status !== 'pending' || t.recipients.length === 0) return false;
        const scheduledTime = new Date(t.scheduledAt).getTime();
        return !Number.isNaN(scheduledTime) && scheduledTime <= nowMs;
      });
      if (dueWaTask) {
        const todayReal = realTodayISO();
        const remainingRecipients = dueWaTask.recipients.filter((rec) => {
          const p = rec.partyId ? partyByIdRef.current.get(rec.partyId) || null : null;
          return !hasAlreadySentAutoWaToday(p, rec.phone, todayReal);
        });
        if (remainingRecipients.length === 0) {
          advanceTaskAfterTrigger(dueWaTask);
          return;
        }

        schedulerConfirmInFlightRef.current = true;
        const firstRec = remainingRecipients[0];
        const firstParty = firstRec?.partyId ? partyByIdRef.current.get(firstRec.partyId) || null : null;
        const previewMsg = firstRec
          ? renderUnmixedAutoTextMessage(
              dueWaTask.messageTemplate,
              {
                name: firstParty?.name || firstRec.name,
                party: firstParty,
                summaries: firstParty ? getPartyCurrencySummaries(firstParty) : [],
                customBalanceText: dueWaTask.useLiveBalance ? undefined : firstRec.customBalanceText,
                invoices: invoicesRef.current,
                vouchers: vouchersRef.current,
              },
              settingsRef.current
            )
          : dueWaTask.messageTemplate;

        void requestSendConfirmation({
          channel: 'whatsapp',
          channelLabel:
            dueWaTask.channel === 'both' ? 'مهمة واتساب + SMS مجدولة' : 'مهمة واتساب مجدولة',
          title: `حان موعد مهمة «${dueWaTask.title}» — هل تريد الإرسال الآن؟`,
          recipientLabel:
            remainingRecipients.length === 1
              ? firstRec.name
              : `${remainingRecipients.length} مستلم`,
          recipientPhone: remainingRecipients.length === 1 ? firstRec.phone : undefined,
          recipientCount: remainingRecipients.length,
          recipientsPreview: remainingRecipients
            .slice(0, 5)
            .map((r) => `${r.name}${r.phone ? ` (${r.phone})` : ''}`),
          previewText: previewMsg,
          isAutomatic: true,
          isScheduled: true,
          dedupeKey: `due_wa_${dueWaTask.id}_${dueWaTask.scheduledAt}`,
        })
          .then((approved) => {
            if (approved) {
              startRunnerForTask({ ...dueWaTask, recipients: remainingRecipients }, 'approved');
            } else {
              advanceTaskAfterTrigger(dueWaTask);
              setNotifFeedback(`تم إلغاء إرسال مهمة «${dueWaTask.title}» بناءً على اختيارك.`);
            }
          })
          .finally(() => {
            schedulerConfirmInFlightRef.current = false;
          });
      }
    }
  }, [
    startupAutoGateReady,
    nowMs,
    autoTasks,
    activeRunner,
    activeSmsRunner,
    pendingConfirmTask,
    canRunBgOnThisDevice,
    startRunnerForTask,
    startSmsRunnerForTask,
    hasAlreadySentAutoWaToday,
    advanceTaskAfterTrigger,
    getPartyCurrencySummaries,
  ]);

  // =========================================================================
  // WATCHER 2: INDEPENDENT WHATSAPP PER-CUSTOMER SCHEDULE (WHATSAPP ONLY)
  // =========================================================================
  useEffect(() => {
    if (!startupAutoGateReady) return;
    if (!canRunBgOnThisDevice) return;
    if (
      !customerAutoSchedule.enabled ||
      activeRunner ||
      pendingConfirmTask ||
      waScheduleConfirmInFlightRef.current
    ) {
      return;
    }
    const nowDate = new Date(nowMs);
    const activeRepeatConfig = {
      whatsappRepeatMode: customerAutoSchedule.repeatMode || settingsRef.current.autoSchedule?.whatsappRepeatMode || 'daily',
      whatsappRepeatWeekDays:
        customerAutoSchedule.repeatWeekDays || settingsRef.current.autoSchedule?.whatsappRepeatWeekDays,
      whatsappRepeatEveryDays:
        customerAutoSchedule.repeatEveryDays || settingsRef.current.autoSchedule?.whatsappRepeatEveryDays,
    };
    if (!isAutoSendDayAllowed(activeRepeatConfig, nowDate)) return;
    // Skip Friday (يوم الجمعة) when running in default daily mode
    if (activeRepeatConfig.whatsappRepeatMode === 'daily' && isFridayLocal(nowDate)) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const currentHHMM = `${pad(nowDate.getHours())}:${pad(nowDate.getMinutes())}`;
    if (currentHHMM < customerAutoSchedule.sendTime) return;

    const todayReal = realTodayISO();
    const seenPhonesThisBatch = new Set<string>();
    const dueToDispatch = dueCustomerList.filter((p) => {
      if (!isValidAutoTextPhone(p.phone, countryCode)) return false;
      const normPhone = normalizeWhatsAppPhone(p.phone || '', countryCode);
      if (normPhone && seenPhonesThisBatch.has(normPhone)) return false;
      if (hasAlreadySentAutoWaToday(p, p.phone, todayReal)) return false;
      if (normPhone) seenPhonesThisBatch.add(normPhone);
      return true;
    });
    if (dueToDispatch.length === 0) return;

    dueToDispatch.forEach((p) => {
      attemptedWaPartyKeysRef.current.add(`${todayReal}:${p.id}`);
      const normPhone = normalizeWhatsAppPhone(p.phone || '', countryCode);
      if (normPhone) attemptedWaPartyKeysRef.current.add(`${todayReal}:phone:${normPhone}`);
    });

    const recipients: AutoTextRecipient[] = dueToDispatch.map((p) => ({
      id: p.id,
      partyId: p.id,
      name: p.name,
      phone: p.phone || '',
    }));

    const autoDueTask: AutoTextTask = {
      id: `auto_wa_due_${Date.now()}`,
      title: `جدولة واتساب التلقائية للمستحقين (${recipients.length} عميل)`,
      channel: customerAutoSchedule.channel,
      simSlot: 'default',
      messageTemplate: debtTemplate,
      recipients,
      scheduledAt: formatLocalDateTimeInput(nowDate),
      repeatMode: 'once',
      repeatWeekDays: [],
      repeatMonthDays: [],
      repeatEveryDays: 1,
      delaySec: customerAutoSchedule.delaySec,
      askBeforeSending: true,
      useAccessibilityAutoSend: true,
      wakeAndUnlockScreen: true,
      useLiveBalance: true,
      enabled: false,
      status: 'completed',
      createdAt: nowDate.toISOString(),
      sentCount: 0,
      failedCount: 0,
    };

    const firstParty = dueToDispatch[0];
    const samplePreview = firstParty
      ? renderUnmixedAutoTextMessage(
          debtTemplate,
          {
            name: firstParty.name,
            party: firstParty,
            summaries: getPartyCurrencySummaries(firstParty),
            invoices: invoicesRef.current,
            vouchers: vouchersRef.current,
          },
          settingsRef.current
        )
      : debtTemplate;

    waScheduleConfirmInFlightRef.current = true;
    void requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'جدولة واتساب التلقائية',
      title: `هل تريد إرسال تذكيرات واتساب التلقائية إلى (${recipients.length}) عميل مستحق؟`,
      recipientLabel:
        recipients.length === 1 ? recipients[0].name : `${recipients.length} عميل مستحق اليوم`,
      recipientPhone: recipients.length === 1 ? recipients[0].phone : undefined,
      recipientCount: recipients.length,
      recipientsPreview: recipients
        .slice(0, 5)
        .map((r) => `${r.name}${r.phone ? ` (${r.phone})` : ''}`),
      previewText: samplePreview,
      isAutomatic: true,
      isScheduled: true,
      dedupeKey: `wa_auto_sched_${todayReal}_${customerAutoSchedule.sendTime}`,
    })
      .then((approved) => {
        if (approved) {
          startRunnerForTask(autoDueTask, 'approved');
          setNotifFeedback(
            `بدء جدولة واتساب التلقائية لـ ${recipients.length} عميل مستحق اليوم ✓`
          );
        } else {
          setNotifFeedback('تم إلغاء الإرسال التلقائي عبر واتساب لهذا اليوم بناءً على اختيارك.');
        }
      })
      .finally(() => {
        waScheduleConfirmInFlightRef.current = false;
      });
  }, [
    startupAutoGateReady,
    nowMs,
    customerAutoSchedule,
    dueCustomerList,
    activeRunner,
    pendingConfirmTask,
    countryCode,
    canRunBgOnThisDevice,
    debtTemplate,
    startRunnerForTask,
    hasAlreadySentAutoWaToday,
    getPartyCurrencySummaries,
  ]);

  // Evaluate per-customer Call & WhatsApp system notifications (like WhatsApp alerts with sound/vibration)
  useEffect(() => {
    if (!onUpdateParty || parties.length === 0) return;
    const updates = evaluateDueCustomerReminders(parties, nowMs, true);
    if (updates.length === 0) return;
    for (const upd of updates) {
      void onUpdateParty(upd.partyId, { customReminders: upd.customReminders });
    }
  }, [nowMs, parties, onUpdateParty]);

  // =========================================================================
  // WATCHER 3: INDEPENDENT PHONE SIM SMS PER-CUSTOMER SCHEDULE (SIM SMS ONLY!)
  // Completely decoupled from WhatsApp — runs on its own time, SIM slot, and tracker!
  // =========================================================================
  useEffect(() => {
    if (!startupAutoGateReady) return;
    const canRunSimSmsHere = isPhoneDevice() || Boolean(getNativeAndroidSmsBridge());
    if (!canRunSimSmsHere) return;
    // Strict opt-in policy: ONLY send automatic SMS when enabled AND strictly to accounts
    // where the user explicitly turned on SMS (p.smsReminderEnabled === true).
    if (
      !simSmsAutoSchedule.enabled ||
      dueSmsCustomerList.length === 0 ||
      activeSmsRunner ||
      pendingConfirmTask ||
      smsScheduleConfirmInFlightRef.current
    ) {
      return;
    }

    const nowDate = new Date(nowMs);
    // Skip Friday (يوم الجمعة) for automatic SIM SMS reminders
    if (isFridayLocal(nowDate)) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const currentHHMM = `${pad(nowDate.getHours())}:${pad(nowDate.getMinutes())}`;
    if (currentHHMM < simSmsAutoSchedule.sendTime) return;

    const todayReal = realTodayISO();
    const dueSmsTargets = dueSmsCustomerList.filter((p) => {
      if (!p.smsReminderEnabled || !p.smsReminderFrequency || p.smsReminderFrequency === 'none') {
        return false;
      }
      if (!isValidAutoTextPhone(p.phone, countryCode)) return false;
      // Independent SIM SMS daily tracker — NOT blocked by WhatsApp sends!
      if (simSmsAutoSchedule.dispatchedTodayMap[p.id] === todayReal) return false;
      if (extractLocalDateKey(p.lastSmsSentAt) === todayReal) return false;
      if (attemptedSmsPartyKeysRef.current.has(`${todayReal}:${p.id}`)) return false;
      return true;
    });
    if (dueSmsTargets.length === 0) return;

    dueSmsTargets.forEach((p) => {
      attemptedSmsPartyKeysRef.current.add(`${todayReal}:${p.id}`);
    });

    const recipients: AutoTextRecipient[] = dueSmsTargets.map((p) => ({
      id: p.id,
      partyId: p.id,
      name: p.name,
      phone: p.phone || '',
    }));

    const templateToUse = simSmsAutoSchedule.messageTemplate || DEFAULT_SIM_SMS_DEBT_TEMPLATE;
    const autoSimSmsTask: AutoTextTask = {
      id: `auto_sim_sms_${Date.now()}`,
      title: `جدولة SMS للحسابات المحددة (${recipients.length} عميل)`,
      channel: 'sms',
      simSlot: simSmsAutoSchedule.simSlot,
      messageTemplate: templateToUse,
      recipients,
      scheduledAt: formatLocalDateTimeInput(nowDate),
      repeatMode: 'once',
      repeatWeekDays: [],
      repeatMonthDays: [],
      repeatEveryDays: 1,
      delaySec: simSmsAutoSchedule.delaySec,
      askBeforeSending: true,
      useAccessibilityAutoSend: false,
      wakeAndUnlockScreen: true,
      useLiveBalance: true,
      enabled: false,
      status: 'completed',
      createdAt: nowDate.toISOString(),
      sentCount: 0,
      failedCount: 0,
    };

    const firstSmsParty = dueSmsTargets[0];
    const sampleSmsPreview = firstSmsParty
      ? stripWhatsAppFormattingForSms(
          renderUnmixedAutoTextMessage(
            templateToUse,
            {
              name: firstSmsParty.name,
              party: firstSmsParty,
              summaries: getPartyCurrencySummaries(firstSmsParty),
              invoices: invoicesRef.current,
              vouchers: vouchersRef.current,
            },
            settingsRef.current,
            { forSms: true }
          ),
          SINGLE_SMS_MAX_CHARS
        )
      : templateToUse;

    smsScheduleConfirmInFlightRef.current = true;
    void requestSendConfirmation({
      channel: 'sms',
      channelLabel: 'جدولة SMS عبر الشريحة',
      title: `هل تريد إرسال (${recipients.length}) رسالة SMS عبر شريحة الهاتف؟`,
      recipientLabel:
        recipients.length === 1 ? recipients[0].name : `${recipients.length} عميل محدد`,
      recipientPhone: recipients.length === 1 ? recipients[0].phone : undefined,
      recipientCount: recipients.length,
      recipientsPreview: recipients
        .slice(0, 5)
        .map((r) => `${r.name}${r.phone ? ` (${r.phone})` : ''}`),
      previewText: sampleSmsPreview,
      isAutomatic: true,
      isScheduled: true,
      dedupeKey: `sms_auto_sched_${todayReal}_${simSmsAutoSchedule.sendTime}`,
    })
      .then((approved) => {
        if (approved) {
          startSmsRunnerForTask(autoSimSmsTask, 'approved', false);
          setNotifFeedback(
            `بدء إرسال SMS للحسابات المحددة يدوياً فقط (${recipients.length} عميل) ✓`
          );
        } else {
          setNotifFeedback('تم إلغاء الإرسال التلقائي عبر رسائل SMS بناءً على اختيارك.');
        }
      })
      .finally(() => {
        smsScheduleConfirmInFlightRef.current = false;
      });
  }, [
    startupAutoGateReady,
    nowMs,
    simSmsAutoSchedule,
    dueSmsCustomerList,
    activeSmsRunner,
    pendingConfirmTask,
    countryCode,
    startSmsRunnerForTask,
    getPartyCurrencySummaries,
  ]);

  const runSimSmsNowForTargets = useCallback(
    (targets: Party[], titleOverride?: string) => {
      if (!isPhoneDevice() && !getNativeAndroidSmsBridge()) {
        setNotifFeedback('إرسال الرسائل النصية SMS متاح عبر الهاتف فقط.');
        return;
      }
      const valid = targets.filter((p) => isValidAutoTextPhone(p.phone, countryCode));
      if (valid.length === 0) {
        setNotifFeedback('لا يوجد عملاء بأرقام هواتف صالحة لإرسال رسائل SMS عبر الشريحة.');
        return;
      }
      const recipients: AutoTextRecipient[] = valid.map((p) => ({
        id: p.id,
        partyId: p.id,
        name: p.name,
        phone: p.phone || '',
      }));
      const task: AutoTextTask = {
        id: `manual_sim_sms_${Date.now()}`,
        title: titleOverride || `إرسال SMS عبر الشريحة (${valid.length} عميل)`,
        channel: 'sms',
        simSlot: simSmsAutoSchedule.simSlot,
        messageTemplate: simSmsAutoSchedule.messageTemplate || DEFAULT_SIM_SMS_DEBT_TEMPLATE,
        recipients,
        scheduledAt: formatLocalDateTimeInput(new Date()),
        repeatMode: 'once',
        repeatWeekDays: [],
        repeatMonthDays: [],
        repeatEveryDays: 1,
        delaySec: simSmsAutoSchedule.delaySec,
        askBeforeSending: false,
        useAccessibilityAutoSend: false,
        wakeAndUnlockScreen: true,
        useLiveBalance: true,
        enabled: false,
        status: 'completed',
        createdAt: new Date().toISOString(),
        sentCount: 0,
        failedCount: 0,
      };
      startSmsRunnerForTask(task, 'manual_immediate', false);
    },
    [countryCode, simSmsAutoSchedule, startSmsRunnerForTask]
  );

  // =========================================================================
  // OMAR (777853253) DAILY ALL-CUSTOMERS BALANCES & PHONES REPORT DISPATCHER
  // =========================================================================
  const buildOmarAllCustomersReportText = useCallback((): string => {
    return buildAllCustomersBalancesAndPhonesReportMessage({
      parties,
      getPartySummaries: getPartyCurrencySummaries,
      settings,
      includeZeroBalance: omarDailySchedule.includeZeroBalance,
      recipientName: omarDailySchedule.recipientName || OMAR_DAILY_REPORT_NAME,
      recipientPhone: omarDailySchedule.recipientPhone || OMAR_DAILY_REPORT_PHONE,
      dateISO: realTodayISO(),
    });
  }, [parties, getPartyCurrencySummaries, settings, omarDailySchedule]);

  const buildOmarAllCustomersPdf = useCallback(async () => {
    const targetPhone =
      (omarDailySchedule.recipientPhone || '').trim() || OMAR_DAILY_REPORT_PHONE;
    const targetName =
      (omarDailySchedule.recipientName || '').trim() || OMAR_DAILY_REPORT_NAME;
    return generateAllCustomersReportPdfFile({
      parties,
      getPartySummaries: getPartyCurrencySummaries,
      settings,
      includeZeroBalance: omarDailySchedule.includeZeroBalance,
      recipientName: targetName,
      recipientPhone: targetPhone,
      dateISO: realTodayISO(),
    });
  }, [parties, getPartyCurrencySummaries, settings, omarDailySchedule]);

  const downloadOmarCustomersPdfNow = useCallback(async (): Promise<boolean> => {
    setSendingOmarReport(true);
    try {
      const pdf = await buildOmarAllCustomersPdf();
      const channel = await savePdfDocumentToDevice(pdf.blob, pdf.blobUrl, pdf.filename);
      window.setTimeout(() => URL.revokeObjectURL(pdf.blobUrl), 60_000);
      setNotifFeedback(
        channel === 'native'
          ? `تم حفظ ملف PDF لبيانات العملاء (${pdf.pageCount} ${pdf.pageCount === 1 ? 'صفحة' : 'صفحات'}) في التنزيلات/AMH ✓`
          : channel === 'share'
          ? `تم فتح نافذة حفظ/مشاركة ملف PDF لبيانات العملاء (${pdf.pageCount} ${pdf.pageCount === 1 ? 'صفحة' : 'صفحات'}) ✓`
          : `تم تحميل ملف PDF لبيانات العملاء (${pdf.filename} — ${pdf.pageCount} ${pdf.pageCount === 1 ? 'صفحة' : 'صفحات'}) بنجاح ✓`
      );
      return true;
    } catch (err) {
      setNotifFeedback(
        `تعذر تجهيز ملف PDF لبيانات العملاء: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
      );
      return false;
    } finally {
      setSendingOmarReport(false);
    }
  }, [buildOmarAllCustomersPdf]);

  const sendOmarDailyReportNow = useCallback(
    async (options?: {
      mode?: 'auto_silent' | 'manual_whatsapp' | 'manual_sms';
    }): Promise<boolean> => {
      if (omarInFlightRef.current) return false;
      const mode = options?.mode || 'manual_whatsapp';
      if (mode === 'auto_silent' && !canRunBgOnThisDevice) {
        return false;
      }
      if (mode === 'manual_sms' && !isPhoneDevice() && !getNativeAndroidSmsBridge()) {
        setNotifFeedback('إرسال الرسائل النصية SMS متاح عبر الهاتف فقط.');
        return false;
      }
      const targetPhone =
        (omarDailySchedule.recipientPhone || '').trim() || OMAR_DAILY_REPORT_PHONE;
      const targetName =
        (omarDailySchedule.recipientName || '').trim() || OMAR_DAILY_REPORT_NAME;
      const todayReal = realTodayISO();
      const stamp = formatLocalDateTimeStamp(new Date());

      if (mode === 'manual_sms') {
        const fullMessage = buildOmarAllCustomersReportText();
        const cleanSms = stripWhatsAppFormattingForSms(fullMessage);
        const normalized = normalizeWhatsAppPhone(targetPhone, countryCode);
        const approvedSms = await requestSendConfirmation({
          channel: 'sms',
          channelLabel: 'رسالة نصية SMS',
          title: `هل تريد إرسال كشف كل العملاء عبر SMS إلى ${targetName}؟`,
          recipientLabel: targetName,
          recipientPhone: normalized ? `+${normalized}` : targetPhone,
          previewText: cleanSms,
          isAutomatic: false,
        });
        if (!approvedSms) {
          setNotifFeedback('تم إلغاء إرسال رسالة SMS بناءً على اختيارك.');
          return false;
        }
        const smsUrl = buildSmsUrl(
          normalized ? `+${normalized}` : targetPhone,
          cleanSms,
          countryCode
        );
        suppressBeforeUnloadTemporarily(3000);
        window.location.href = smsUrl;
        setOmarDailySchedule((prev) => ({
          ...prev,
          lastSentDate: todayReal,
          lastSentAt: stamp,
        }));
        setNotifFeedback(
          `تم تجهيز إرسال كشف كل العملاء عبر SMS إلى ${targetName} (${targetPhone}) ✓`
        );
        return true;
      }

      omarInFlightRef.current = true;
      setSendingOmarReport(true);
      try {
        const pdf = await buildOmarAllCustomersPdf();

        const approvedPdf = await requestSendConfirmation({
          channel: 'whatsapp_pdf',
          channelLabel: 'واتساب (ملف PDF)',
          title: `هل تريد إرسال كشف بيانات وأرصدة العملاء PDF إلى ${targetName}؟`,
          recipientLabel: targetName,
          recipientPhone: targetPhone,
          attachmentLabel: pdf.filename,
          previewText: pdf.caption,
          isAutomatic: mode === 'auto_silent',
          isScheduled: mode === 'auto_silent',
          dedupeKey: `omar_daily_pdf_${todayReal}_${mode}`,
        });
        if (!approvedPdf) {
          URL.revokeObjectURL(pdf.blobUrl);
          if (mode !== 'auto_silent') {
            setNotifFeedback('تم إلغاء إرسال ملف PDF إلى واتساب بناءً على اختيارك.');
          }
          return false;
        }

        let currentStatus = getCachedBackgroundWaStatus();
        if (!currentStatus.connected) {
          currentStatus = await fetchBackgroundWaStatus();
        }

        if (currentStatus.connected || currentStatus.hasSavedSession) {
          const res = await sendBackgroundWaDocument(
            targetPhone,
            pdf.blob,
            pdf.filename,
            pdf.caption,
            countryCode,
            { skipConfirm: true }
          );
          const resolvedPhone = res.phone || targetPhone;
          const allOk = Boolean(res.ok);
          const lastError = res.error || 'تعذر إرسال ملف PDF بالخلفية';

          setAutoLogs((prev) => [
            {
              id: `omar_daily_pdf_${Date.now()}`,
              taskId: 'omar_daily_all_customers',
              taskTitle: `ملف PDF لبيانات وأرصدة العملاء اليومي — ${targetName}`,
              recipientName: targetName,
              phone: resolvedPhone,
              channel: 'whatsapp',
              simSlot: 'default',
              message: `[PDF: ${pdf.filename} · ${pdf.pageCount} صفحات]\n${pdf.caption}`,
              status: allOk ? 'sent' : 'failed',
              reason: allOk
                ? `تم إرسال ملف PDF لبيانات العملاء (${pdf.filename}) تلقائياً بالخلفية إلى ${targetName} (${resolvedPhone}) ✓`
                : lastError,
              timestamp: stamp,
              deliveryMethod: 'native_bridge',
              approvalMode: mode === 'auto_silent' ? 'auto_no_approval' : 'manual_immediate',
              accessibilityUsed: false,
              screenUnlocked: false,
              whatsappAutoClicked: allOk,
            },
            ...prev.slice(0, 299),
          ]);

          if (allOk) {
            URL.revokeObjectURL(pdf.blobUrl);
            setOmarDailySchedule((prev) => ({
              ...prev,
              lastSentDate: todayReal,
              lastSentAt: stamp,
            }));
            setNotifFeedback(
              `تم إرسال ملف PDF لبيانات العملاء (${pdf.filename}) بالخلفية إلى ${targetName} (${resolvedPhone}) بنجاح ✓`
            );
            return true;
          }

          if (mode === 'auto_silent') {
            URL.revokeObjectURL(pdf.blobUrl);
            return false;
          }
        }

        // Manual fallback when background WhatsApp is not connected:
        // Share PDF file directly (Android/Web Share) or download PDF + open WhatsApp chat to attach it (never send raw text dump).
        if (mode !== 'auto_silent') {
          if (
            typeof navigator !== 'undefined' &&
            typeof navigator.share === 'function' &&
            typeof navigator.canShare === 'function' &&
            navigator.canShare({ files: [pdf.file] })
          ) {
            try {
              await navigator.share({
                title: `كشف بيانات العملاء — ${targetName}`,
                text: pdf.caption,
                files: [pdf.file],
              });
              window.setTimeout(() => URL.revokeObjectURL(pdf.blobUrl), 30_000);
              setOmarDailySchedule((prev) => ({
                ...prev,
                lastSentDate: todayReal,
                lastSentAt: stamp,
              }));
              setNotifFeedback(
                `تم فتح نافذة مشاركة ملف PDF (${pdf.filename}) مباشرة إلى واتساب ${targetName} (${targetPhone}) ✓`
              );
              return true;
            } catch (shareErr) {
              if (shareErr instanceof Error && shareErr.name === 'AbortError') {
                window.setTimeout(() => URL.revokeObjectURL(pdf.blobUrl), 15_000);
                setNotifFeedback('تم إلغاء مشاركة ملف PDF.');
                return false;
              }
              // Retry files-only share for Android WhatsApp compatibility
              try {
                await navigator.share({ files: [pdf.file] });
                window.setTimeout(() => URL.revokeObjectURL(pdf.blobUrl), 30_000);
                setOmarDailySchedule((prev) => ({
                  ...prev,
                  lastSentDate: todayReal,
                  lastSentAt: stamp,
                }));
                setNotifFeedback(
                  `تم فتح نافذة مشاركة ملف PDF (${pdf.filename}) مباشرة إلى واتساب ${targetName} (${targetPhone}) ✓`
                );
                return true;
              } catch (retryErr) {
                if (retryErr instanceof Error && retryErr.name === 'AbortError') {
                  window.setTimeout(() => URL.revokeObjectURL(pdf.blobUrl), 15_000);
                  setNotifFeedback('تم إلغاء مشاركة ملف PDF.');
                  return false;
                }
              }
              // Fall through to native save / PDF download + WhatsApp chat
            }
          }

          const saveChannel = await savePdfDocumentToDevice(pdf.blob, pdf.blobUrl, pdf.filename);
          window.setTimeout(() => URL.revokeObjectURL(pdf.blobUrl), 60_000);

          if (getStrictBackgroundWaOnly()) {
            requestExpandBackgroundWaPanel();
            setNotifFeedback(
              `تم حفظ ملف PDF (${pdf.filename}) على الجهاز — اربط واتساب بالخلفية مرة واحدة من الأعلى لإرساله تلقائياً إلى ${targetName} (${targetPhone}) بدلاً من النص.`
            );
            return false;
          }
          openInstalledWhatsAppApp(targetPhone, pdf.caption, countryCode);
          setOmarDailySchedule((prev) => ({
            ...prev,
            lastSentDate: todayReal,
            lastSentAt: stamp,
          }));
          setNotifFeedback(
            saveChannel === 'native'
              ? `تم حفظ ملف PDF في التنزيلات/AMH وفتح محادثة ${targetName} (${targetPhone}) لإرفاقه ✓`
              : `تم تحميل ملف PDF (${pdf.filename}) وفتح محادثة ${targetName} (${targetPhone}) لإرفاقه ✓`
          );
          return true;
        }
        URL.revokeObjectURL(pdf.blobUrl);
        return false;
      } catch (err) {
        if (mode !== 'auto_silent') {
          setNotifFeedback(
            `تعذر إنشاء أو إرسال ملف PDF لبيانات العملاء: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
          );
        }
        return false;
      } finally {
        omarInFlightRef.current = false;
        setSendingOmarReport(false);
      }
    },
    [omarDailySchedule, buildOmarAllCustomersPdf, buildOmarAllCustomersReportText, countryCode]
  );

  // WATCHER 4: Daily automatic dispatch of ALL customers + balances + phones to Omar (777853253)
  // Policy: Automatic WhatsApp runs strictly on Computer (!isPhoneDevice())
  useEffect(() => {
    if (!startupAutoGateReady) return;
    if (!canRunBgOnThisDevice) return;
    if (!omarDailySchedule.enabled || omarInFlightRef.current) return;
    const customerCount = parties.filter((p) => p.partyType !== 'supplier').length;
    if (customerCount === 0) return;

    const nowDate = new Date(nowMs);
    // Skip Friday (يوم الجمعة) for automatic daily report dispatch
    if (isFridayLocal(nowDate)) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const currentHHMM = `${pad(nowDate.getHours())}:${pad(nowDate.getMinutes())}`;
    if (currentHHMM < (omarDailySchedule.sendTime || '20:00')) return;

    const todayReal = realTodayISO();
    if (omarDailySchedule.lastSentDate === todayReal) return;
    const attemptKey = `${todayReal}:${omarDailySchedule.sendTime}:${omarDailySchedule.recipientPhone}`;
    if (attemptedOmarDateRef.current.has(attemptKey)) return;

    attemptedOmarDateRef.current.add(attemptKey);
    void sendOmarDailyReportNow({ mode: 'auto_silent' });
  }, [startupAutoGateReady, nowMs, omarDailySchedule, parties, canRunBgOnThisDevice, sendOmarDailyReportNow]);

  const handleConfirmPendingTask = useCallback(
    (action: 'run' | 'snooze15' | 'skip') => {
      if (!pendingConfirmTask) return;
      const task = pendingConfirmTask;
      setPendingConfirmTask(null);
      if (action === 'run') {
        startRunnerForTask(task, 'approved');
      } else if (action === 'snooze15') {
        const snoozed = formatLocalDateTimeInput(new Date(Date.now() + 15 * 60 * 1000));
        setAutoTasks((prev) =>
          prev.map((t) => (t.id === task.id ? { ...t, scheduledAt: snoozed } : t))
        );
      } else {
        const nextRun = computeNextAutoTextRun(task, new Date());
        setAutoTasks((prev) =>
          prev.map((t) =>
            t.id === task.id
              ? {
                  ...t,
                  scheduledAt: nextRun || t.scheduledAt,
                  status: nextRun ? 'pending' : 'completed',
                  enabled: Boolean(nextRun),
                }
              : t
          )
        );
      }
    },
    [pendingConfirmTask, startRunnerForTask]
  );

  const handleRunnerControl = useCallback(
    (action: 'pause' | 'resume' | 'send_now' | 'skip' | 'stop') => {
      if (!activeRunner) return;
      if (action === 'pause') {
        setActiveRunner((prev) => (prev ? { ...prev, paused: true } : null));
      } else if (action === 'resume') {
        setActiveRunner((prev) => (prev ? { ...prev, paused: false } : null));
      } else if (action === 'send_now') {
        setActiveRunner((prev) => (prev ? { ...prev, paused: false, countdown: 0 } : null));
      } else if (action === 'skip') {
        const skippedRec = activeRunner.recipients[activeRunner.index];
        if (skippedRec) {
          setAutoLogs((prev) => [
            {
              id: `skip_${Date.now()}`,
              taskId: activeRunner.taskId,
              taskTitle: activeRunner.taskTitle,
              partyId: skippedRec.partyId,
              recipientName: skippedRec.name,
              phone: skippedRec.phone || 'بدون رقم',
              channel: activeRunner.channel,
              simSlot: activeRunner.simSlot,
              message: activeRunner.messageTemplate,
              status: 'skipped',
              reason: 'تم التخطي يدوياً',
              timestamp: formatLocalDateTimeStamp(new Date()),
            },
            ...prev.slice(0, 299),
          ]);
        }
        const nextIndex = activeRunner.index + 1;
        if (nextIndex >= activeRunner.recipients.length) {
          setActiveRunner(null);
        } else {
          setActiveRunner((prev) =>
            prev ? { ...prev, index: nextIndex, countdown: prev.delaySec } : null
          );
        }
      } else if (action === 'stop') {
        waInFlightRef.current = false;
        setActiveRunner(null);
      }
    },
    [activeRunner]
  );

  const handleSmsRunnerControl = useCallback(
    (action: 'pause' | 'resume' | 'send_now' | 'skip' | 'stop') => {
      if (!activeSmsRunner) return;
      if (action === 'pause') {
        setActiveSmsRunner((prev) => (prev ? { ...prev, paused: true } : null));
      } else if (action === 'resume') {
        refreshNativeSmsStatus();
        setActiveSmsRunner((prev) => (prev ? { ...prev, paused: false } : null));
      } else if (action === 'send_now') {
        setActiveSmsRunner((prev) => (prev ? { ...prev, paused: false, countdown: 0 } : null));
      } else if (action === 'skip') {
        const skippedRec = activeSmsRunner.recipients[activeSmsRunner.index];
        if (skippedRec) {
          setAutoLogs((prev) => [
            {
              id: `skip_sms_${Date.now()}`,
              taskId: activeSmsRunner.taskId,
              taskTitle: activeSmsRunner.taskTitle,
              partyId: skippedRec.partyId,
              recipientName: skippedRec.name,
              phone: skippedRec.phone || 'بدون رقم',
              channel: 'sms',
              simSlot: activeSmsRunner.simSlot,
              message: activeSmsRunner.messageTemplate,
              status: 'skipped',
              reason: 'تم تخطي رسالة الشريحة يدوياً',
              timestamp: formatLocalDateTimeStamp(new Date()),
            },
            ...prev.slice(0, 299),
          ]);
        }
        const nextIndex = activeSmsRunner.index + 1;
        if (nextIndex >= activeSmsRunner.recipients.length) {
          setActiveSmsRunner(null);
        } else {
          setActiveSmsRunner((prev) =>
            prev ? { ...prev, index: nextIndex, countdown: prev.delaySec } : null
          );
        }
      } else if (action === 'stop') {
        smsInFlightRef.current = false;
        setActiveSmsRunner(null);
      }
    },
    [activeSmsRunner, refreshNativeSmsStatus]
  );

  const handleSaveAutoTextTask = useCallback(
    (
      taskInput: Omit<AutoTextTask, 'id' | 'createdAt' | 'sentCount' | 'failedCount'>,
      options: { editingId?: string; runImmediately?: boolean }
    ) => {
      if (options.editingId) {
        let updatedTask: AutoTextTask | null = null;
        setAutoTasks((prev) =>
          prev.map((t) => {
            if (t.id !== options.editingId) return t;
            updatedTask = { ...t, ...taskInput };
            return updatedTask;
          })
        );
        if (options.runImmediately && updatedTask) {
          startRunnerForTask(updatedTask, 'manual_immediate');
        }
        return;
      }

      const newTask: AutoTextTask = {
        ...taskInput,
        id: `atx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        sentCount: 0,
        failedCount: 0,
      };
      setAutoTasks((prev) => [newTask, ...prev]);

      if (options.runImmediately) {
        startRunnerForTask(newTask, 'manual_immediate');
      } else {
        setNotifFeedback(
          newTask.channel === 'sms'
            ? `تم حفظ جدولة رسالة SMS عبر الشريحة «${newTask.title}» (منفصلة عن واتساب) ✓`
            : `تم حفظ جدولة واتساب «${newTask.title}» وستعمل تلقائياً في موعدها ✓`
        );
      }
    },
    [startRunnerForTask]
  );

  const handleMarkSmsQueueItemSent = useCallback(
    async (item: PendingSmsQueueItem) => {
      setPendingSmsQueue((prev) => prev.filter((x) => x.id !== item.id));
      const stamp = formatLocalDateTimeStamp(new Date());
      setAutoLogs((prev) => [
        {
          id: `sms_sent_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          taskId: item.taskId,
          taskTitle: item.taskTitle,
          partyId: item.partyId,
          recipientName: item.recipientName,
          phone: item.phone,
          channel: 'sms',
          simSlot: item.simSlot,
          message: item.message,
          status: 'sent',
          reason: 'تم فتح تطبيق الرسائل SMS وإرسالها عبر شريحة الهاتف ✓',
          timestamp: stamp,
          deliveryMethod: 'SMS عبر شريحة الهاتف',
          approvalMode: 'manual_immediate',
        },
        ...prev.slice(0, 299),
      ]);
      if (item.partyId) {
        markSimSmsDispatchedToday(item.partyId);
        const liveParty = partyById.get(item.partyId);
        if (
          liveParty?.smsReminderEnabled &&
          liveParty.smsReminderFrequency &&
          liveParty.smsReminderFrequency !== 'none'
        ) {
          const todayNow = realTodayISO();
          const nextSmsDate = computeNextReminderDate(todayNow, liveParty.smsReminderFrequency);
          void onUpdateParty(liveParty.id, {
            lastSmsSentAt: formatLocalMinuteStamp(new Date()),
            nextSmsReminderDate: nextSmsDate,
          });
        }
      }
    },
    [markSimSmsDispatchedToday, onUpdateParty, partyById]
  );

  const dismissSmsQueueItem = useCallback((id: string) => {
    setPendingSmsQueue((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const clearSmsQueue = useCallback(() => {
    setPendingSmsQueue([]);
  }, []);

  const handleResendLogEntry = useCallback(
    async (entry: AutoTextLogEntry, updatedPhone?: string) => {
      const phoneToUse = updatedPhone || entry.phone;
      if (updatedPhone && entry.partyId) {
        try {
          await onUpdateParty(entry.partyId, { phone: updatedPhone });
        } catch {
          // continue sending even if save fails
        }
      }

      // Strictly separate SMS resend from WhatsApp resend (SMS Phone-only)!
      if (entry.channel === 'sms') {
        if (!isPhoneDevice() && !getNativeAndroidSmsBridge()) {
          setNotifFeedback('إعادة إرسال الرسائل النصية SMS متاح عبر الهاتف فقط.');
          return;
        }
        const cleanText = stripWhatsAppFormattingForSms(entry.message);
        const approvedSmsResend = await requestSendConfirmation({
          channel: 'sms',
          channelLabel: 'إعادة إرسال SMS',
          title: 'هل تريد إعادة إرسال هذه الرسالة النصية SMS؟',
          recipientLabel: entry.recipientName || phoneToUse,
          recipientPhone: phoneToUse,
          previewText: cleanText,
          isAutomatic: false,
        });
        if (!approvedSmsResend) return;
        const res = dispatchAutoTextMessage({
          phone: phoneToUse,
          message: cleanText,
          channel: 'sms',
          simSlot: entry.simSlot,
          countryCode,
          automated: false,
        });
        const stamp = formatLocalDateTimeStamp(new Date());
        const newEntry: AutoTextLogEntry = {
          ...entry,
          id: `resend_sms_${Date.now()}`,
          phone: res.phone,
          message: cleanText,
          status: res.ok ? 'sent' : 'failed',
          reason: res.reason,
          deliveryMethod: res.method,
          timestamp: stamp,
          approvalMode: 'manual_immediate',
        };
        setAutoLogs((prev) => [
          newEntry,
          ...prev.filter((l) => !(entry.status !== 'sent' && l.id === entry.id && res.ok)),
        ]);
        if (res.ok && entry.partyId) {
          markSimSmsDispatchedToday(entry.partyId);
        }
        return;
      }

      const isWaEntry =
        entry.channel === 'whatsapp' ||
        entry.channel === 'whatsapp_business' ||
        entry.channel === 'both';

      let liveBg = getCachedBackgroundWaStatus();
      if (isWaEntry && !liveBg.connected) {
        liveBg = await fetchBackgroundWaStatus();
      }
      const liveBgReady = liveBg.connected || liveBg.hasSavedSession;
      if (isWaEntry && !liveBgReady && getStrictBackgroundWaOnly()) {
        requestExpandBackgroundWaPanel();
        setNotifFeedback(
          `تم منع فتح واتساب لإعادة إرسال رسالة ${entry.recipientName} — اربط رقم واتسابك مرة واحدة بالأعلى للإرسال الصامت بالخلفية.`
        );
        return;
      }

      let res: ReturnType<typeof dispatchAutoTextMessage>;
      if (isWaEntry && liveBgReady) {
        const bgRes = await sendBackgroundWaMessage(phoneToUse, entry.message, countryCode, {
          recipientLabel: entry.recipientName,
          title: `هل تريد إعادة إرسال رسالة واتساب إلى ${entry.recipientName}؟`,
        });
        if (bgRes.cancelledByUser) return;
        res = {
          ok: bgRes.ok,
          phone: bgRes.phone,
          method: 'واتساب بالخلفية',
          reason: bgRes.ok
            ? 'تمت إعادة الإرسال تلقائياً عبر واتساب بالخلفية (بدون فتح التطبيق) ✓'
            : bgRes.error || 'تعذر إعادة الإرسال بالخلفية.',
          accessibilityUsed: false,
          screenUnlocked: false,
          whatsappAutoClicked: bgRes.ok,
        };
      } else {
        const approvedFallback = await requestSendConfirmation({
          channel: 'whatsapp',
          channelLabel: 'إعادة إرسال واتساب',
          title: `هل تريد إعادة إرسال هذه الرسالة إلى ${entry.recipientName}؟`,
          recipientLabel: entry.recipientName || phoneToUse,
          recipientPhone: phoneToUse,
          previewText: entry.message,
          isAutomatic: false,
        });
        if (!approvedFallback) return;
        res = dispatchAutoTextMessage({
          phone: phoneToUse,
          message: entry.message,
          channel: entry.channel,
          simSlot: entry.simSlot,
          countryCode,
          automated: false,
          accessibilityOptions: {
            accessibilityEnabled: autoAccessibility.accessibilityEnabled,
            wakeAndUnlockScreen: autoAccessibility.wakeAndUnlockScreen,
            whatsappAutoClickSend: autoAccessibility.whatsappAutoClickSend,
            requestPinWhenLocked: autoAccessibility.requestPinWhenLocked,
            screenUnlockPin: autoAccessibility.screenUnlockPin,
          },
        });
      }
      const stamp = formatLocalDateTimeStamp(new Date());
      const newEntry: AutoTextLogEntry = {
        ...entry,
        id: `resend_${Date.now()}`,
        phone: res.phone,
        status: res.ok ? 'sent' : 'failed',
        reason: res.reason,
        deliveryMethod: res.method,
        timestamp: stamp,
        approvalMode: 'manual_immediate',
        accessibilityUsed: res.accessibilityUsed,
        screenUnlocked: res.screenUnlocked,
        whatsappAutoClicked: res.whatsappAutoClicked,
      };
      setAutoLogs((prev) => [
        newEntry,
        ...prev.filter((l) => !(entry.status !== 'sent' && l.id === entry.id && res.ok)),
      ]);
      if (res.ok && (entry.partyId || res.phone)) {
        markWaDispatchedToday(entry.partyId || '', res.phone);
        const liveParty = entry.partyId ? partyById.get(entry.partyId) : undefined;
        if (liveParty) await handleMarkReminderDispatched(liveParty);
      }
    },
    [
      onUpdateParty,
      autoAccessibility,
      countryCode,
      markWaDispatchedToday,
      markSimSmsDispatchedToday,
      partyById,
      handleMarkReminderDispatched,
    ]
  );

  const resetAttemptedCache = useCallback(() => {
    attemptedWaPartyKeysRef.current.clear();
  }, []);

  const resetSimSmsAttemptedCache = useCallback(() => {
    attemptedSmsPartyKeysRef.current.clear();
  }, []);

  const handleQuickSmsFrequencyChange = useCallback(
    async (party: Party, nextFreq: DebtReminderFrequency, simSlot?: AutoTextSimSlot) => {
      const enabled = nextFreq !== 'none';
      const todayNow = realTodayISO();
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const nextDate = enabled
        ? currentHHMM < (simSmsAutoScheduleRef.current.sendTime || '18:30')
          ? todayNow
          : computeNextReminderDate(todayNow, nextFreq)
        : '';
      if (enabled && !simSmsAutoScheduleRef.current.enabled) {
        setSimSmsAutoScheduleSynced((prev) => ({
          ...prev,
          enabled: true,
          simSlot: simSlot || prev.simSlot,
        }));
      }
      await onUpdateParty(party.id, {
        smsReminderEnabled: enabled,
        smsReminderFrequency: nextFreq,
        ...(simSlot ? { smsReminderSimSlot: simSlot } : {}),
        nextSmsReminderDate: nextDate,
      });
    },
    [onUpdateParty, setSimSmsAutoScheduleSynced]
  );

  // Build quick single-customer SIM SMS link helper (guaranteed 1 SMS segment <= 70 chars)
  const buildCleanCustomerSmsUrl = useCallback(
    (party: Party, message?: string): string => {
      const normalized = normalizeWhatsAppPhone(party.phone || '', countryCode);
      const trimmedMsg = (message || '').trim();
      const singleSegmentText =
        trimmedMsg && trimmedMsg.length <= SINGLE_SMS_MAX_CHARS
          ? stripWhatsAppFormattingForSms(trimmedMsg, SINGLE_SMS_MAX_CHARS)
          : buildSingleSegmentCustomerSms(
              party,
              getPartyCurrencySummaries(party),
              settings,
              simSmsAutoSchedule.messageTemplate
            );
      return buildSmsUrl(
        normalized ? `+${normalized}` : party.phone || '',
        singleSegmentText,
        countryCode
      );
    },
    [countryCode, getPartyCurrencySummaries, settings, simSmsAutoSchedule.messageTemplate]
  );

  return {
    autoTasks,
    setAutoTasks,
    autoLogs,
    setAutoLogs,
    customTemplates,
    setCustomTemplates,
    autoAccessibility,
    setAutoAccessibility,
    // Independent WhatsApp Schedule & Runner
    customerAutoSchedule,
    setCustomerAutoSchedule: setCustomerAutoScheduleSynced,
    activeRunner,
    setActiveRunner,
    handleRunnerControl,
    resetAttemptedCache,
    // Independent Phone SIM SMS Schedule & Runner
    simSmsAutoSchedule,
    setSimSmsAutoSchedule: setSimSmsAutoScheduleSynced,
    activeSmsRunner,
    setActiveSmsRunner,
    handleSmsRunnerControl,
    startSmsRunnerForTask,
    runSimSmsNowForTargets,
    resetSimSmsAttemptedCache,
    handleQuickSmsFrequencyChange,
    dueSmsCustomerList,
    nativeSmsBridgePresent,
    nativeSmsPermissionGranted,
    requestNativeSmsPermission,
    buildCleanCustomerSmsUrl,
    // Omar (777853253) Daily All-Customers Report Schedule & Sender (PDF)
    omarDailySchedule,
    setOmarDailySchedule: setOmarDailyScheduleSynced,
    sendingOmarReport,
    sendOmarDailyReportNow,
    downloadOmarCustomersPdfNow,
    buildOmarAllCustomersReportText,
    // Shared UI & Queue
    pendingConfirmTask,
    setPendingConfirmTask,
    pendingSmsQueue,
    wakeLockActive,
    nowMs,
    notifFeedback,
    setNotifFeedback,
    bgWaStatus,
    canRunBgOnThisDevice,
    startRunnerForTask,
    handleConfirmPendingTask,
    handleSaveAutoTextTask,
    handleResendLogEntry,
    handleMarkReminderDispatched,
    handleMarkSmsQueueItemSent,
    dismissSmsQueueItem,
    clearSmsQueue,
    partyMultiCurrencyMap,
  };
}

export type GlobalAutoTextSchedulerController = ReturnType<typeof useGlobalAutoTextScheduler>;
