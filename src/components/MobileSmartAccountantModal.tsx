import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BellRing,
  BookOpen,
  BookUser,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  Wallet,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  cancelScheduledMobileMessage,
  clearCompletedScheduledMessages,
  executePhoneCall,
  executePhoneSms,
  executePhoneWhatsApp,
  formatScheduleDateTime,
  formatScheduleTimeRemaining,
  getNativeContactsBridge,
  getNativeSchedulerBridge,
  getNativeVoiceBridge,
  hasNativeContactsPermission,
  invalidatePhoneContactsCache,
  loadPhoneContacts,
  loadScheduledMessages,
  markBrowserScheduledMessageStatus,
  matchPartiesAndContacts,
  parseMobileVoiceCommand,
  ParsedMobileVoiceCommand,
  PhoneContactEntry,
  pickContactsViaBrowserApi,
  requestNativeContactsPermission,
  ScheduledMessageChannel,
  ScheduledMobileMessage,
  scheduleMobileMessage,
  UnifiedVoiceContactMatch,
} from '../lib/mobileVoiceCommands';
import {
  CurrencyBalanceSummary,
  MultiCurrencyStatementResult,
} from '../lib/multiCurrencyStatement';
import {
  CurrencyCode,
  formatMoney,
  Invoice,
  Party,
  realTodayISO,
  Voucher,
} from '../types/amh';

export interface MobileSmartCashboxCard {
  key: string;
  name: string;
  summaries: CurrencyBalanceSummary[];
}

interface MobileSmartAccountantModalProps {
  open: boolean;
  onClose: () => void;
  parties: Party[];
  cashboxCards: MobileSmartCashboxCard[];
  invoices: Invoice[];
  vouchers: Voucher[];
  countryCode: string;
  partyMultiCurrencyMap: Map<string, MultiCurrencyStatementResult>;
  buildCustomerReminderMsg: (party: Party, includeAmountOverride?: boolean) => string;
  onOpenStatementModal: (party: Party) => void;
  preferredWhatsAppApp?: 'whatsapp' | 'whatsapp_business';
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionResultEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface AssistantFeedback {
  id: string;
  command: ParsedMobileVoiceCommand;
  statusTitle: string;
  statusSubtitle?: string;
  tone: 'success' | 'info' | 'warning' | 'error';
  matches: UnifiedVoiceContactMatch[];
  draftMessage: string;
  autoExecuted?: boolean;
  scheduledJobId?: string;
  summaryRows?: Array<{
    title: string;
    subtitle?: string;
    values: Array<{ label: string; amount: string; tone?: 'debit' | 'credit' | 'neutral' }>;
    party?: Party;
  }>;
}

const CURRENCY_ORDER: CurrencyCode[] = ['YER', 'SAR', 'USD'];
const CURRENCY_LABELS: Record<CurrencyCode, string> = {
  YER: 'ريال يمني',
  SAR: 'ريال سعودي',
  USD: 'دولار',
};

const QUICK_EXAMPLES = [
  'أرسل لأحمد شمهان رسالة نصية بعد نص ساعة',
  'أرسل لأحمد شمهان رسالة نصية بعد ساعة',
  'اتصل لأحمد شمهان',
  'واتساب لأحمد شمهان',
  'إجمالي الديون',
  'الصناديق',
];

const SCHEDULE_PRESETS = [
  { key: '15m', label: '+15 د', ms: 15 * 60_000 },
  { key: '30m', label: '+30 د', ms: 30 * 60_000 },
  { key: '1h', label: '+1 س', ms: 60 * 60_000 },
  { key: '2h', label: '+2 س', ms: 2 * 60 * 60_000 },
];

function getBrowserSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function getPreferredMessageForMatch(
  match: UnifiedVoiceContactMatch,
  command: ParsedMobileVoiceCommand,
  partyMultiCurrencyMap: Map<string, MultiCurrencyStatementResult>,
  buildCustomerReminderMsg: (party: Party, includeAmountOverride?: boolean) => string
): string {
  if (command.messageText.trim()) {
    return command.messageText.trim();
  }
  if (match.party) {
    const res = partyMultiCurrencyMap.get(match.party.id);
    const hasBalance = (res?.currencySummaries || []).some(
      (s) => Math.abs(s.closingBalance) > 0.009
    );
    if (command.wantsReminderTemplate || hasBalance) {
      try {
        return buildCustomerReminderMsg(match.party, true);
      } catch {
        return '';
      }
    }
  }
  return '';
}

function isClearSingleAutoMatch(matches: UnifiedVoiceContactMatch[]): UnifiedVoiceContactMatch | null {
  if (matches.length === 0) return null;
  const withPhone = matches.filter((m) => Boolean(m.phone.trim()));
  if (withPhone.length === 0) return null;
  if (withPhone.length === 1 && withPhone[0].score >= 520) return withPhone[0];
  if (withPhone.length >= 2) {
    const first = withPhone[0];
    const second = withPhone[1];
    if (first.score >= 820 && first.score - second.score >= 120) {
      return first;
    }
  }
  return null;
}

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MobileSmartAccountantModal({
  open,
  onClose,
  parties,
  cashboxCards,
  invoices,
  vouchers,
  countryCode,
  partyMultiCurrencyMap,
  buildCustomerReminderMsg,
  onOpenStatementModal,
  preferredWhatsAppApp = 'whatsapp',
}: MobileSmartAccountantModalProps) {
  const [activeTab, setActiveTab] = useState<'assistant' | 'scheduled'>('assistant');
  const [inputText, setInputText] = useState('');
  const [partialText, setPartialText] = useState('');
  const [listening, setListening] = useState(false);
  const [offlineVoiceMode, setOfflineVoiceMode] = useState(true);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voicePackMissing, setVoicePackMissing] = useState(false);
  const [autoExecute, setAutoExecute] = useState(true);
  const [phoneContacts, setPhoneContacts] = useState<PhoneContactEntry[]>([]);
  const [contactsPermissionGranted, setContactsPermissionGranted] = useState(false);
  const [contactsBridgePresent, setContactsBridgePresent] = useState(false);
  const [feedback, setFeedback] = useState<AssistantFeedback | null>(null);
  const [draftMessage, setDraftMessage] = useState('');
  const [browserPickBusy, setBrowserPickBusy] = useState(false);

  // Scheduling state
  const [scheduledJobs, setScheduledJobs] = useState<ScheduledMobileMessage[]>([]);
  const [selectedScheduleMs, setSelectedScheduleMs] = useState<number>(() => Date.now() + 30 * 60_000);
  const [schedulePresetKey, setSchedulePresetKey] = useState<string>('30m');
  const [customDateTimeOpen, setCustomDateTimeOpen] = useState(false);
  const [exactAlarmAllowed, setExactAlarmAllowed] = useState(true);
  const [hasSchedulerBridge, setHasSchedulerBridge] = useState(false);
  const [hasOnDeviceVoiceEngine, setHasOnDeviceVoiceEngine] = useState(false);
  const [, setTick] = useState(0);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const executeCommandRef = useRef<(raw: string) => void>(() => {});

  const refreshContacts = useCallback((force = false) => {
    const bridge = getNativeContactsBridge();
    setContactsBridgePresent(Boolean(bridge));
    const granted = hasNativeContactsPermission();
    setContactsPermissionGranted(granted);
    const list = loadPhoneContacts(force);
    setPhoneContacts(list);
  }, []);

  const refreshScheduledJobs = useCallback(() => {
    const sch = getNativeSchedulerBridge();
    setHasSchedulerBridge(Boolean(sch));
    if (sch && typeof sch.canScheduleExact === 'function') {
      try {
        setExactAlarmAllowed(Boolean(sch.canScheduleExact()));
      } catch {
        setExactAlarmAllowed(true);
      }
    } else {
      setExactAlarmAllowed(true);
    }
    setScheduledJobs(loadScheduledMessages());
  }, []);

  useEffect(() => {
    if (!open) return;
    refreshContacts(false);
    refreshScheduledJobs();
    const nv = getNativeVoiceBridge();
    if (nv && typeof nv.hasOnDeviceEngine === 'function') {
      try {
        setHasOnDeviceVoiceEngine(Boolean(nv.hasOnDeviceEngine()));
      } catch {
        setHasOnDeviceVoiceEngine(false);
      }
    } else {
      setHasOnDeviceVoiceEngine(false);
    }
    setVoiceError(null);
    setVoicePackMissing(false);
    setPartialText('');
  }, [open, refreshContacts, refreshScheduledJobs]);

  // Keep countdown labels fresh and execute due browser-only scheduled jobs
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      setTick((t) => t + 1);
      const sch = getNativeSchedulerBridge();
      if (sch) {
        setScheduledJobs(loadScheduledMessages());
        return;
      }
      const list = loadScheduledMessages();
      const now = Date.now();
      let changed = false;
      for (const job of list) {
        if (job.status === 'pending' && job.triggerAtMs <= now) {
          changed = true;
          if (job.channel === 'sms') {
            executePhoneSms(job.phone, job.message, countryCode);
          } else {
            executePhoneWhatsApp(
              job.phone,
              job.message,
              countryCode,
              job.channel === 'whatsapp_business' ? 'whatsapp_business' : 'whatsapp'
            );
          }
          markBrowserScheduledMessageStatus(job.id, 'notified');
        }
      }
      if (changed) {
        setScheduledJobs(loadScheduledMessages());
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [open, countryCode]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const w = window as Window & {
      __amhOnNativePermissionsChanged?: () => void;
    };
    const prev = w.__amhOnNativePermissionsChanged;
    w.__amhOnNativePermissionsChanged = () => {
      invalidatePhoneContactsCache();
      refreshContacts(true);
      refreshScheduledJobs();
    };
    const onFocus = () => {
      invalidatePhoneContactsCache();
      refreshContacts(true);
      refreshScheduledJobs();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      w.__amhOnNativePermissionsChanged = prev;
      window.removeEventListener('focus', onFocus);
    };
  }, [open, refreshContacts, refreshScheduledJobs]);

  useEffect(() => {
    if (!open) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore abort failure
        }
        recognitionRef.current = null;
      }
      const nv = getNativeVoiceBridge();
      if (listening && nv && typeof nv.stopListening === 'function') {
        try {
          nv.stopListening();
        } catch {
          // ignore stop error
        }
      }
      setListening(false);
      setPartialText('');
    }
  }, [open, listening]);

  const pendingScheduledCount = useMemo(
    () => scheduledJobs.filter((j) => j.status === 'pending').length,
    [scheduledJobs]
  );

  const totalsByCurrency = useMemo(() => {
    const debts: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const credits: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const debtors: Array<{
      party: Party;
      summaries: CurrencyBalanceSummary[];
      rankScore: number;
    }> = [];

    for (const party of parties) {
      if (!party) continue;
      const stmt = partyMultiCurrencyMap.get(party.id);
      if (!stmt) continue;
      const nonZero = stmt.currencySummaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
      if (nonZero.length === 0) continue;
      let rankScore = 0;
      for (const s of nonZero) {
        if (s.closingBalance > 0) {
          debts[s.currency] += s.closingBalance;
          if (s.currency === 'USD') rankScore += s.closingBalance * 500;
          else if (s.currency === 'SAR') rankScore += s.closingBalance * 140;
          else rankScore += s.closingBalance;
        } else {
          credits[s.currency] += Math.abs(s.closingBalance);
        }
      }
      if (rankScore > 0) {
        debtors.push({ party, summaries: nonZero.filter((s) => s.closingBalance > 0), rankScore });
      }
    }

    debtors.sort((a, b) => b.rankScore - a.rankScore);
    return { debts, credits, topDebtors: debtors.slice(0, 6) };
  }, [parties, partyMultiCurrencyMap]);

  const executeSummary = useCallback(
    (command: ParsedMobileVoiceCommand): AssistantFeedback => {
      const kind = command.summaryKind || 'overview';
      const today = realTodayISO();

      if (kind === 'debts') {
        const values = CURRENCY_ORDER.map((cur) => ({
          label: `لنا (${CURRENCY_LABELS[cur]})`,
          amount: formatMoney(totalsByCurrency.debts[cur], cur),
          tone: 'debit' as const,
        }));
        const creditValues = CURRENCY_ORDER.filter((cur) => totalsByCurrency.credits[cur] > 0.01).map(
          (cur) => ({
            label: `علينا (${CURRENCY_LABELS[cur]})`,
            amount: formatMoney(totalsByCurrency.credits[cur], cur),
            tone: 'credit' as const,
          })
        );
        return {
          id: String(Date.now()),
          command,
          statusTitle: 'إجمالي الديون المستحقة (معزولة بكل عملة)',
          statusSubtitle: `${totalsByCurrency.topDebtors.length > 0 ? 'تحديث فوري من بيانات الهاتف بدون نت' : 'لا توجد ديون حالية'}`,
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: [
            { title: 'المبالغ المستحقة لنا (عليهم)', values },
            ...(creditValues.length > 0
              ? [{ title: 'المبالغ الدائنة (لهم)', values: creditValues }]
              : []),
          ],
        };
      }

      if (kind === 'cashboxes') {
        return {
          id: String(Date.now()),
          command,
          statusTitle: `أرصدة الصناديق والمحافظ (${cashboxCards.length})`,
          statusSubtitle: 'مطابقة مباشرة لخانة الحسابات',
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: cashboxCards.map((cb) => {
            const nonZero = cb.summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
            const active = nonZero.length > 0 ? nonZero : [cb.summaries[0]].filter(Boolean);
            return {
              title: cb.name,
              values: active.map((s) => ({
                label: CURRENCY_LABELS[s.currency],
                amount: formatMoney(s.closingBalance, s.currency),
                tone: (s.closingBalance >= 0 ? 'credit' : 'debit') as 'credit' | 'debit',
              })),
            };
          }),
        };
      }

      if (kind === 'top_debtors') {
        return {
          id: String(Date.now()),
          command,
          statusTitle: 'أكثر العملاء مديونية',
          statusSubtitle: 'اضغط على أي عميل للاتصال أو واتساب أو فتح الكشف',
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: totalsByCurrency.topDebtors.map((d) => ({
            title: d.party.name,
            subtitle: d.party.phone || 'بدون رقم',
            party: d.party,
            values: d.summaries.map((s) => ({
              label: CURRENCY_LABELS[s.currency],
              amount: formatMoney(s.closingBalance, s.currency),
              tone: 'debit' as const,
            })),
          })),
        };
      }

      if (kind === 'today_sales') {
        const salesByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        const receiptsByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        let saleCount = 0;
        let receiptCount = 0;

        for (const inv of invoices) {
          if (inv.isDeleted || inv.status !== 'posted' || inv.invoiceType !== 'sale') continue;
          if (String(inv.date || '').slice(0, 10) !== today) continue;
          saleCount += 1;
          salesByCur[inv.currency] = (salesByCur[inv.currency] || 0) + (inv.total || 0);
        }
        for (const v of vouchers) {
          if (v.isDeleted || v.status !== 'posted' || v.voucherType !== 'receipt') continue;
          if (String(v.date || '').slice(0, 10) !== today) continue;
          receiptCount += 1;
          receiptsByCur[v.currency] =
            (receiptsByCur[v.currency] || 0) + (v.nativeAmount ?? v.totalAmount ?? 0);
        }

        const saleVals = CURRENCY_ORDER.filter((c) => salesByCur[c] > 0.009).map((c) => ({
          label: CURRENCY_LABELS[c],
          amount: formatMoney(salesByCur[c], c),
          tone: 'neutral' as const,
        }));
        const recVals = CURRENCY_ORDER.filter((c) => receiptsByCur[c] > 0.009).map((c) => ({
          label: CURRENCY_LABELS[c],
          amount: formatMoney(receiptsByCur[c], c),
          tone: 'credit' as const,
        }));

        return {
          id: String(Date.now()),
          command,
          statusTitle: `ملخص اليوم (${today})`,
          statusSubtitle: `${saleCount} فاتورة بيع · ${receiptCount} سند قبض`,
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: [
            {
              title: 'مبيعات اليوم',
              values:
                saleVals.length > 0
                  ? saleVals
                  : [{ label: 'الحالة', amount: 'لا توجد مبيعات مسجلة اليوم', tone: 'neutral' }],
            },
            {
              title: 'سندات القبض اليوم',
              values:
                recVals.length > 0
                  ? recVals
                  : [{ label: 'الحالة', amount: 'لا توجد سندات قبض اليوم', tone: 'neutral' }],
            },
          ],
        };
      }

      return {
        id: String(Date.now()),
        command,
        statusTitle: 'نظرة عامة سريعة على النظام',
        statusSubtitle: `${parties.length} حساب · ${phoneContacts.length} جهة اتصال متاحة`,
        tone: 'info',
        matches: [],
        draftMessage: '',
        summaryRows: [
          {
            title: 'إجمالي الديون المستحقة لنا',
            values: CURRENCY_ORDER.map((c) => ({
              label: CURRENCY_LABELS[c],
              amount: formatMoney(totalsByCurrency.debts[c], c),
              tone: 'debit' as const,
            })),
          },
          ...cashboxCards.slice(0, 3).map((cb) => {
            const nonZero = cb.summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
            const active = nonZero.length > 0 ? nonZero : [cb.summaries[0]].filter(Boolean);
            return {
              title: cb.name,
              values: active.map((s) => ({
                label: CURRENCY_LABELS[s.currency],
                amount: formatMoney(s.closingBalance, s.currency),
                tone: 'credit' as const,
              })),
            };
          }),
        ],
      };
    },
    [cashboxCards, invoices, parties, phoneContacts.length, totalsByCurrency, vouchers]
  );

  const runDirectAction = useCallback(
    (
      action: 'call' | 'sms' | 'whatsapp',
      phone: string,
      recipientName: string,
      message: string
    ): boolean => {
      if (!phone.trim()) {
        setFeedback((prev) =>
          prev
            ? {
                ...prev,
                tone: 'warning',
                statusTitle: `لا يوجد رقم هاتف مسجل لـ ${recipientName}`,
                statusSubtitle: 'أضف رقم الهاتف أو اختر جهة اتصال من الهاتف.',
              }
            : prev
        );
        return false;
      }

      if (action === 'call') {
        return executePhoneCall(phone, countryCode);
      }
      if (action === 'sms') {
        return executePhoneSms(phone, message, countryCode);
      }
      return executePhoneWhatsApp(phone, message, countryCode, preferredWhatsAppApp);
    },
    [countryCode, preferredWhatsAppApp]
  );

  const handleScheduleForMatch = useCallback(
    (
      match: UnifiedVoiceContactMatch,
      channel: ScheduledMessageChannel,
      msgOverride?: string,
      triggerAtOverride?: number
    ): ScheduledMobileMessage | null => {
      if (!match.phone.trim()) {
        setFeedback((prev) =>
          prev
            ? {
                ...prev,
                tone: 'warning',
                statusTitle: `لا يوجد رقم هاتف لـ ${match.name}`,
              }
            : prev
        );
        return null;
      }
      const message = (msgOverride !== undefined ? msgOverride : draftMessage).trim();
      if (channel === 'sms' && !message) {
        setFeedback((prev) =>
          prev
            ? {
                ...prev,
                tone: 'warning',
                statusTitle: 'اكتب نص الرسالة النصية قبل الجدولة',
                statusSubtitle: 'يمكنك كتابته في المربع أدناه أو الضغط على تعبئة تذكير الحساب.',
              }
            : prev
        );
        return null;
      }
      const triggerAtMs =
        triggerAtOverride && triggerAtOverride > Date.now() + 3000
          ? triggerAtOverride
          : selectedScheduleMs > Date.now() + 3000
          ? selectedScheduleMs
          : Date.now() + 30 * 60_000;

      const job = scheduleMobileMessage({
        channel,
        phone: match.phone,
        recipientName: match.name,
        message,
        triggerAtMs,
        countryCode,
        simSlot: 'default',
      });
      if (job) {
        refreshScheduledJobs();
        const chLabel = channel === 'sms' ? 'SMS' : 'واتساب';
        setFeedback((prev) => ({
          id: String(Date.now()),
          command: prev?.command || {
            rawText: '',
            normalizedText: '',
            intent: channel === 'sms' ? 'sms' : 'whatsapp',
            recipientQuery: match.name,
            messageText: message,
            wantsReminderTemplate: false,
          },
          statusTitle: `تمت جدولة رسالة ${chLabel} لـ ${match.name}`,
          statusSubtitle: `الموعد: ${formatScheduleDateTime(job.triggerAtMs)} (${formatScheduleTimeRemaining(job.triggerAtMs)})`,
          tone: 'success',
          matches: prev?.matches?.length ? prev.matches : [match],
          draftMessage: message,
          scheduledJobId: job.id,
        }));
      }
      return job;
    },
    [countryCode, draftMessage, refreshScheduledJobs, selectedScheduleMs]
  );

  const executeCommand = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text) return;

      const parsed = parseMobileVoiceCommand(text);
      setActiveTab('assistant');

      if (parsed.intent === 'summary') {
        setFeedback(executeSummary(parsed));
        setDraftMessage('');
        return;
      }

      // Apply detected spoken schedule time to preset picker
      if (parsed.scheduledAtMs) {
        setSelectedScheduleMs(parsed.scheduledAtMs);
        setSchedulePresetKey('custom');
      }

      // Direct spoken phone number (works even if not in ERP or Contacts!)
      if (parsed.spokenPhone && !parsed.recipientQuery.replace(/[\d+\s\-()]/g, '').trim()) {
        const directMsg = parsed.messageText.trim();
        setDraftMessage(directMsg);
        const directMatch: UnifiedVoiceContactMatch = {
          id: `direct:${parsed.spokenPhone}`,
          name: parsed.spokenPhone,
          phone: parsed.spokenPhone,
          normalizedPhone: parsed.spokenPhone.replace(/\D/g, ''),
          source: 'phone',
          sourceLabel: 'رقم مباشر',
          score: 1000,
        };

        if (parsed.scheduledAtMs && (parsed.intent === 'sms' || parsed.intent === 'whatsapp')) {
          const ch: ScheduledMessageChannel =
            parsed.intent === 'sms' ? 'sms' : preferredWhatsAppApp;
          if (autoExecute && (directMsg || ch !== 'sms')) {
            handleScheduleForMatch(directMatch, ch, directMsg, parsed.scheduledAtMs);
            return;
          }
          setFeedback({
            id: String(Date.now()),
            command: parsed,
            statusTitle: `جدولة رسالة للرقم ${parsed.spokenPhone}`,
            statusSubtitle: `الموعد: ${parsed.scheduleLabel || formatScheduleDateTime(parsed.scheduledAtMs)} — اكتب نص الرسالة واضغط جدولة.`,
            tone: 'info',
            matches: [directMatch],
            draftMessage: directMsg,
          });
          return;
        }

        if (
          autoExecute &&
          (parsed.intent === 'call' || parsed.intent === 'sms' || parsed.intent === 'whatsapp')
        ) {
          const ok = runDirectAction(parsed.intent, parsed.spokenPhone, parsed.spokenPhone, directMsg);
          setFeedback({
            id: String(Date.now()),
            command: parsed,
            statusTitle:
              parsed.intent === 'call'
                ? `جارٍ الاتصال بـ ${parsed.spokenPhone}`
                : parsed.intent === 'whatsapp'
                ? `تم فتح واتساب للرقم ${parsed.spokenPhone}`
                : `تم فتح رسالة SMS للرقم ${parsed.spokenPhone}`,
            tone: ok ? 'success' : 'warning',
            matches: [directMatch],
            draftMessage: directMsg,
            autoExecuted: ok,
          });
          return;
        }

        setFeedback({
          id: String(Date.now()),
          command: parsed,
          statusTitle: `رقم جاهز: ${parsed.spokenPhone}`,
          tone: 'info',
          matches: [directMatch],
          draftMessage: directMsg,
        });
        return;
      }

      // Refresh contact list quickly if needed
      const currentContacts = phoneContacts.length > 0 ? phoneContacts : loadPhoneContacts(false);
      if (currentContacts.length !== phoneContacts.length) {
        setPhoneContacts(currentContacts);
      }

      const matches = matchPartiesAndContacts(
        parsed.recipientQuery,
        parties,
        currentContacts,
        countryCode,
        parsed.altRecipientQuery
      );

      // No match found
      if (matches.length === 0) {
        const missingContactsHint =
          contactsBridgePresent && !contactsPermissionGranted
            ? 'امنح إذن جهات الاتصال بالأعلى للبحث في أسماء الهاتف أيضاً.'
            : 'تأكد من نطق الاسم أو ابحث بجزء من الاسم أو الرقم.';
        setDraftMessage(parsed.messageText.trim());
        setFeedback({
          id: String(Date.now()),
          command: parsed,
          statusTitle: parsed.recipientQuery
            ? `لم أجد «${parsed.recipientQuery}» في النظام أو جهات الاتصال`
            : 'لم أفهم الأمر بدقة',
          statusSubtitle:
            parsed.intent === 'unknown'
              ? 'جرّب: «أرسل لأحمد شمهان رسالة نصية بعد نص ساعة» أو «اتصل لأحمد شمهان».'
              : missingContactsHint,
          tone: 'warning',
          matches: [],
          draftMessage: parsed.messageText.trim(),
        });
        return;
      }

      const topMatch = matches[0];
      const computedMsg = getPreferredMessageForMatch(
        topMatch,
        parsed,
        partyMultiCurrencyMap,
        buildCustomerReminderMsg
      );
      setDraftMessage(computedMsg);

      const unambiguous = isClearSingleAutoMatch(matches);

      // Scheduled message voice command (e.g. "أرسل لأحمد شمهان رسالة نصية بعد نص ساعة")
      if (parsed.scheduledAtMs && (parsed.intent === 'sms' || parsed.intent === 'whatsapp')) {
        const ch: ScheduledMessageChannel =
          parsed.intent === 'sms' ? 'sms' : preferredWhatsAppApp;
        if (autoExecute && unambiguous) {
          const msgForTarget = getPreferredMessageForMatch(
            unambiguous,
            parsed,
            partyMultiCurrencyMap,
            buildCustomerReminderMsg
          );
          setDraftMessage(msgForTarget);
          if (msgForTarget.trim() || ch !== 'sms') {
            handleScheduleForMatch(unambiguous, ch, msgForTarget, parsed.scheduledAtMs);
            return;
          }
          setFeedback({
            id: String(Date.now()),
            command: parsed,
            statusTitle: `جدولة رسالة ${ch === 'sms' ? 'SMS' : 'واتساب'} لـ ${unambiguous.name}`,
            statusSubtitle: `الموعد المحدد: ${parsed.scheduleLabel || formatScheduleDateTime(parsed.scheduledAtMs)} — اكتب نص الرسالة ثم اضغط زر الجدولة.`,
            tone: 'info',
            matches,
            draftMessage: '',
          });
          return;
        }
        setFeedback({
          id: String(Date.now()),
          command: parsed,
          statusTitle: `اختر جهة الاتصال لجدولة رسالة ${ch === 'sms' ? 'SMS' : 'واتساب'} (${matches.length})`,
          statusSubtitle: `الموعد: ${parsed.scheduleLabel || formatScheduleDateTime(parsed.scheduledAtMs)}`,
          tone: 'info',
          matches,
          draftMessage: computedMsg,
        });
        return;
      }

      // Immediate auto-execute for unambiguous call / SMS / WhatsApp
      if (
        autoExecute &&
        unambiguous &&
        (parsed.intent === 'call' || parsed.intent === 'sms' || parsed.intent === 'whatsapp')
      ) {
        const msgForTarget = getPreferredMessageForMatch(
          unambiguous,
          parsed,
          partyMultiCurrencyMap,
          buildCustomerReminderMsg
        );
        setDraftMessage(msgForTarget);
        const ok = runDirectAction(
          parsed.intent,
          unambiguous.phone,
          unambiguous.name,
          msgForTarget
        );
        const channelLabel =
          parsed.intent === 'call'
            ? `جارٍ الاتصال بـ ${unambiguous.name}`
            : parsed.intent === 'whatsapp'
            ? `تم فتح واتساب لـ ${unambiguous.name}`
            : `تم فتح رسالة SMS لـ ${unambiguous.name}`;
        setFeedback({
          id: String(Date.now()),
          command: parsed,
          statusTitle: channelLabel,
          statusSubtitle: `${unambiguous.sourceLabel} · ${unambiguous.phone}`,
          tone: ok ? 'success' : 'warning',
          matches,
          draftMessage: msgForTarget,
          autoExecuted: ok,
        });
        return;
      }

      const actionTitle =
        parsed.intent === 'call'
          ? `اختر من تريد الاتصال به (${matches.length})`
          : parsed.intent === 'whatsapp'
          ? `اختر جهة اتصال لإرسال واتساب (${matches.length})`
          : parsed.intent === 'sms'
          ? `اختر جهة اتصال لإرسال رسالة SMS (${matches.length})`
          : parsed.intent === 'balance'
          ? `نتائج البحث والحساب (${matches.length})`
          : `نتائج مطابقة لـ «${parsed.recipientQuery}» (${matches.length})`;

      setFeedback({
        id: String(Date.now()),
        command: parsed,
        statusTitle: actionTitle,
        statusSubtitle: 'يشمل عملاء النظام وجهات اتصال الهاتف',
        tone: 'info',
        matches,
        draftMessage: computedMsg,
      });
    },
    [
      autoExecute,
      buildCustomerReminderMsg,
      contactsBridgePresent,
      contactsPermissionGranted,
      countryCode,
      executeSummary,
      handleScheduleForMatch,
      parties,
      partyMultiCurrencyMap,
      phoneContacts,
      preferredWhatsAppApp,
      runDirectAction,
    ]
  );

  useEffect(() => {
    executeCommandRef.current = executeCommand;
  }, [executeCommand]);

  // Register Android Native Voice final & partial callbacks while modal is open
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const w = window as Window & {
      __amhOnNativeVoiceResult?: (bestText: string, errCode: string, alts?: string[]) => void;
      __amhOnNativeVoicePartial?: (partial: string) => void;
    };
    const prevResult = w.__amhOnNativeVoiceResult;
    const prevPartial = w.__amhOnNativeVoicePartial;

    w.__amhOnNativeVoicePartial = (partial: string) => {
      const clean = String(partial || '').trim();
      setPartialText(clean);
      if (clean) setInputText(clean);
    };

    w.__amhOnNativeVoiceResult = (bestText: string, errCode: string) => {
      setListening(false);
      setPartialText('');
      if (errCode === 'cancelled') return;
      if (errCode === 'permission_needed') {
        setVoiceError('يرجى السماح بصلاحية الميكروفون ثم المحاولة مرة أخرى.');
        setVoicePackMissing(false);
        return;
      }
      if (errCode === 'offline_pack_missing') {
        setVoicePackMissing(true);
        setVoiceError('حزمة اللغة العربية بدون نت غير محملة بعد. اضغط «إعداد الصوت» لتحميلها مرة واحدة أو اكتب الأمر مباشرة.');
        return;
      }
      if (errCode === 'unavailable') {
        setVoicePackMissing(false);
        setVoiceError('التعرف الصوتي غير متوفر على هذا الهاتف. يمكنك الكتابة مباشرة.');
        return;
      }
      if (errCode === 'busy') {
        setVoiceError('الميكروفون مشغول لحظة، حاول الضغط مرة أخرى.');
        return;
      }
      if (errCode === 'empty' || errCode === 'error' || !bestText?.trim()) {
        setVoicePackMissing(false);
        setVoiceError('لم يُلتقط صوت واضح، حاول التحدث مرة أخرى.');
        return;
      }
      setVoiceError(null);
      setVoicePackMissing(false);
      const transcript = bestText.trim();
      setInputText(transcript);
      executeCommandRef.current(transcript);
    };

    return () => {
      w.__amhOnNativeVoiceResult = prevResult;
      w.__amhOnNativeVoicePartial = prevPartial;
    };
  }, [open]);

  const stopListening = useCallback(() => {
    const nv = getNativeVoiceBridge();
    if (nv && typeof nv.stopListening === 'function') {
      try {
        nv.stopListening();
      } catch {
        // ignore stop error
      }
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore stop error
      }
      recognitionRef.current = null;
    }
    setListening(false);
    setPartialText('');
  }, []);

  const startListening = useCallback(() => {
    setVoiceError(null);
    setVoicePackMissing(false);
    setPartialText('');

    if (listening) {
      stopListening();
      return;
    }

    // 1. Prefer Android Native SpeechRecognizer with on-device offline Arabic mode!
    const nativeVoice = getNativeVoiceBridge();
    if (nativeVoice) {
      if (offlineVoiceMode && typeof nativeVoice.startOfflineListening === 'function') {
        try {
          setListening(true);
          const started = nativeVoice.startOfflineListening('ar-YE');
          if (started) return;
          setListening(false);
          return;
        } catch {
          setListening(false);
        }
      }
      if (typeof nativeVoice.startListening === 'function') {
        try {
          const avail = typeof nativeVoice.isAvailable === 'function' ? nativeVoice.isAvailable() : true;
          if (avail) {
            setListening(true);
            const started = nativeVoice.startListening('ar-YE', offlineVoiceMode);
            if (started) return;
          }
        } catch {
          // Fall through to Web Speech API
        }
      }
    }

    // 2. Mobile browser fallback (Web Speech API)
    const SpeechCtor = getBrowserSpeechRecognitionCtor();
    if (!SpeechCtor) {
      setVoiceError('المتصفح لا يدعم الصوت مباشرة. اكتب الأمر بالأسفل أو استخدم تطبيق Android.');
      inputRef.current?.focus();
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'ar-YE';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 3;

      let latestFinal = '';
      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          if (item && item[0]?.transcript) {
            transcript += item[0].transcript + ' ';
          }
        }
        const clean = transcript.trim();
        if (clean) {
          latestFinal = clean;
          setPartialText(clean);
          setInputText(clean);
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        setPartialText('');
        recognitionRef.current = null;
        if (ev?.error === 'no-speech') {
          setVoiceError('لم يُسمع صوت، اضغط الميكروفون وتحدث بوضوح.');
        } else if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          setVoiceError('يرجى السماح بصلاحية الميكروفون في إعدادات الهاتف.');
        } else if (ev?.error === 'network') {
          setVoiceError('في المتصفح يلزم اتصال نت. استخدم تطبيق Android للعمل بدون نت.');
        } else if (ev?.error && ev.error !== 'aborted') {
          setVoiceError('تعذر تشغيل التعرف الصوتي الآن. يمكنك كتابة الأمر مباشرة.');
        }
      };
      rec.onend = () => {
        setListening(false);
        setPartialText('');
        recognitionRef.current = null;
        if (latestFinal.trim()) {
          executeCommandRef.current(latestFinal.trim());
        }
      };

      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceError('تعذر بدء الميكروفون. اكتب الأمر مباشرة بالأسفل.');
    }
  }, [listening, offlineVoiceMode, stopListening]);

  const handleRequestContacts = () => {
    const requested = requestNativeContactsPermission();
    if (requested) {
      invalidatePhoneContactsCache();
      refreshContacts(true);
    }
  };

  const handleOpenOfflineVoiceSettings = () => {
    const nv = getNativeVoiceBridge();
    if (nv && typeof nv.openOfflineVoiceSettings === 'function') {
      nv.openOfflineVoiceSettings();
    }
  };

  const handleOpenExactAlarmSettings = () => {
    const sch = getNativeSchedulerBridge();
    if (sch && typeof sch.openExactAlarmSettings === 'function') {
      sch.openExactAlarmSettings();
    }
  };

  const handlePickBrowserContacts = async () => {
    setBrowserPickBusy(true);
    try {
      const picked = await pickContactsViaBrowserApi();
      if (picked.length > 0) {
        refreshContacts(false);
        setVoiceError(null);
      }
    } finally {
      setBrowserPickBusy(false);
    }
  };

  if (!open) return null;

  const canPickBrowserContacts =
    !contactsBridgePresent &&
    typeof navigator !== 'undefined' &&
    Boolean((navigator as Navigator & { contacts?: { select?: unknown } }).contacts?.select);

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="المحاسب الذكي الصوتي"
        className="w-full sm:max-w-lg max-h-[92vh] bg-[#0B0D11] text-slate-100 rounded-t-3xl sm:rounded-3xl border border-[#D9B23B]/35 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#12161E] border-b border-[#D9B23B]/20 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#F3D26B] via-[#D9B23B] to-[#9E7B1C] text-[#0B0D11] flex items-center justify-center shadow-lg shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-black text-[15px] text-[#F3D26B] leading-tight truncate">
                  المحاسب الذكي الصوتي
                </h2>
                <p className="text-[11px] text-slate-400 truncate">
                  بدون نت · جدولة الرسائل · اتصال وواتساب وSMS
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المحاسب الذكي"
              className="w-10 h-10 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 touch-manipulation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* 2-Tab Switcher */}
          <div className="grid grid-cols-2 gap-1.5 bg-[#0B0D11] p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className={`min-h-[38px] rounded-lg text-[12px] font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors touch-manipulation ${
                activeTab === 'assistant'
                  ? 'bg-[#D9B23B] text-[#0B0D11]'
                  : 'text-slate-300 hover:bg-slate-800/60'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>الأوامر الصوتية</span>
            </button>
            <button
              type="button"
              onClick={() => {
                refreshScheduledJobs();
                setActiveTab('scheduled');
              }}
              className={`min-h-[38px] rounded-lg text-[12px] font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors touch-manipulation ${
                activeTab === 'scheduled'
                  ? 'bg-[#D9B23B] text-[#0B0D11]'
                  : 'text-slate-300 hover:bg-slate-800/60'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>المجدولة ({pendingScheduledCount})</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {activeTab === 'assistant' ? (
            <>
              {/* Contacts Permission Banner (Android APK) */}
              {contactsBridgePresent && !contactsPermissionGranted && (
                <div className="rounded-2xl bg-amber-500/12 border border-amber-400/35 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-amber-200 flex items-center gap-1.5">
                      <BookUser className="w-4 h-4 shrink-0" />
                      <span>فعّل جهات الاتصال للوصول لأي شخص</span>
                    </div>
                    <p className="text-[11px] text-amber-100/75 mt-0.5 leading-snug">
                      ليتمكن المحاسب الذكي من مراسلة أي شخص في هاتفك حتى لو لم يكن في النظام.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRequestContacts}
                    className="min-h-[38px] px-3 rounded-xl bg-[#D9B23B] text-[#0B0D11] font-extrabold text-[11.5px] whitespace-nowrap shrink-0 touch-manipulation"
                  >
                    منح الإذن
                  </button>
                </div>
              )}

              {/* Exact Alarm Permission Hint (Android 12+) */}
              {hasSchedulerBridge && !exactAlarmAllowed && (
                <div className="rounded-2xl bg-sky-500/12 border border-sky-400/30 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-sky-200 flex items-center gap-1.5">
                      <BellRing className="w-4 h-4 shrink-0" />
                      <span>تفعيل دقة موعد الجدولة</span>
                    </div>
                    <p className="text-[11px] text-sky-100/75 mt-0.5 leading-snug">
                      اسمح بالمنبهات الدقيقة لتصل الرسالة المجدولة في الدقيقة المحددة تماماً.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenExactAlarmSettings}
                    className="min-h-[36px] px-2.5 rounded-xl bg-sky-400 text-[#0B0D11] font-extrabold text-[11px] whitespace-nowrap shrink-0 touch-manipulation"
                  >
                    تفعيل
                  </button>
                </div>
              )}

              {/* Voice Hero Area */}
              <div className="rounded-2xl bg-gradient-to-b from-[#171C26] to-[#11151D] border border-[#D9B23B]/25 p-4 flex flex-col items-center text-center gap-3">
                <button
                  type="button"
                  onClick={startListening}
                  aria-label={listening ? 'إيقاف الاستماع' : 'ابدأ الأمر الصوتي'}
                  className={`relative w-20 h-20 rounded-full flex items-center justify-center transition-all touch-manipulation shadow-xl ${
                    listening
                      ? 'bg-emerald-500 text-white ring-8 ring-emerald-500/25 scale-105'
                      : 'bg-gradient-to-br from-[#F3D26B] via-[#D9B23B] to-[#A6811E] text-[#0B0D11] hover:scale-105 active:scale-95'
                  }`}
                >
                  {listening && (
                    <span className="absolute inset-0 rounded-full border-2 border-emerald-300 animate-ping opacity-70" />
                  )}
                  {listening ? <MicOff className="w-8 h-8" /> : <Mic className="w-8 h-8" />}
                </button>

                <div className="space-y-0.5">
                  <div className="text-[13.5px] font-black text-white">
                    {listening
                      ? offlineVoiceMode
                        ? 'جارٍ الاستماع بدون نت... تحدث الآن'
                        : 'جارٍ الاستماع... تحدث الآن'
                      : 'اضغط الميكروفون وتحدث بالأمر'}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {listening && partialText
                      ? `«${partialText}»`
                      : 'مثال: «أرسل لأحمد شمهان رسالة نصية بعد نص ساعة»'}
                  </p>
                </div>

                {voiceError && (
                  <div className="w-full rounded-xl bg-red-500/15 border border-red-400/35 px-3 py-2 text-[11.5px] text-red-200 font-semibold space-y-2">
                    <div>{voiceError}</div>
                    {voicePackMissing && (
                      <button
                        type="button"
                        onClick={handleOpenOfflineVoiceSettings}
                        className="min-h-[34px] px-3 rounded-lg bg-[#D9B23B] text-[#0B0D11] font-extrabold text-[11px] inline-flex items-center gap-1.5 touch-manipulation"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                        <span>إعداد حزمة الصوت بدون نت</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Text Command Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    executeCommand(inputText);
                  }}
                  className="w-full flex items-center gap-1.5"
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="اكتب أمراً أو وقت جدولة (بعد ساعة، بعد نص ساعة...)"
                    className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl bg-[#0B0D11] border border-slate-700 focus:border-[#D9B23B] focus:outline-none text-[12.5px] text-slate-100 placeholder:text-slate-500"
                  />
                  {inputText.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setInputText('');
                        setFeedback(null);
                      }}
                      aria-label="مسح النص"
                      className="w-10 h-11 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center shrink-0 touch-manipulation"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={!inputText.trim()}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#D9B23B] disabled:opacity-40 text-[#0B0D11] font-black text-[12px] inline-flex items-center gap-1 shrink-0 touch-manipulation"
                  >
                    <Send className="w-4 h-4" />
                    <span>تنفيذ</span>
                  </button>
                </form>

                {/* Toggles Row: Offline Voice + Auto Execute + Contacts */}
                <div className="w-full flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setOfflineVoiceMode((v) => !v)}
                    className={`min-h-[34px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 transition-colors touch-manipulation ${
                      offlineVoiceMode
                        ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                        : 'bg-slate-800/80 border-slate-700 text-slate-400'
                    }`}
                    title={
                      hasOnDeviceVoiceEngine
                        ? 'محرك الصوت المحلي على الجهاز متاح'
                        : 'يفضّل الوضع بدون نت عند توفر حزمة اللغة العربية'
                    }
                  >
                    <WifiOff className="w-3.5 h-3.5" />
                    <span>صوت بدون نت: {offlineVoiceMode ? 'مفعّل' : 'متوقف'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAutoExecute((v) => !v)}
                    className={`min-h-[34px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 transition-colors touch-manipulation ${
                      autoExecute
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : 'bg-slate-800/80 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>تنفيذ مباشر: {autoExecute ? 'مفعّل' : 'متوقف'}</span>
                  </button>

                  <div className="flex items-center gap-1 text-slate-400">
                    {canPickBrowserContacts && (
                      <button
                        type="button"
                        onClick={handlePickBrowserContacts}
                        disabled={browserPickBusy}
                        className="min-h-[34px] px-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1 touch-manipulation"
                      >
                        {browserPickBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <BookUser className="w-3.5 h-3.5 text-[#D9B23B]" />
                        )}
                        <span>جهات</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        invalidatePhoneContactsCache();
                        refreshContacts(true);
                      }}
                      title="تحديث جهات الاتصال"
                      className="min-h-[34px] px-2 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-300 inline-flex items-center gap-1 touch-manipulation"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span className="font-mono-num">{phoneContacts.length}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Example Buttons */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => {
                      setInputText(ex);
                      executeCommand(ex);
                    }}
                    className="min-h-[34px] px-2.5 rounded-xl bg-[#161B24] hover:bg-[#1E2531] border border-slate-700/80 text-[11px] font-bold text-slate-200 touch-manipulation"
                  >
                    {ex}
                  </button>
                ))}
              </div>

              {/* Active Result / Feedback Panel */}
              {feedback && (
                <div className="space-y-3 rounded-2xl bg-[#141923] border border-[#D9B23B]/30 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        feedback.tone === 'success'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : feedback.tone === 'warning'
                          ? 'bg-amber-500/20 text-amber-300'
                          : feedback.tone === 'error'
                          ? 'bg-red-500/20 text-red-300'
                          : 'bg-[#D9B23B]/20 text-[#F3D26B]'
                      }`}
                    >
                      {feedback.tone === 'success' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : feedback.command.intent === 'summary' ? (
                        feedback.command.summaryKind === 'cashboxes' ? (
                          <Wallet className="w-4 h-4" />
                        ) : (
                          <TrendingUp className="w-4 h-4" />
                        )
                      ) : (
                        <UserCheck className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-black text-[13.5px] text-white leading-snug">
                        {feedback.statusTitle}
                      </div>
                      {feedback.statusSubtitle && (
                        <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                          {feedback.statusSubtitle}
                        </p>
                      )}
                      {feedback.scheduledJobId && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <button
                            type="button"
                            onClick={() => {
                              refreshScheduledJobs();
                              setActiveTab('scheduled');
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#D9B23B]/20 border border-[#D9B23B]/45 text-[#F3D26B] font-bold text-[11px] inline-flex items-center gap-1 touch-manipulation"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            <span>عرض المجدولة</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              cancelScheduledMobileMessage(feedback.scheduledJobId!);
                              refreshScheduledJobs();
                              setFeedback((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      tone: 'info',
                                      statusTitle: 'تم إلغاء الرسالة المجدولة',
                                      statusSubtitle: undefined,
                                      scheduledJobId: undefined,
                                    }
                                  : prev
                              );
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-red-500/15 border border-red-400/35 text-red-200 font-bold text-[11px] inline-flex items-center gap-1 touch-manipulation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>إلغاء الجدولة</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Message Composer + Quick Schedule Presets */}
                  {feedback.matches.length > 0 && (
                    <div className="space-y-2 border-t border-slate-800 pt-2.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
                        <span>نص الرسالة (للإرسال الفوري أو الجدولة):</span>
                        {feedback.matches[0]?.party && (
                          <button
                            type="button"
                            onClick={() => {
                              const p = feedback.matches[0].party;
                              if (!p) return;
                              try {
                                setDraftMessage(buildCustomerReminderMsg(p, true));
                              } catch {
                                // ignore
                              }
                            }}
                            className="text-[#F3D26B] hover:underline font-bold"
                          >
                            تعبئة تذكير الحساب
                          </button>
                        )}
                      </div>
                      <textarea
                        value={draftMessage}
                        onChange={(e) => setDraftMessage(e.target.value)}
                        rows={2}
                        placeholder="اكتب نص الرسالة..."
                        className="w-full rounded-xl bg-[#0B0D11] border border-slate-700 focus:border-[#D9B23B] focus:outline-none p-2.5 text-[12px] text-slate-100 leading-relaxed resize-none"
                      />

                      {/* Schedule Time Selector */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1 font-bold text-[#F3D26B]">
                            <Clock className="w-3.5 h-3.5" />
                            <span>موعد الجدولة:</span>
                          </span>
                          <span className="font-mono-num text-slate-200 font-bold">
                            {formatScheduleDateTime(selectedScheduleMs)}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {SCHEDULE_PRESETS.map((preset) => (
                            <button
                              key={preset.key}
                              type="button"
                              onClick={() => {
                                setSchedulePresetKey(preset.key);
                                setCustomDateTimeOpen(false);
                                setSelectedScheduleMs(Date.now() + preset.ms);
                              }}
                              className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-bold touch-manipulation ${
                                schedulePresetKey === preset.key
                                  ? 'bg-[#D9B23B] text-[#0B0D11] border-[#D9B23B]'
                                  : 'bg-[#0B0D11] text-slate-300 border-slate-700'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              setSchedulePresetKey('custom');
                              setCustomDateTimeOpen((v) => !v);
                            }}
                            className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-bold touch-manipulation ${
                              schedulePresetKey === 'custom'
                                ? 'bg-[#D9B23B] text-[#0B0D11] border-[#D9B23B]'
                                : 'bg-[#0B0D11] text-slate-300 border-slate-700'
                            }`}
                          >
                            وقت مخصص
                          </button>
                        </div>
                        {customDateTimeOpen && (
                          <input
                            type="datetime-local"
                            dir="ltr"
                            value={toDatetimeLocalValue(selectedScheduleMs)}
                            onChange={(e) => {
                              const parsedMs = new Date(e.target.value).getTime();
                              if (!Number.isNaN(parsedMs)) {
                                setSelectedScheduleMs(parsedMs);
                              }
                            }}
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#0B0D11] border border-[#D9B23B]/45 text-[12px] text-slate-100"
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {/* Matched Contacts (ERP + Phone Contacts) */}
                  {feedback.matches.length > 0 && (
                    <div className="space-y-2">
                      {feedback.matches.map((m) => {
                        const partySummaries = m.party
                          ? (partyMultiCurrencyMap.get(m.party.id)?.currencySummaries || []).filter(
                              (s) => Math.abs(s.closingBalance) > 0.009
                            )
                          : [];
                        return (
                          <div
                            key={m.id}
                            className="rounded-xl bg-[#0D1118] border border-slate-700/80 p-3 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-[13.5px] text-white leading-snug break-words">
                                  {m.name}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 mt-0.5">
                                  <span
                                    className={
                                      m.source === 'erp'
                                        ? 'font-bold text-[#F3D26B]'
                                        : 'font-bold text-sky-300'
                                    }
                                  >
                                    {m.sourceLabel}
                                  </span>
                                  <span dir="ltr" className="font-mono-num">
                                    {m.phone || 'بدون رقم'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {partySummaries.length > 0 && (
                              <div className="flex flex-wrap gap-2 text-[11px] font-mono-num border-t border-slate-800 pt-1.5">
                                {partySummaries.map((s) => (
                                  <span
                                    key={s.currency}
                                    dir="ltr"
                                    className={
                                      s.closingBalance > 0
                                        ? 'font-bold text-red-400'
                                        : 'font-bold text-emerald-400'
                                    }
                                  >
                                    {formatMoney(Math.abs(s.closingBalance), s.currency)}{' '}
                                    {s.closingBalance > 0 ? '(عليه)' : '(له)'}
                                  </span>
                                ))}
                              </div>
                            )}

                            {/* Instant Actions */}
                            <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                              <button
                                type="button"
                                disabled={!m.phone}
                                onClick={() => runDirectAction('call', m.phone, m.name, '')}
                                className="min-h-[38px] rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-400/35 text-sky-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                              >
                                <PhoneCall className="w-3.5 h-3.5" />
                                <span>اتصال</span>
                              </button>

                              <button
                                type="button"
                                disabled={!m.phone}
                                onClick={() => {
                                  const msg =
                                    draftMessage.trim() ||
                                    (m.party
                                      ? getPreferredMessageForMatch(
                                          m,
                                          feedback.command,
                                          partyMultiCurrencyMap,
                                          buildCustomerReminderMsg
                                        )
                                      : '');
                                  runDirectAction('whatsapp', m.phone, m.name, msg);
                                }}
                                className="min-h-[38px] rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-400/35 text-emerald-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>واتساب</span>
                              </button>

                              <button
                                type="button"
                                disabled={!m.phone}
                                onClick={() => {
                                  const msg =
                                    draftMessage.trim() ||
                                    (m.party
                                      ? getPreferredMessageForMatch(
                                          m,
                                          feedback.command,
                                          partyMultiCurrencyMap,
                                          buildCustomerReminderMsg
                                        )
                                      : '');
                                  runDirectAction('sms', m.phone, m.name, msg);
                                }}
                                className="min-h-[38px] rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>SMS</span>
                              </button>
                            </div>

                            {/* Schedule Actions */}
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                disabled={!m.phone}
                                onClick={() => {
                                  const msg =
                                    draftMessage.trim() ||
                                    (m.party ? buildCustomerReminderMsg(m.party, true) : '');
                                  handleScheduleForMatch(m, 'sms', msg);
                                }}
                                className="min-h-[36px] rounded-xl bg-[#D9B23B]/15 hover:bg-[#D9B23B]/25 border border-[#D9B23B]/45 text-[#F3D26B] font-bold text-[11px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                                <span>جدولة SMS</span>
                              </button>

                              <button
                                type="button"
                                disabled={!m.phone}
                                onClick={() => {
                                  const msg =
                                    draftMessage.trim() ||
                                    (m.party ? buildCustomerReminderMsg(m.party, true) : '');
                                  handleScheduleForMatch(m, preferredWhatsAppApp, msg);
                                }}
                                className="min-h-[36px] rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 font-bold text-[11px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                                <span>جدولة واتساب</span>
                              </button>
                            </div>

                            {m.party && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenStatementModal(m.party!);
                                }}
                                className="w-full min-h-[34px] rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-slate-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1.5 touch-manipulation"
                              >
                                <BookOpen className="w-3.5 h-3.5 text-[#F3D26B]" />
                                <span>عرض كشف الحساب</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Read-only Accounting Summary Rows */}
                  {feedback.summaryRows && feedback.summaryRows.length > 0 && (
                    <div className="space-y-2">
                      {feedback.summaryRows.map((row, idx) => (
                        <div
                          key={`${row.title}-${idx}`}
                          className="rounded-xl bg-[#0D1118] border border-slate-700/80 p-3 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-[13px] text-white">{row.title}</div>
                              {row.subtitle && (
                                <div className="text-[10.5px] text-slate-400 font-mono-num" dir="ltr">
                                  {row.subtitle}
                                </div>
                              )}
                            </div>
                            {row.party && (
                              <div className="flex items-center gap-1 shrink-0">
                                {row.party.phone && (
                                  <>
                                    <button
                                      type="button"
                                      aria-label={`اتصال بـ ${row.party.name}`}
                                      onClick={() =>
                                        runDirectAction('call', row.party!.phone || '', row.party!.name, '')
                                      }
                                      className="w-8 h-8 rounded-lg bg-sky-600/20 border border-sky-400/30 text-sky-200 flex items-center justify-center touch-manipulation"
                                    >
                                      <PhoneCall className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`واتساب لـ ${row.party.name}`}
                                      onClick={() =>
                                        runDirectAction(
                                          'whatsapp',
                                          row.party!.phone || '',
                                          row.party!.name,
                                          buildCustomerReminderMsg(row.party!, true)
                                        )
                                      }
                                      className="w-8 h-8 rounded-lg bg-emerald-600/20 border border-emerald-400/30 text-emerald-200 flex items-center justify-center touch-manipulation"
                                    >
                                      <MessageCircle className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  aria-label={`كشف حساب ${row.party.name}`}
                                  onClick={() => {
                                    onClose();
                                    onOpenStatementModal(row.party!);
                                  }}
                                  className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 text-[#F3D26B] flex items-center justify-center touch-manipulation"
                                >
                                  <BookOpen className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="space-y-1 border-t border-slate-800 pt-1.5">
                            {row.values.map((v, vi) => (
                              <div
                                key={`${v.label}-${vi}`}
                                className="flex items-center justify-between gap-2 text-[12px]"
                              >
                                <span className="text-slate-400">{v.label}</span>
                                <span
                                  dir="ltr"
                                  className={`font-mono-num font-bold ${
                                    v.tone === 'debit'
                                      ? 'text-red-400'
                                      : v.tone === 'credit'
                                      ? 'text-emerald-400'
                                      : 'text-slate-200'
                                  }`}
                                >
                                  {v.amount}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* Scheduled Messages Tab */
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13.5px] font-black text-white">
                    الرسائل المجدولة ({pendingScheduledCount} قيد الانتظار)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {hasSchedulerBridge
                      ? 'SMS تُرسل تلقائياً في الخلفية بدون فتح التطبيق، وواتساب يظهر بتنبيه مباشر.'
                      : 'داخل المتصفح تعمل أثناء فتح التطبيق فقط. داخل APK تعمل حتى والشاشة مغلقة.'}
                  </p>
                </div>
                {scheduledJobs.some((j) => j.status !== 'pending') && (
                  <button
                    type="button"
                    onClick={() => {
                      clearCompletedScheduledMessages();
                      refreshScheduledJobs();
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold whitespace-nowrap shrink-0 touch-manipulation"
                  >
                    مسح المكتملة
                  </button>
                )}
              </div>

              {scheduledJobs.length === 0 ? (
                <div className="rounded-2xl bg-[#141923] border border-slate-800 p-6 text-center space-y-2">
                  <CalendarClock className="w-9 h-9 text-[#D9B23B]/60 mx-auto" />
                  <div className="text-[13px] font-bold text-slate-200">
                    لا توجد رسائل مجدولة حالياً
                  </div>
                  <p className="text-[11.5px] text-slate-400 leading-relaxed">
                    قل للمحاسب الذكي مثلاً: «أرسل لأحمد شمهان رسالة نصية بعد نص ساعة» أو اختر أي عميل من تبويب الأوامر الصوتية واضغط جدولة.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {scheduledJobs.map((job) => {
                    const isPending = job.status === 'pending';
                    const isWa = job.channel !== 'sms';
                    return (
                      <div
                        key={job.id}
                        className="rounded-2xl bg-[#141923] border border-slate-700/80 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-[13.5px] text-white truncate">
                              {job.recipientName}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-400">
                              <span
                                className={
                                  isWa ? 'font-bold text-emerald-300' : 'font-bold text-[#F3D26B]'
                                }
                              >
                                {isWa ? 'واتساب' : 'SMS'}
                              </span>
                              <span dir="ltr" className="font-mono-num">
                                {job.phone}
                              </span>
                            </div>
                          </div>

                          <span
                            className={`text-[10.5px] font-extrabold shrink-0 ${
                              job.status === 'sent'
                                ? 'text-emerald-400'
                                : job.status === 'notified'
                                ? 'text-sky-300'
                                : job.status === 'failed'
                                ? 'text-red-400'
                                : 'text-[#F3D26B]'
                            }`}
                          >
                            {job.status === 'sent'
                              ? 'تم الإرسال ✓'
                              : job.status === 'notified'
                              ? 'تم التنبيه'
                              : job.status === 'failed'
                              ? 'تعذر الإرسال'
                              : formatScheduleTimeRemaining(job.triggerAtMs)}
                          </span>
                        </div>

                        {job.message && (
                          <div className="rounded-xl bg-[#0B0D11] border border-slate-800 px-2.5 py-2 text-[11.5px] text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                            {job.message}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-[10.5px] text-slate-400 font-mono-num">
                            {formatScheduleDateTime(job.triggerAtMs)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (isWa) {
                                  executePhoneWhatsApp(
                                    job.phone,
                                    job.message,
                                    countryCode,
                                    job.channel === 'whatsapp_business'
                                      ? 'whatsapp_business'
                                      : 'whatsapp'
                                  );
                                } else {
                                  executePhoneSms(job.phone, job.message, countryCode);
                                }
                              }}
                              className="min-h-[32px] px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold touch-manipulation"
                            >
                              إرسال الآن
                            </button>
                            <button
                              type="button"
                              aria-label={isPending ? 'إلغاء الجدولة' : 'حذف'}
                              onClick={() => {
                                cancelScheduledMobileMessage(job.id);
                                refreshScheduledJobs();
                              }}
                              className="min-h-[32px] px-2 rounded-lg bg-red-500/15 border border-red-400/35 text-red-200 inline-flex items-center gap-1 text-[11px] font-bold touch-manipulation"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{isPending ? 'إلغاء' : 'حذف'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
