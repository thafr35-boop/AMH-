import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BellRing,
  BookOpen,
  BookUser,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  Wallet,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { ImeSafeTextarea, isImeComposingKeyEvent } from './ImeSafeControls';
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
  parseMobileVoiceCommandChain,
  ParsedMobileVoiceCommand,
  PhoneContactEntry,
  pickContactsViaBrowserApi,
  requestNativeContactsPermission,
  ScheduledMessageChannel,
  ScheduledMobileMessage,
  scheduleMobileMessage,
  UnifiedVoiceContactMatch,
  VoiceSummaryKind,
} from '../lib/mobileVoiceCommands';
import {
  CurrencyBalanceSummary,
  MultiCurrencyStatementResult,
} from '../lib/multiCurrencyStatement';
import { auth } from '../lib/firebase';
import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from '../lib/appPackager';
import { getSavedCustomCloudOrigin, isPreviewAuthGateOrigin } from '../lib/customCloudOrigin';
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

interface SummaryRow {
  title: string;
  subtitle?: string;
  values: Array<{ label: string; amount: string; tone?: 'debit' | 'credit' | 'neutral' }>;
  party?: Party;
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
  summaryRows?: SummaryRow[];
}

interface ProposedMobileAction {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
}

interface ActionQueueStep {
  id: string;
  command: ParsedMobileVoiceCommand;
  matches: UnifiedVoiceContactMatch[];
  selectedMatch?: UnifiedVoiceContactMatch;
  draftMessage: string;
  status: 'pending' | 'done' | 'skipped' | 'needs_choice' | 'not_found';
  resultNote?: string;
}

interface ActionQueueState {
  id: string;
  steps: ActionQueueStep[];
  createdAt: number;
  returnPromptVisible?: boolean;
}

const VALID_SUMMARY_KINDS = new Set<VoiceSummaryKind>([
  'debts',
  'suppliers',
  'cashboxes',
  'top_debtors',
  'today_sales',
  'today_expenses',
  'latest_activity',
  'overview',
]);

function geminiActionsToCommands(
  actions: ProposedMobileAction[],
  rawFallbackText: string
): ParsedMobileVoiceCommand[] {
  const out: ParsedMobileVoiceCommand[] = [];
  for (const act of actions) {
    const args = act.args || {};
    const recipientName = String(args.recipientName || '').trim();
    const phone = String(args.phone || '').trim() || undefined;
    const messageText = String(args.message || '').trim();
    const wantsReminderTemplate = Boolean(args.useDebtReminder);
    const delayMin = Number(args.scheduleDelayMinutes || 0);
    const hasDelay = Number.isFinite(delayMin) && delayMin > 0;
    const scheduledAtMs = hasDelay ? Date.now() + Math.min(delayMin, 60 * 24 * 14) * 60_000 : undefined;
    const scheduleLabel = scheduledAtMs ? formatScheduleDateTime(scheduledAtMs) : undefined;

    if (act.toolName === 'mobile_call_contact' && (recipientName || phone)) {
      out.push({
        rawText: rawFallbackText,
        normalizedText: recipientName,
        intent: 'call',
        recipientQuery: recipientName,
        spokenPhone: phone,
        messageText: '',
        wantsReminderTemplate: false,
      });
    } else if (act.toolName === 'mobile_send_whatsapp' && (recipientName || phone)) {
      out.push({
        rawText: rawFallbackText,
        normalizedText: recipientName,
        intent: 'whatsapp',
        recipientQuery: recipientName,
        spokenPhone: phone,
        messageText,
        wantsReminderTemplate: wantsReminderTemplate || (!messageText && Boolean(recipientName)),
        ...(scheduledAtMs ? { scheduledAtMs, scheduleLabel } : {}),
      });
    } else if (act.toolName === 'mobile_send_sms' && (recipientName || phone)) {
      out.push({
        rawText: rawFallbackText,
        normalizedText: recipientName,
        intent: 'sms',
        recipientQuery: recipientName,
        spokenPhone: phone,
        messageText,
        wantsReminderTemplate,
        ...(scheduledAtMs ? { scheduledAtMs, scheduleLabel } : {}),
      });
    } else if (act.toolName === 'mobile_lookup_balance' && recipientName) {
      out.push({
        rawText: rawFallbackText,
        normalizedText: recipientName,
        intent: 'balance',
        recipientQuery: recipientName,
        messageText: '',
        wantsReminderTemplate: false,
      });
    } else if (act.toolName === 'mobile_get_summary') {
      const rawKind = String(args.kind || 'overview').trim() as VoiceSummaryKind;
      out.push({
        rawText: rawFallbackText,
        normalizedText: rawKind,
        intent: 'summary',
        summaryKind: VALID_SUMMARY_KINDS.has(rawKind) ? rawKind : 'overview',
        recipientQuery: '',
        messageText: '',
        wantsReminderTemplate: false,
      });
    }
  }
  return out;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  isVoice?: boolean;
  feedback?: AssistantFeedback;
  tone?: 'success' | 'info' | 'warning' | 'error';
  queueSnapshot?: ActionQueueStep[];
}

const CHAT_HISTORY_KEY = 'amh_mobile_smart_chat_v2';
const CURRENCY_ORDER: CurrencyCode[] = ['YER', 'SAR', 'USD'];
const CURRENCY_LABELS: Record<CurrencyCode, string> = {
  YER: 'ريال يمني',
  SAR: 'ريال سعودي',
  USD: 'دولار',
};

const SCHEDULE_PRESETS = [
  { key: '15m', label: '+15 د', ms: 15 * 60_000 },
  { key: '30m', label: '+30 د', ms: 30 * 60_000 },
  { key: '1h', label: '+1 س', ms: 60 * 60_000 },
  { key: '2h', label: '+2 س', ms: 2 * 60 * 60_000 },
];

function nowTimeLabel(): string {
  try {
    return new Date().toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}

function getBrowserSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة التسجيل الصوتي.'));
    reader.readAsDataURL(blob);
  });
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

function loadSavedChatMessages(): ChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CHAT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m): m is ChatMessage => Boolean(m && typeof m === 'object' && 'id' in m && 'role' in m && 'text' in m))
      .slice(-30)
      .map((m) => ({
        id: String(m.id),
        role: m.role === 'user' ? 'user' : 'assistant',
        text: String(m.text || ''),
        timestamp: String(m.timestamp || ''),
        isVoice: Boolean(m.isVoice),
        tone: m.tone,
      }));
  } catch {
    return [];
  }
}

function persistChatMessages(list: ChatMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    const compact = list.slice(-30).map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      timestamp: m.timestamp,
      isVoice: m.isVoice,
      tone: m.tone,
    }));
    window.localStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(compact));
  } catch {
    // ignore storage errors
  }
}

function resolveSmartApiUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const host = (window.location.hostname || '').toLowerCase();
  const isLocalNative =
    window.location.protocol === 'capacitor:' ||
    host === 'localhost' ||
    host === '127.0.0.1';
  if (!isLocalNative) return '/api/smart-accountant';
  const saved = getSavedCustomCloudOrigin();
  if (saved && !isPreviewAuthGateOrigin(saved)) {
    return `${saved.replace(/\/+$/, '')}/api/smart-accountant`;
  }
  const winOrigin = (window as unknown as { __AMH_CLOUD_ORIGIN__?: unknown }).__AMH_CLOUD_ORIGIN__;
  if (typeof winOrigin === 'string' && /^https:\/\//i.test(winOrigin.trim()) && !isPreviewAuthGateOrigin(winOrigin)) {
    return `${winOrigin.trim().replace(/\/+$/, '')}/api/smart-accountant`;
  }
  if (!isPreviewAuthGateOrigin(AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN)) {
    return `${AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN.replace(/\/+$/, '')}/api/smart-accountant`;
  }
  return null;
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
  const [activeTab, setActiveTab] = useState<'chat' | 'scheduled'>('chat');
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadSavedChatMessages());
  const [inputText, setInputText] = useState('');
  const [partialText, setPartialText] = useState('');
  const [listening, setListening] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState('جارٍ التحليل...');
  const [offlineVoiceMode, setOfflineVoiceMode] = useState(false);
  const [showOptionsStrip, setShowOptionsStrip] = useState(false);
  const [showQuickSheet, setShowQuickSheet] = useState(false);
  const [activeQueue, setActiveQueue] = useState<ActionQueueState | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voicePackMissing, setVoicePackMissing] = useState(false);
  const [autoExecute, setAutoExecute] = useState(true);
  const [phoneContacts, setPhoneContacts] = useState<PhoneContactEntry[]>([]);
  const [contactsPermissionGranted, setContactsPermissionGranted] = useState(false);
  const [contactsBridgePresent, setContactsBridgePresent] = useState(false);
  const [draftMessages, setDraftMessages] = useState<Record<string, string>>({});
  const [browserPickBusy, setBrowserPickBusy] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );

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
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const cancelRecordingRef = useRef(false);
  const partialRef = useRef('');
  const recordTimerRef = useRef<number | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const leftForExternalActionRef = useRef(false);
  const executeCommandRef = useRef<
    (
      raw: string,
      opts?: {
        isVoice?: boolean;
        aiReplyFallback?: string;
        skipUserEcho?: boolean;
        aiActions?: ProposedMobileAction[];
      }
    ) => void
  >(() => {});

  const activeParties = useMemo(
    () => parties.filter((p) => p && (p as { isDeleted?: boolean }).isDeleted !== true),
    [parties]
  );

  const activeInvoices = useMemo(
    () => invoices.filter((inv) => inv && (inv as { isDeleted?: boolean }).isDeleted !== true),
    [invoices]
  );

  const activeVouchers = useMemo(
    () => vouchers.filter((v) => v && (v as { isDeleted?: boolean }).isDeleted !== true),
    [vouchers]
  );

  const sampleCustomerName = useMemo(() => {
    const withBalance = activeParties.find((p) => {
      const s = partyMultiCurrencyMap.get(p.id);
      return p.partyType !== 'supplier' && (s?.currencySummaries || []).some((x) => Math.abs(x.closingBalance) > 0.01);
    });
    return (withBalance || activeParties[0])?.name || 'أحمد محمد';
  }, [activeParties, partyMultiCurrencyMap]);

  const quickExamples = useMemo(
    () => [
      { label: 'إجمالي الديون', cmd: 'إجمالي الديون' },
      { label: 'أرصدة الصناديق', cmd: 'الصناديق' },
      { label: 'مبيعات اليوم', cmd: 'مبيعات اليوم' },
      { label: 'مصروفات اليوم', cmd: 'مصروفات اليوم' },
      { label: 'آخر الحركات', cmd: 'آخر حركة' },
      { label: `كشف ${sampleCustomerName.split(' ')[0]}`, cmd: `كم حساب ${sampleCustomerName}` },
    ],
    [sampleCustomerName]
  );

  const appendMessage = useCallback((msg: ChatMessage) => {
    setMessages((prev) => {
      const next = [...prev, msg].slice(-40);
      persistChatMessages(next);
      return next;
    });
  }, []);

  const stopAllAudioTracks = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      mediaStreamRef.current = null;
    }
  }, []);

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
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && leftForExternalActionRef.current) {
        leftForExternalActionRef.current = false;
        setActiveQueue((prev) => {
          if (!prev) return null;
          const hasNext = prev.steps.some((s) => s.status === 'pending' || s.status === 'needs_choice');
          return hasNext ? { ...prev, returnPromptVisible: true } : prev;
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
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
    partialRef.current = '';
  }, [open, refreshContacts, refreshScheduledJobs]);

  // Keep scroll pinned to newest chat message smoothly
  useEffect(() => {
    if (!open || activeTab !== 'chat') return;
    const id = window.setTimeout(() => {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);
    return () => window.clearTimeout(id);
  }, [open, activeTab, messages.length, processing, listening]);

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

  const stopBrowserRecognition = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
  }, []);

  // Cleanup all mic/audio resources on close or unmount
  useEffect(() => {
    if (!open) {
      cancelRecordingRef.current = true;
      stopBrowserRecognition();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      mediaRecorderRef.current = null;
      stopAllAudioTracks();
      const nv = getNativeVoiceBridge();
      if (listening && nv && typeof nv.stopListening === 'function') {
        try {
          nv.stopListening();
        } catch {
          // ignore
        }
      }
      setListening(false);
      setRecordingSec(0);
      setPartialText('');
      partialRef.current = '';
    }
  }, [open, listening, stopAllAudioTracks, stopBrowserRecognition]);

  const pendingScheduledCount = useMemo(
    () => scheduledJobs.filter((j) => j.status === 'pending').length,
    [scheduledJobs]
  );

  const totalsByCurrency = useMemo(() => {
    const debts: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const credits: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const suppliersOwed: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const debtors: Array<{
      party: Party;
      summaries: CurrencyBalanceSummary[];
      rankScore: number;
    }> = [];
    const supplierRows: Array<{
      party: Party;
      summaries: CurrencyBalanceSummary[];
      rankScore: number;
    }> = [];

    for (const party of activeParties) {
      const stmt = partyMultiCurrencyMap.get(party.id);
      if (!stmt) continue;
      const nonZero = stmt.currencySummaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
      if (nonZero.length === 0) continue;
      let debitScore = 0;
      let creditScore = 0;
      for (const s of nonZero) {
        const scoreWeight = s.currency === 'USD' ? 500 : s.currency === 'SAR' ? 140 : 1;
        if (s.closingBalance > 0) {
          debts[s.currency] += s.closingBalance;
          debitScore += s.closingBalance * scoreWeight;
        } else {
          const absVal = Math.abs(s.closingBalance);
          credits[s.currency] += absVal;
          if (party.partyType === 'supplier') {
            suppliersOwed[s.currency] += absVal;
          }
          creditScore += absVal * scoreWeight;
        }
      }
      if (debitScore > 0) {
        debtors.push({
          party,
          summaries: nonZero.filter((s) => s.closingBalance > 0),
          rankScore: debitScore,
        });
      }
      if (party.partyType === 'supplier' && creditScore > 0) {
        supplierRows.push({
          party,
          summaries: nonZero.filter((s) => s.closingBalance < 0),
          rankScore: creditScore,
        });
      }
    }

    debtors.sort((a, b) => b.rankScore - a.rankScore);
    supplierRows.sort((a, b) => b.rankScore - a.rankScore);
    return {
      debts,
      credits,
      suppliersOwed,
      topDebtors: debtors.slice(0, 6),
      topSuppliers: supplierRows.slice(0, 6),
    };
  }, [activeParties, partyMultiCurrencyMap]);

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
          id: `fb_${Date.now()}`,
          command,
          statusTitle: 'إجمالي الديون المستحقة (معزولة لكل عملة)',
          statusSubtitle: `${totalsByCurrency.topDebtors.length > 0 ? 'تحديث مباشر من بيانات الهاتف بدون نت' : 'لا توجد ديون حالية'}`,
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

      if (kind === 'suppliers') {
        const values = CURRENCY_ORDER.map((cur) => ({
          label: `مستحق للموردين (${CURRENCY_LABELS[cur]})`,
          amount: formatMoney(totalsByCurrency.suppliersOwed[cur], cur),
          tone: 'debit' as const,
        }));
        return {
          id: `fb_${Date.now()}`,
          command,
          statusTitle: 'مستحقات الموردين (كم علينا)',
          statusSubtitle: `${totalsByCurrency.topSuppliers.length} مورد برصيد دائن`,
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: [
            { title: 'إجمالي المستحقات للموردين', values },
            ...totalsByCurrency.topSuppliers.map((s) => ({
              title: s.party.name,
              subtitle: s.party.phone || 'بدون رقم',
              party: s.party,
              values: s.summaries.map((x) => ({
                label: CURRENCY_LABELS[x.currency],
                amount: formatMoney(Math.abs(x.closingBalance), x.currency),
                tone: 'debit' as const,
              })),
            })),
          ],
        };
      }

      if (kind === 'cashboxes') {
        return {
          id: `fb_${Date.now()}`,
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
          id: `fb_${Date.now()}`,
          command,
          statusTitle: 'أكثر العملاء مديونية',
          statusSubtitle: 'اضغط للاتصال أو واتساب أو فتح الكشف',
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

      if (kind === 'today_expenses') {
        const payByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        let payCount = 0;
        const rows: SummaryRow[] = [];
        for (const v of activeVouchers) {
          if (v.status !== 'posted' || v.voucherType !== 'payment') continue;
          if (String(v.date || '').slice(0, 10) !== today) continue;
          payCount += 1;
          const amt = Number(v.nativeAmount ?? v.totalAmount ?? 0) || 0;
          const cur = (v.currency || 'YER') as CurrencyCode;
          payByCur[cur] = (payByCur[cur] || 0) + amt;
          if (rows.length < 6) {
            rows.push({
              title: v.partyName || v.description || `سند صرف ${v.voucherNo || ''}`,
              subtitle: v.voucherNo || v.date,
              values: [{ label: CURRENCY_LABELS[cur] || cur, amount: formatMoney(amt, cur), tone: 'debit' }],
            });
          }
        }
        const totalVals = CURRENCY_ORDER.filter((c) => payByCur[c] > 0.009).map((c) => ({
          label: CURRENCY_LABELS[c],
          amount: formatMoney(payByCur[c], c),
          tone: 'debit' as const,
        }));
        return {
          id: `fb_${Date.now()}`,
          command,
          statusTitle: `سندات الصرف ومصروفات اليوم (${today})`,
          statusSubtitle: `${payCount} سند صرف مرحّل`,
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: [
            {
              title: 'إجمالي المصروفات والمدفوعات اليوم',
              values:
                totalVals.length > 0
                  ? totalVals
                  : [{ label: 'الحالة', amount: 'لا توجد مصروفات مسجلة اليوم', tone: 'neutral' }],
            },
            ...rows,
          ],
        };
      }

      if (kind === 'latest_activity') {
        const recentInv = activeInvoices
          .filter((i) => i.status === 'posted')
          .slice(0, 3)
          .map((i): SummaryRow => ({
            title: `فاتورة ${i.invoiceNo || ''} — ${i.partyName || 'نقدي'}`,
            subtitle: i.date,
            values: [
              {
                label: i.invoiceType === 'sale' ? 'بيع' : i.invoiceType === 'purchase' ? 'شراء' : 'مرتجع',
                amount: formatMoney(i.total || 0, (i.currency || 'YER') as CurrencyCode),
                tone: 'neutral',
              },
            ],
          }));
        const recentVch = activeVouchers
          .filter((v) => v.status === 'posted')
          .slice(0, 3)
          .map((v): SummaryRow => {
            const cur = (v.currency || 'YER') as CurrencyCode;
            return {
              title: `سند ${v.voucherNo || ''} — ${v.partyName || v.description || ''}`,
              subtitle: v.date,
              values: [
                {
                  label: v.voucherType === 'receipt' ? 'قبض' : v.voucherType === 'payment' ? 'صرف' : 'قيد',
                  amount: formatMoney(v.nativeAmount ?? v.totalAmount ?? 0, cur),
                  tone: v.voucherType === 'receipt' ? 'credit' : 'debit',
                },
              ],
            };
          });
        return {
          id: `fb_${Date.now()}`,
          command,
          statusTitle: 'أحدث الحركات المرحّلة (بدون المحذوفات)',
          statusSubtitle: 'آخر 3 فواتير و3 سندات',
          tone: 'info',
          matches: [],
          draftMessage: '',
          summaryRows: [...recentInv, ...recentVch],
        };
      }

      if (kind === 'today_sales') {
        const salesByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        const receiptsByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        const paymentsByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
        let saleCount = 0;
        let receiptCount = 0;
        let paymentCount = 0;

        for (const inv of activeInvoices) {
          if (inv.status !== 'posted' || inv.invoiceType !== 'sale') continue;
          if (String(inv.date || '').slice(0, 10) !== today) continue;
          saleCount += 1;
          salesByCur[inv.currency] = (salesByCur[inv.currency] || 0) + (inv.total || 0);
        }
        for (const v of activeVouchers) {
          if (v.status !== 'posted') continue;
          if (String(v.date || '').slice(0, 10) !== today) continue;
          const amt = Number(v.nativeAmount ?? v.totalAmount ?? 0) || 0;
          if (v.voucherType === 'receipt') {
            receiptCount += 1;
            receiptsByCur[v.currency] = (receiptsByCur[v.currency] || 0) + amt;
          } else if (v.voucherType === 'payment') {
            paymentCount += 1;
            paymentsByCur[v.currency] = (paymentsByCur[v.currency] || 0) + amt;
          }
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
        const payVals = CURRENCY_ORDER.filter((c) => paymentsByCur[c] > 0.009).map((c) => ({
          label: CURRENCY_LABELS[c],
          amount: formatMoney(paymentsByCur[c], c),
          tone: 'debit' as const,
        }));

        return {
          id: `fb_${Date.now()}`,
          command,
          statusTitle: `ملخص اليوم (${today})`,
          statusSubtitle: `${saleCount} بيع · ${receiptCount} قبض · ${paymentCount} صرف`,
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
            {
              title: 'سندات الصرف اليوم',
              values:
                payVals.length > 0
                  ? payVals
                  : [{ label: 'الحالة', amount: 'لا توجد سندات صرف اليوم', tone: 'neutral' }],
            },
          ],
        };
      }

      return {
        id: `fb_${Date.now()}`,
        command,
        statusTitle: 'نظرة عامة سريعة على النظام',
        statusSubtitle: `${activeParties.length} حساب نشط · ${phoneContacts.length} جهة اتصال متاحة`,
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
                tone: (s.closingBalance >= 0 ? 'credit' : 'debit') as 'credit' | 'debit',
              })),
            };
          }),
        ],
      };
    },
    [activeInvoices, activeParties.length, activeVouchers, cashboxCards, phoneContacts.length, totalsByCurrency]
  );

  const runDirectAction = useCallback(
    (
      action: 'call' | 'sms' | 'whatsapp',
      phone: string,
      recipientName: string,
      message: string
    ): boolean => {
      if (!phone.trim()) {
        appendMessage({
          id: `sys_${Date.now()}`,
          role: 'assistant',
          tone: 'warning',
          timestamp: nowTimeLabel(),
          text: `لا يوجد رقم هاتف مسجل لـ «${recipientName}». أضف الرقم أو اختر جهة اتصال من الهاتف.`,
        });
        return false;
      }
      if (action === 'call') return executePhoneCall(phone, countryCode);
      if (action === 'sms') return executePhoneSms(phone, message, countryCode);
      return executePhoneWhatsApp(phone, message, countryCode, preferredWhatsAppApp);
    },
    [appendMessage, countryCode, preferredWhatsAppApp]
  );

  const handleScheduleForMatch = useCallback(
    (
      match: UnifiedVoiceContactMatch,
      channel: ScheduledMessageChannel,
      msgOverride?: string,
      triggerAtOverride?: number,
      silentAppend = false
    ): ScheduledMobileMessage | null => {
      if (!match.phone.trim()) {
        appendMessage({
          id: `sys_${Date.now()}`,
          role: 'assistant',
          tone: 'warning',
          timestamp: nowTimeLabel(),
          text: `لا يوجد رقم هاتف مسجل لـ «${match.name}».`,
        });
        return null;
      }
      const message = (msgOverride ?? '').trim();
      if (channel === 'sms' && !message) {
        appendMessage({
          id: `sys_${Date.now()}`,
          role: 'assistant',
          tone: 'warning',
          timestamp: nowTimeLabel(),
          text: 'اكتب نص الرسالة النصية أولاً أو اضغط «تعبئة تذكير الحساب» قبل الجدولة.',
        });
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
      if (job && !silentAppend) {
        refreshScheduledJobs();
        const chLabel = channel === 'sms' ? 'SMS' : 'واتساب';
        appendMessage({
          id: `sch_${Date.now()}`,
          role: 'assistant',
          tone: 'success',
          timestamp: nowTimeLabel(),
          text: `تمت جدولة رسالة ${chLabel} لـ ${match.name}`,
          feedback: {
            id: `fb_${Date.now()}`,
            command: {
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
            matches: [],
            draftMessage: message,
            scheduledJobId: job.id,
          },
        });
      }
      return job;
    },
    [appendMessage, countryCode, refreshScheduledJobs, selectedScheduleMs]
  );

  const askCloudSmartAccountant = useCallback(
    async (params: {
      text?: string;
      audioBase64?: string;
      audioMimeType?: string;
      voiceHintText?: string;
    }): Promise<{
      reply?: string;
      transcribedText?: string;
      proposedActions?: ProposedMobileAction[];
      error?: string;
    } | null> => {
      const apiUrl = resolveSmartApiUrl();
      if (!apiUrl || !isOnline) return null;

      let idToken = '';
      try {
        idToken = (await auth.currentUser?.getIdToken()) || '';
      } catch {
        idToken = '';
      }
      if (!idToken) return null;

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 35_000) : null;
      try {
        const systemSnapshot = {
          baseCurrency: 'YER',
          parties: activeParties.slice(0, 80).map((p) => {
            const stmt = partyMultiCurrencyMap.get(p.id);
            const balances = (stmt?.currencySummaries || [])
              .filter((s) => Math.abs(s.closingBalance) > 0.01)
              .map((s) => `${s.currency}:${s.closingBalance.toFixed(2)}`)
              .join(' | ');
            return { name: p.name, type: p.partyType, phone: p.phone || '', balances };
          }),
          cashboxes: cashboxCards.map((cb) => ({
            name: cb.name,
            balances: cb.summaries
              .filter((s) => Math.abs(s.closingBalance) > 0.01)
              .map((s) => `${s.currency}:${s.closingBalance.toFixed(2)}`)
              .join(' | '),
          })),
          recentInvoices: activeInvoices
            .filter((i) => i.status === 'posted')
            .slice(0, 10)
            .map((i) => ({ no: i.invoiceNo, party: i.partyName, total: i.total, currency: i.currency, date: i.date })),
          recentVouchers: activeVouchers
            .filter((v) => v.status === 'posted')
            .slice(0, 10)
            .map((v) => ({
              no: v.voucherNo,
              type: v.voucherType,
              party: v.partyName || '',
              amount: v.nativeAmount ?? v.totalAmount,
              currency: v.currency || 'YER',
              date: v.date,
            })),
        };

        const historyTail = messages
          .slice(-6)
          .map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text }));
        if (params.text) {
          historyTail.push({ role: 'user', text: params.text });
        }

        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          ...(controller ? { signal: controller.signal } : {}),
          body: JSON.stringify({
            clientContext: 'mobile',
            messages: historyTail,
            systemSnapshot,
            todayDate: realTodayISO(),
            analysisMode: 'fast',
            ...(params.audioBase64
              ? {
                  audioBase64: params.audioBase64,
                  audioMimeType: params.audioMimeType || 'audio/webm',
                  voiceHintText: params.voiceHintText || '',
                }
              : {}),
          }),
        });
        const raw = await res.text();
        if (!raw || /^\s*<!doctype|^\s*<html/i.test(raw)) return null;
        const json = JSON.parse(raw) as {
          reply?: string;
          transcribedText?: string;
          proposedActions?: ProposedMobileAction[];
          error?: string;
        };
        if (!res.ok) return { error: json.error || `HTTP ${res.status}` };
        return json;
      } catch {
        return null;
      } finally {
        if (timer !== null) window.clearTimeout(timer);
      }
    },
    [activeInvoices, activeParties, activeVouchers, cashboxCards, isOnline, messages, partyMultiCurrencyMap]
  );

  const executeSingleQueueStep = useCallback(
    (step: ActionQueueStep, matchOverride?: UnifiedVoiceContactMatch): { status: ActionQueueStep['status']; note: string; launchedExternal: boolean } => {
      const cmd = step.command;
      if (cmd.intent === 'summary') {
        const fb = executeSummary(cmd);
        appendMessage({
          id: `ast_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'assistant',
          text: fb.statusTitle,
          tone: fb.tone,
          timestamp: nowTimeLabel(),
          feedback: fb,
        });
        return { status: 'done', note: fb.statusTitle, launchedExternal: false };
      }

      const target = matchOverride || step.selectedMatch;
      if (!target) {
        return { status: step.matches.length > 0 ? 'needs_choice' : 'not_found', note: 'لم يُحدد المستلم', launchedExternal: false };
      }

      const msg =
        step.draftMessage.trim() ||
        ((cmd.intent === 'whatsapp' || cmd.intent === 'sms') && target.party
          ? (() => {
              try {
                return buildCustomerReminderMsg(target.party, true);
              } catch {
                return '';
              }
            })()
          : '');

      if (cmd.intent === 'balance') {
        const fbId = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        setDraftMessages((prev) => ({ ...prev, [fbId]: msg }));
        appendMessage({
          id: `ast_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'assistant',
          tone: 'info',
          timestamp: nowTimeLabel(),
          text: `حساب ${target.name}`,
          feedback: {
            id: fbId,
            command: cmd,
            statusTitle: `حساب ${target.name}`,
            statusSubtitle: target.phone ? `${target.sourceLabel} · ${target.phone}` : target.sourceLabel,
            tone: 'info',
            matches: [target],
            draftMessage: msg,
          },
        });
        return { status: 'done', note: `تم عرض ${target.name}`, launchedExternal: false };
      }

      if (cmd.scheduledAtMs && (cmd.intent === 'sms' || cmd.intent === 'whatsapp')) {
        const ch: ScheduledMessageChannel = cmd.intent === 'sms' ? 'sms' : preferredWhatsAppApp;
        if (msg.trim() || ch !== 'sms') {
          handleScheduleForMatch(target, ch, msg, cmd.scheduledAtMs);
          return {
            status: 'done',
            note: `مجدول: ${target.name}`,
            launchedExternal: false,
          };
        }
        return { status: 'needs_choice', note: 'يتطلب نص رسالة', launchedExternal: false };
      }

      if (cmd.intent === 'call' || cmd.intent === 'whatsapp' || cmd.intent === 'sms') {
        const ok = runDirectAction(cmd.intent, target.phone, target.name, msg);
        if (ok) {
          leftForExternalActionRef.current = true;
        }
        const label =
          cmd.intent === 'call'
            ? `اتصال بـ ${target.name}`
            : cmd.intent === 'whatsapp'
            ? `واتساب لـ ${target.name}`
            : `SMS لـ ${target.name}`;
        return {
          status: ok ? 'done' : 'skipped',
          note: ok ? `جارٍ ${label}` : `تعذر ${label}`,
          launchedExternal: ok,
        };
      }

      return { status: 'skipped', note: 'أمر غير مدعوم', launchedExternal: false };
    },
    [appendMessage, buildCustomerReminderMsg, executeSummary, handleScheduleForMatch, preferredWhatsAppApp, runDirectAction]
  );

  const advanceQueueFrom = useCallback(
    (queueId: string, stepId: string, matchOverride?: UnifiedVoiceContactMatch) => {
      setActiveQueue((prev) => {
        if (!prev || prev.id !== queueId) return prev;
        const idx = prev.steps.findIndex((s) => s.id === stepId);
        if (idx < 0) return prev;
        const targetStep = prev.steps[idx];
        const res = executeSingleQueueStep(targetStep, matchOverride);
        const nextSteps = prev.steps.map((s, i) =>
          i === idx
            ? {
                ...s,
                ...(matchOverride ? { selectedMatch: matchOverride } : {}),
                status: res.status,
                resultNote: res.note,
              }
            : s
        );
        return { ...prev, steps: nextSteps, returnPromptVisible: false };
      });
    },
    [executeSingleQueueStep]
  );

  const skipQueueStep = useCallback((queueId: string, stepId: string) => {
    setActiveQueue((prev) => {
      if (!prev || prev.id !== queueId) return prev;
      return {
        ...prev,
        returnPromptVisible: false,
        steps: prev.steps.map((s) => (s.id === stepId ? { ...s, status: 'skipped', resultNote: 'تم التخطي' } : s)),
      };
    });
  }, []);

  const launchCommandQueue = useCallback(
    (commands: ParsedMobileVoiceCommand[], labelText?: string) => {
      const currentContacts = phoneContacts.length > 0 ? phoneContacts : loadPhoneContacts(false);
      if (currentContacts.length !== phoneContacts.length) {
        setPhoneContacts(currentContacts);
      }

      const builtSteps: ActionQueueStep[] = commands.map((cmd, idx) => {
        const sid = `qstep_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
        if (cmd.intent === 'summary') {
          return { id: sid, command: cmd, matches: [], draftMessage: '', status: 'pending' };
        }
        if (cmd.spokenPhone && !cmd.recipientQuery.replace(/[\d+\s\-()]/g, '').trim()) {
          const directMatch: UnifiedVoiceContactMatch = {
            id: `direct:${cmd.spokenPhone}`,
            name: cmd.spokenPhone,
            phone: cmd.spokenPhone,
            normalizedPhone: cmd.spokenPhone.replace(/\D/g, ''),
            source: 'phone',
            sourceLabel: 'رقم مباشر',
            score: 1000,
          };
          return {
            id: sid,
            command: cmd,
            matches: [directMatch],
            selectedMatch: directMatch,
            draftMessage: cmd.messageText.trim(),
            status: 'pending',
          };
        }
        const matches = cmd.recipientQuery
          ? matchPartiesAndContacts(
              cmd.recipientQuery,
              activeParties,
              currentContacts,
              countryCode,
              cmd.altRecipientQuery
            )
          : [];
        if (matches.length === 0) {
          return {
            id: sid,
            command: cmd,
            matches: [],
            draftMessage: cmd.messageText.trim(),
            status: 'not_found',
            resultNote: `لم يُعثر على «${cmd.recipientQuery}»`,
          };
        }
        const unambiguous = isClearSingleAutoMatch(matches);
        const top = unambiguous || matches[0];
        const computedDraft = getPreferredMessageForMatch(
          top,
          cmd,
          partyMultiCurrencyMap,
          buildCustomerReminderMsg
        );
        return {
          id: sid,
          command: cmd,
          matches,
          selectedMatch: unambiguous || undefined,
          draftMessage: computedDraft,
          status: unambiguous ? 'pending' : 'needs_choice',
        };
      });

      const queueId = `queue_${Date.now()}`;
      let launchedExternal = false;
      const finalSteps = builtSteps.map((s) => ({ ...s }));

      if (autoExecute) {
        for (let i = 0; i < finalSteps.length; i += 1) {
          const s = finalSteps[i];
          if (s.status !== 'pending') continue;
          const isExternal = s.command.intent === 'call' || s.command.intent === 'whatsapp' || s.command.intent === 'sms';
          if (isExternal && launchedExternal) break;
          if (isExternal && s.command.scheduledAtMs) {
            const res = executeSingleQueueStep(s);
            finalSteps[i] = { ...s, status: res.status, resultNote: res.note };
            continue;
          }
          const res = executeSingleQueueStep(s);
          finalSteps[i] = { ...s, status: res.status, resultNote: res.note };
          if (res.launchedExternal) {
            launchedExternal = true;
          }
        }
      }

      const nextState: ActionQueueState = {
        id: queueId,
        steps: finalSteps,
        createdAt: Date.now(),
        returnPromptVisible: false,
      };
      setActiveQueue(nextState);

      const doneCount = finalSteps.filter((s) => s.status === 'done').length;
      const remainingCount = finalSteps.filter((s) => s.status === 'pending' || s.status === 'needs_choice').length;
      const summaryLine =
        labelText ||
        (remainingCount > 0
          ? `تم تجهيز ${finalSteps.length} عمليات متتالية — نُفذت ${doneCount}، والمتبقية ${remainingCount} جاهزة بضغطة واحدة بالأسفل.`
          : `تم تنفيذ ${doneCount} من ${finalSteps.length} عمليات بنجاح.`);

      appendMessage({
        id: `ast_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        role: 'assistant',
        tone: remainingCount > 0 ? 'info' : 'success',
        timestamp: nowTimeLabel(),
        text: summaryLine,
        queueSnapshot: finalSteps,
      });
    },
    [
      activeParties,
      appendMessage,
      autoExecute,
      buildCustomerReminderMsg,
      countryCode,
      executeSingleQueueStep,
      partyMultiCurrencyMap,
      phoneContacts,
    ]
  );

  const executeCommand = useCallback(
    (
      raw: string,
      opts?: {
        isVoice?: boolean;
        aiReplyFallback?: string;
        skipUserEcho?: boolean;
        aiActions?: ProposedMobileAction[];
      }
    ) => {
      const text = raw.trim();
      if (!text) return;

      setActiveTab('chat');
      setShowQuickSheet(false);
      setInputText('');
      if (!opts?.skipUserEcho) {
        appendMessage({
          id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'user',
          text,
          isVoice: Boolean(opts?.isVoice),
          timestamp: nowTimeLabel(),
        });
      }

      // If Gemini already returned structured mobile tool calls, execute them directly!
      if (opts?.aiActions && opts.aiActions.length > 0) {
        const aiCmds = geminiActionsToCommands(opts.aiActions, text);
        if (aiCmds.length > 1) {
          launchCommandQueue(aiCmds, opts.aiReplyFallback);
          return;
        }
        if (aiCmds.length === 1) {
          launchCommandQueue(aiCmds, opts.aiReplyFallback);
          return;
        }
      }

      // Multi-step sequential command chain (e.g., "اتصل لعبدالسلام الخدري ثم عثمان العولي ثم محمد علي فضل")
      const chain = parseMobileVoiceCommandChain(text);
      const hasAnyUnknown = chain.some((c) => c.intent === 'unknown');
      if (chain.length > 1 && !hasAnyUnknown) {
        launchCommandQueue(chain);
        return;
      }

      // If complex/ambiguous multi-clause text and Gemini is available, let Gemini resolve cleanly
      if (chain.length > 1 && hasAnyUnknown && isOnline && resolveSmartApiUrl() && auth.currentUser) {
        setProcessing(true);
        setProcessingLabel('جارٍ تحليل العمليات عبر Gemini...');
        void askCloudSmartAccountant({ text }).then((aiRes) => {
          setProcessing(false);
          const aiCmds =
            aiRes?.proposedActions && aiRes.proposedActions.length > 0
              ? geminiActionsToCommands(aiRes.proposedActions, text)
              : [];
          if (aiCmds.length > 0) {
            launchCommandQueue(aiCmds, aiRes?.reply);
            return;
          }
          // Fall back to executing all recognized local steps if Gemini returned text only
          const usableLocal = chain.filter((c) => c.intent !== 'unknown');
          if (usableLocal.length > 0) {
            launchCommandQueue(usableLocal, aiRes?.reply);
            return;
          }
          appendMessage({
            id: `ast_${Date.now()}`,
            role: 'assistant',
            tone: aiRes?.reply ? 'info' : 'warning',
            timestamp: nowTimeLabel(),
            text: aiRes?.reply || aiRes?.error || 'لم أفهم تسلسل الأوامر بدقة — جرّب: «اتصل بـ أ ثم ب ثم ج».',
          });
        });
        return;
      }

      const parsed = chain[0] || parseMobileVoiceCommand(text);

      // Summary commands (offline, instant, 100% accurate from live mobile ledger!)
      if (parsed.intent === 'summary') {
        const fb = executeSummary(parsed);
        appendMessage({
          id: `ast_${Date.now()}`,
          role: 'assistant',
          text: fb.statusTitle,
          tone: fb.tone,
          timestamp: nowTimeLabel(),
          feedback: fb,
        });
        return;
      }

      if (parsed.scheduledAtMs) {
        setSelectedScheduleMs(parsed.scheduledAtMs);
        setSchedulePresetKey('custom');
      }

      // Direct spoken phone number
      if (parsed.spokenPhone && !parsed.recipientQuery.replace(/[\d+\s\-()]/g, '').trim()) {
        const directMsg = parsed.messageText.trim();
        const directMatch: UnifiedVoiceContactMatch = {
          id: `direct:${parsed.spokenPhone}`,
          name: parsed.spokenPhone,
          phone: parsed.spokenPhone,
          normalizedPhone: parsed.spokenPhone.replace(/\D/g, ''),
          source: 'phone',
          sourceLabel: 'رقم مباشر',
          score: 1000,
        };
        const fbId = `fb_${Date.now()}`;
        setDraftMessages((prev) => ({ ...prev, [fbId]: directMsg }));

        if (parsed.scheduledAtMs && (parsed.intent === 'sms' || parsed.intent === 'whatsapp')) {
          const ch: ScheduledMessageChannel =
            parsed.intent === 'sms' ? 'sms' : preferredWhatsAppApp;
          if (autoExecute && (directMsg || ch !== 'sms')) {
            handleScheduleForMatch(directMatch, ch, directMsg, parsed.scheduledAtMs);
            return;
          }
          appendMessage({
            id: `ast_${Date.now()}`,
            role: 'assistant',
            text: `جاهز لجدولة رسالة للرقم ${parsed.spokenPhone}`,
            tone: 'info',
            timestamp: nowTimeLabel(),
            feedback: {
              id: fbId,
              command: parsed,
              statusTitle: `جدولة رسالة للرقم ${parsed.spokenPhone}`,
              statusSubtitle: `الموعد: ${parsed.scheduleLabel || formatScheduleDateTime(parsed.scheduledAtMs)}`,
              tone: 'info',
              matches: [directMatch],
              draftMessage: directMsg,
            },
          });
          return;
        }

        if (
          autoExecute &&
          (parsed.intent === 'call' || parsed.intent === 'sms' || parsed.intent === 'whatsapp')
        ) {
          const ok = runDirectAction(parsed.intent, parsed.spokenPhone, parsed.spokenPhone, directMsg);
          appendMessage({
            id: `ast_${Date.now()}`,
            role: 'assistant',
            tone: ok ? 'success' : 'warning',
            timestamp: nowTimeLabel(),
            text:
              parsed.intent === 'call'
                ? `جارٍ الاتصال بـ ${parsed.spokenPhone}`
                : parsed.intent === 'whatsapp'
                ? `تم فتح واتساب للرقم ${parsed.spokenPhone}`
                : `تم فتح رسالة SMS للرقم ${parsed.spokenPhone}`,
            feedback: {
              id: fbId,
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
            },
          });
          return;
        }

        appendMessage({
          id: `ast_${Date.now()}`,
          role: 'assistant',
          text: `رقم جاهز: ${parsed.spokenPhone}`,
          tone: 'info',
          timestamp: nowTimeLabel(),
          feedback: {
            id: fbId,
            command: parsed,
            statusTitle: `رقم جاهز: ${parsed.spokenPhone}`,
            tone: 'info',
            matches: [directMatch],
            draftMessage: directMsg,
          },
        });
        return;
      }

      const currentContacts = phoneContacts.length > 0 ? phoneContacts : loadPhoneContacts(false);
      if (currentContacts.length !== phoneContacts.length) {
        setPhoneContacts(currentContacts);
      }

      const matches =
        parsed.recipientQuery
          ? matchPartiesAndContacts(
              parsed.recipientQuery,
              activeParties,
              currentContacts,
              countryCode,
              parsed.altRecipientQuery
            )
          : [];

      // If AI already answered a general accounting question and no contact matched, show AI answer cleanly!
      if (matches.length === 0) {
        if (opts?.aiReplyFallback) {
          appendMessage({
            id: `ast_${Date.now()}`,
            role: 'assistant',
            tone: 'info',
            timestamp: nowTimeLabel(),
            text: opts.aiReplyFallback,
          });
          return;
        }
        // If online and this looks like an open accounting or natural phone command, ask Gemini automatically!
        if (isOnline && resolveSmartApiUrl() && auth.currentUser && parsed.intent === 'unknown') {
          setProcessing(true);
          setProcessingLabel('جارٍ التحليل عبر Gemini...');
          void askCloudSmartAccountant({ text }).then((aiRes) => {
            setProcessing(false);
            if (aiRes?.proposedActions && aiRes.proposedActions.length > 0) {
              const aiCmds = geminiActionsToCommands(aiRes.proposedActions, text);
              if (aiCmds.length > 0) {
                launchCommandQueue(aiCmds, aiRes.reply);
                return;
              }
            }
            if (aiRes?.reply) {
              appendMessage({
                id: `ast_${Date.now()}`,
                role: 'assistant',
                tone: 'info',
                timestamp: nowTimeLabel(),
                text: aiRes.reply,
              });
            } else {
              appendMessage({
                id: `ast_${Date.now()}`,
                role: 'assistant',
                tone: 'warning',
                timestamp: nowTimeLabel(),
                text:
                  aiRes?.error ||
                  `لم أجد «${parsed.recipientQuery || text}» في الحسابات أو جهات الاتصال. جرّب: «إجمالي الديون» أو «اتصل لـ ...» أو «اتصل لـ أ ثم ب».`,
              });
            }
          });
          return;
        }

        const missingContactsHint =
          contactsBridgePresent && !contactsPermissionGranted
            ? 'امنح إذن جهات الاتصال للبحث في أسماء الهاتف أيضاً.'
            : 'جرّب: «إجمالي الديون» · «الصناديق» · «مصروفات اليوم» · «اتصل لـ ...»';
        appendMessage({
          id: `ast_${Date.now()}`,
          role: 'assistant',
          tone: 'warning',
          timestamp: nowTimeLabel(),
          text: parsed.recipientQuery
            ? `لم أجد «${parsed.recipientQuery}» في النظام أو جهات الاتصال. ${missingContactsHint}`
            : `لم أفهم الأمر بدقة. ${missingContactsHint}`,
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
      const fbId = `fb_${Date.now()}`;
      setDraftMessages((prev) => ({ ...prev, [fbId]: computedMsg }));

      const unambiguous = isClearSingleAutoMatch(matches);

      // Scheduled message voice command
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
          if (msgForTarget.trim() || ch !== 'sms') {
            handleScheduleForMatch(unambiguous, ch, msgForTarget, parsed.scheduledAtMs);
            return;
          }
          appendMessage({
            id: `ast_${Date.now()}`,
            role: 'assistant',
            tone: 'info',
            timestamp: nowTimeLabel(),
            text: `جدولة رسالة ${ch === 'sms' ? 'SMS' : 'واتساب'} لـ ${unambiguous.name} — اكتب نص الرسالة واضغط زر الجدولة.`,
            feedback: {
              id: fbId,
              command: parsed,
              statusTitle: `جدولة رسالة ${ch === 'sms' ? 'SMS' : 'واتساب'} لـ ${unambiguous.name}`,
              statusSubtitle: `الموعد: ${parsed.scheduleLabel || formatScheduleDateTime(parsed.scheduledAtMs)}`,
              tone: 'info',
              matches,
              draftMessage: '',
            },
          });
          return;
        }
        appendMessage({
          id: `ast_${Date.now()}`,
          role: 'assistant',
          tone: 'info',
          timestamp: nowTimeLabel(),
          text: `اختر جهة الاتصال لجدولة رسالة ${ch === 'sms' ? 'SMS' : 'واتساب'} (${matches.length})`,
          feedback: {
            id: fbId,
            command: parsed,
            statusTitle: `اختر جهة الاتصال (${matches.length})`,
            statusSubtitle: `الموعد: ${parsed.scheduleLabel || formatScheduleDateTime(parsed.scheduledAtMs)}`,
            tone: 'info',
            matches,
            draftMessage: computedMsg,
          },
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
        const ok = runDirectAction(parsed.intent, unambiguous.phone, unambiguous.name, msgForTarget);
        const title =
          parsed.intent === 'call'
            ? `جارٍ الاتصال بـ ${unambiguous.name}`
            : parsed.intent === 'whatsapp'
            ? `تم فتح واتساب لـ ${unambiguous.name}`
            : `تم فتح رسالة SMS لـ ${unambiguous.name}`;
        appendMessage({
          id: `ast_${Date.now()}`,
          role: 'assistant',
          tone: ok ? 'success' : 'warning',
          timestamp: nowTimeLabel(),
          text: title,
          feedback: {
            id: fbId,
            command: parsed,
            statusTitle: title,
            statusSubtitle: `${unambiguous.sourceLabel} · ${unambiguous.phone}`,
            tone: ok ? 'success' : 'warning',
            matches: [unambiguous],
            draftMessage: msgForTarget,
            autoExecuted: ok,
          },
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
          : `نتائج البحث والحساب (${matches.length})`;

      appendMessage({
        id: `ast_${Date.now()}`,
        role: 'assistant',
        tone: 'info',
        timestamp: nowTimeLabel(),
        text: actionTitle,
        feedback: {
          id: fbId,
          command: parsed,
          statusTitle: actionTitle,
          statusSubtitle: 'يشمل عملاء النظام النشطين وجهات اتصال الهاتف',
          tone: 'info',
          matches,
          draftMessage: computedMsg,
        },
      });
    },
    [
      activeParties,
      appendMessage,
      askCloudSmartAccountant,
      autoExecute,
      buildCustomerReminderMsg,
      contactsBridgePresent,
      contactsPermissionGranted,
      countryCode,
      executeSummary,
      handleScheduleForMatch,
      isOnline,
      launchCommandQueue,
      partyMultiCurrencyMap,
      phoneContacts,
      preferredWhatsAppApp,
      runDirectAction,
    ]
  );

  useEffect(() => {
    executeCommandRef.current = executeCommand;
  }, [executeCommand]);

  // Continuous browser SpeechRecognition helper (used as live preview AND offline fallback)
  const startBrowserSpeech = useCallback((opts?: { lang?: string; previewOnly?: boolean }) => {
    const SpeechCtor = getBrowserSpeechRecognitionCtor();
    if (!SpeechCtor) return false;
    try {
      const rec = new SpeechCtor();
      rec.lang = opts?.lang || 'ar-YE';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 3;

      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < (event.results?.length || 0); i++) {
          const item = event.results[i];
          if (item && item[0]?.transcript) {
            parts.push(item[0].transcript);
          }
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          partialRef.current = combined;
          setPartialText(combined);
        }
      };
      rec.onerror = (ev) => {
        if (opts?.previewOnly) return;
        if (ev?.error === 'language-not-supported' && (opts?.lang || 'ar-YE') === 'ar-YE') {
          stopBrowserRecognition();
          startBrowserSpeech({ lang: 'ar-SA', previewOnly: false });
          return;
        }
        if (ev?.error === 'no-speech') {
          setVoiceError('لم يُسمع صوت واضح، تحدث بالقرب من الميكروفون ثم اضغط إرسال.');
        } else if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          setVoiceError('يرجى السماح بصلاحية الميكروفون من إعدادات الهاتف.');
        } else if (ev?.error && ev.error !== 'aborted') {
          setVoiceError('تعذر تشغيل التعرف الصوتي الآن. يمكنك الكتابة مباشرة.');
        }
      };
      rec.onend = () => {
        // Do not auto-submit on silence pause; wait for explicit Send button!
      };
      rec.start();
      recognitionRef.current = rec;
      return true;
    } catch {
      return false;
    }
  }, [stopBrowserRecognition]);

  const startRecordingTimer = useCallback(() => {
    setRecordingSec(0);
    if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
    recordTimerRef.current = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
  }, []);

  const startHighAccuracyMediaRecorder = useCallback(async (): Promise<boolean> => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      cancelRecordingRef.current = false;
      partialRef.current = '';
      setPartialText('');

      const preferredMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) =>
              MediaRecorder.isTypeSupported(m)
            ) || ''
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const activeMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0];
        stopAllAudioTracks();
        stopBrowserRecognition();
        setListening(false);
        setRecordingSec(0);
        const hint = partialRef.current.trim();
        partialRef.current = '';
        setPartialText('');

        if (cancelRecordingRef.current) {
          audioChunksRef.current = [];
          return;
        }
        const blob = new Blob(audioChunksRef.current, { type: activeMime });
        audioChunksRef.current = [];

        if (blob.size < 250) {
          if (hint) {
            executeCommandRef.current(hint, { isVoice: true });
          } else {
            setVoiceError('التسجيل قصير جداً — اضغط الميكروفون وتحدث بوضوح ثم اضغط إرسال.');
          }
          return;
        }

        // Send recorded audio to Gemini transcription for highest Arabic/Yemeni accuracy when online!
        const apiUrl = resolveSmartApiUrl();
        if (isOnline && apiUrl && auth.currentUser) {
          setProcessing(true);
          setProcessingLabel('جارٍ تفريغ الصوت بدقة عالية...');
          try {
            const base64Audio = await blobToBase64(blob);
            const aiRes = await askCloudSmartAccountant({
              audioBase64: base64Audio,
              audioMimeType: activeMime,
              voiceHintText: hint,
            });
            setProcessing(false);
            const finalTranscript = (aiRes?.transcribedText || hint).trim();
            if (finalTranscript) {
              executeCommandRef.current(finalTranscript, {
                isVoice: true,
                aiReplyFallback: aiRes?.reply,
                aiActions: aiRes?.proposedActions,
              });
              return;
            }
            if (aiRes?.error) {
              setVoiceError(aiRes.error);
              return;
            }
          } catch {
            setProcessing(false);
          }
        }

        if (hint) {
          executeCommandRef.current(hint, { isVoice: true });
        } else {
          setVoiceError('لم أتمكن من تفريغ الصوت بدون نت — فعّل «صوت بدون نت» أو اكتب الأمر مباشرة.');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setListening(true);
      startRecordingTimer();
      // Run SpeechRecognition in parallel strictly for live streaming preview!
      startBrowserSpeech({ lang: 'ar-YE', previewOnly: true });
      return true;
    } catch {
      stopAllAudioTracks();
      return false;
    }
  }, [askCloudSmartAccountant, isOnline, startBrowserSpeech, startRecordingTimer, stopAllAudioTracks, stopBrowserRecognition]);

  // Android Native Voice callbacks (with automatic fallback to online AI recorder if pack missing!)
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
      partialRef.current = clean;
      setPartialText(clean);
    };

    w.__amhOnNativeVoiceResult = (bestText: string, errCode: string) => {
      setListening(false);
      setRecordingSec(0);
      setPartialText('');
      partialRef.current = '';
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (errCode === 'cancelled') return;
      if (errCode === 'permission_needed') {
        setVoiceError('يرجى السماح بصلاحية الميكروفون ثم المحاولة مرة أخرى.');
        return;
      }
      if (errCode === 'offline_pack_missing' || errCode === 'unavailable') {
        if (errCode === 'offline_pack_missing') setVoicePackMissing(true);
        if (isOnline) {
          void startHighAccuracyMediaRecorder();
          return;
        }
        setVoiceError(
          errCode === 'offline_pack_missing'
            ? 'حزمة العربية بدون نت غير محملة — اضغط «إعداد الصوت» أو اتصل بالنت لاستخدام الصوت الذكي.'
            : 'التعرف الصوتي غير متوفر على هذا الهاتف.'
        );
        return;
      }
      if (errCode === 'busy') {
        setVoiceError('الميكروفون مشغول لحظة، حاول مرة أخرى.');
        return;
      }
      if (errCode === 'empty' || errCode === 'error' || !bestText?.trim()) {
        setVoiceError('لم يُلتقط صوت واضح، اضغط الميكروفون وتحدث بالقرب من الهاتف.');
        return;
      }
      setVoiceError(null);
      setVoicePackMissing(false);
      executeCommandRef.current(bestText.trim(), { isVoice: true });
    };

    return () => {
      w.__amhOnNativeVoiceResult = prevResult;
      w.__amhOnNativeVoicePartial = prevPartial;
    };
  }, [open, isOnline, startHighAccuracyMediaRecorder]);

  const stopVoiceAndSend = useCallback(() => {
    cancelRecordingRef.current = false;
    stopBrowserRecognition();
    const nv = getNativeVoiceBridge();
    if (nv && typeof nv.stopListening === 'function' && !mediaRecorderRef.current) {
      try {
        nv.stopListening();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
      return;
    }
    // Pure SpeechRecognition mode
    stopAllAudioTracks();
    setListening(false);
    setRecordingSec(0);
    const transcript = partialRef.current.trim();
    partialRef.current = '';
    setPartialText('');
    if (transcript) {
      executeCommandRef.current(transcript, { isVoice: true });
    }
  }, [stopAllAudioTracks, stopBrowserRecognition]);

  const cancelVoiceRecording = useCallback(() => {
    cancelRecordingRef.current = true;
    stopBrowserRecognition();
    const nv = getNativeVoiceBridge();
    if (nv && typeof nv.stopListening === 'function') {
      try {
        nv.stopListening();
      } catch {
        // ignore
      }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    stopAllAudioTracks();
    audioChunksRef.current = [];
    partialRef.current = '';
    setPartialText('');
    setListening(false);
    setRecordingSec(0);
  }, [stopAllAudioTracks, stopBrowserRecognition]);

  const startVoiceRecording = useCallback(async () => {
    setVoiceError(null);
    setVoicePackMissing(false);
    partialRef.current = '';
    setPartialText('');

    if (listening) {
      stopVoiceAndSend();
      return;
    }

    // Tier 1: High-accuracy AI voice (MediaRecorder + Gemini transcription) when online & not forced offline
    const canUseCloudVoice = Boolean(isOnline && resolveSmartApiUrl() && auth.currentUser);
    if (!offlineVoiceMode && canUseCloudVoice) {
      const ok = await startHighAccuracyMediaRecorder();
      if (ok) return;
    }

    // Tier 2: Android Native on-device Arabic voice (works 100% offline!)
    const nativeVoice = getNativeVoiceBridge();
    if (nativeVoice) {
      if (offlineVoiceMode && typeof nativeVoice.startOfflineListening === 'function') {
        try {
          setListening(true);
          startRecordingTimer();
          if (nativeVoice.startOfflineListening('ar-YE')) return;
          setListening(false);
        } catch {
          setListening(false);
        }
      }
      if (typeof nativeVoice.startListening === 'function') {
        try {
          const avail = typeof nativeVoice.isAvailable === 'function' ? nativeVoice.isAvailable() : true;
          if (avail) {
            setListening(true);
            startRecordingTimer();
            if (nativeVoice.startListening('ar-YE', offlineVoiceMode)) return;
            setListening(false);
          }
        } catch {
          setListening(false);
        }
      }
    }

    // Tier 3: Continuous browser SpeechRecognition fallback (no mid-sentence cutoff!)
    if (startBrowserSpeech({ lang: 'ar-YE', previewOnly: false })) {
      setListening(true);
      startRecordingTimer();
      return;
    }

    // Last fallback: try MediaRecorder even if user was in offline mode
    if (canUseCloudVoice && (await startHighAccuracyMediaRecorder())) {
      return;
    }

    setVoiceError('الميكروفون أو التعرف الصوتي غير متاح الآن. اكتب رسالتك مباشرة بالأسفل.');
    textareaRef.current?.focus();
  }, [
    isOnline,
    listening,
    offlineVoiceMode,
    startBrowserSpeech,
    startHighAccuracyMediaRecorder,
    startRecordingTimer,
    stopVoiceAndSend,
  ]);

  const resetChat = () => {
    setMessages([]);
    setDraftMessages({});
    setVoiceError(null);
    persistChatMessages([]);
  };

  const handleRequestContacts = () => {
    if (requestNativeContactsPermission()) {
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

  const geminiReady = Boolean(isOnline && resolveSmartApiUrl() && auth.currentUser);
  const nextPendingQueueStep = activeQueue?.steps.find(
    (s) => s.status === 'pending' || s.status === 'needs_choice'
  );
  const nextPendingQueueIndex = nextPendingQueueStep && activeQueue
    ? activeQueue.steps.findIndex((s) => s.id === nextPendingQueueStep.id)
    : -1;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] h-[100dvh] w-full bg-black text-slate-100 flex flex-col overflow-hidden"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="المحاسب الذكي"
    >
      {/* Ultra-Minimal Pure-Black Header */}
      <header className="shrink-0 bg-black/95 px-3 pt-[max(10px,env(safe-area-inset-top))] pb-2 space-y-2 border-b border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="العودة للحسابات"
              className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 flex items-center justify-center shrink-0 touch-manipulation"
            >
              <ArrowRight className="w-4.5 h-4.5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-bold text-[15px] text-white leading-tight truncate">
                  المحاسب الذكي
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold border ${
                    geminiReady
                      ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-300'
                      : isOnline
                      ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                      : 'bg-white/[0.06] border-white/10 text-slate-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      geminiReady ? 'bg-emerald-400' : isOnline ? 'bg-amber-400' : 'bg-slate-400'
                    }`}
                  />
                  {geminiReady ? 'Gemini' : 'محلي'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowOptionsStrip((v) => !v)}
              aria-label="إعدادات الصوت والاتصال"
              className={`w-9 h-9 rounded-full flex items-center justify-center touch-manipulation transition-colors ${
                showOptionsStrip
                  ? 'bg-[#D9B23B]/20 text-[#F3D26B]'
                  : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
            {messages.length > 0 && activeTab === 'chat' && (
              <button
                type="button"
                onClick={() => {
                  setActiveQueue(null);
                  resetChat();
                }}
                aria-label="محادثة جديدة"
                className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 flex items-center justify-center touch-manipulation"
              >
                <Plus className="w-4.5 h-4.5" />
              </button>
            )}
          </div>
        </div>

        {/* Calm Segmented Tab Switcher */}
        <div className="grid grid-cols-2 gap-1 bg-white/[0.05] p-0.5 rounded-full max-w-xs mx-auto">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`min-h-[30px] rounded-full text-[11.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors touch-manipulation ${
              activeTab === 'chat'
                ? 'bg-white/[0.14] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>المحادثة</span>
          </button>
          <button
            type="button"
            onClick={() => {
              refreshScheduledJobs();
              setActiveTab('scheduled');
            }}
            className={`min-h-[30px] rounded-full text-[11.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors touch-manipulation ${
              activeTab === 'scheduled'
                ? 'bg-white/[0.14] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span>المجدولة ({pendingScheduledCount})</span>
          </button>
        </div>

        {/* Optional Collapsible Voice/Sync Strip */}
        {showOptionsStrip && (
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 text-[11px]">
            <button
              type="button"
              onClick={() => setAutoExecute((v) => !v)}
              className={`min-h-[30px] px-2.5 rounded-full border font-semibold inline-flex items-center gap-1 touch-manipulation ${
                autoExecute
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                  : 'bg-white/[0.04] border-white/10 text-slate-400'
              }`}
            >
              <Zap className="w-3 h-3" />
              <span>تنفيذ مباشر: {autoExecute ? 'مفعّل' : 'متوقف'}</span>
            </button>
            <button
              type="button"
              onClick={() => setOfflineVoiceMode((v) => !v)}
              className={`min-h-[30px] px-2.5 rounded-full border font-semibold inline-flex items-center gap-1 touch-manipulation ${
                offlineVoiceMode
                  ? 'bg-sky-500/12 border-sky-400/30 text-sky-200'
                  : 'bg-white/[0.04] border-white/10 text-slate-400'
              }`}
              title={hasOnDeviceVoiceEngine ? 'محرك الصوت المحلي متاح' : 'يستخدم الصوت الذكي السحابي تلقائياً عند توفر الإنترنت'}
            >
              <WifiOff className="w-3 h-3" />
              <span>بدون نت: {offlineVoiceMode ? 'مفعّل' : 'تلقائي'}</span>
            </button>
            {canPickBrowserContacts && (
              <button
                type="button"
                onClick={handlePickBrowserContacts}
                disabled={browserPickBusy}
                className="min-h-[30px] px-2.5 rounded-full bg-white/[0.06] border border-white/10 text-slate-200 font-semibold inline-flex items-center gap-1 touch-manipulation"
              >
                {browserPickBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <BookUser className="w-3 h-3 text-[#D9B23B]" />}
                <span>جهات</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                invalidatePhoneContactsCache();
                refreshContacts(true);
              }}
              className="min-h-[30px] px-2.5 rounded-full bg-white/[0.06] border border-white/10 text-slate-300 inline-flex items-center gap-1 touch-manipulation"
            >
              <RefreshCw className="w-3 h-3" />
              <span className="font-mono-num">{phoneContacts.length}</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Content Area */}
      {activeTab === 'chat' ? (
        <>
          <main className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
            {/* Permission Banners (only when needed) */}
            {contactsBridgePresent && !contactsPermissionGranted && (
              <div className="rounded-2xl bg-amber-500/10 border border-amber-400/25 px-3.5 py-2.5 flex items-center justify-between gap-2 max-w-2xl mx-auto">
                <div className="min-w-0 text-[12px] font-semibold text-amber-200 flex items-center gap-1.5">
                  <BookUser className="w-4 h-4 shrink-0" />
                  <span>فعّل جهات الاتصال للبحث وتنفيذ المكالمات</span>
                </div>
                <button
                  type="button"
                  onClick={handleRequestContacts}
                  className="min-h-[32px] px-3 rounded-full bg-[#D9B23B] text-black font-bold text-[11px] whitespace-nowrap shrink-0 touch-manipulation"
                >
                  منح الإذن
                </button>
              </div>
            )}

            {hasSchedulerBridge && !exactAlarmAllowed && (
              <div className="rounded-2xl bg-sky-500/10 border border-sky-400/25 px-3.5 py-2.5 flex items-center justify-between gap-2 max-w-2xl mx-auto">
                <div className="min-w-0 text-[12px] font-semibold text-sky-200 flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 shrink-0" />
                  <span>فعّل المنبهات الدقيقة للرسائل المجدولة</span>
                </div>
                <button
                  type="button"
                  onClick={handleOpenExactAlarmSettings}
                  className="min-h-[32px] px-3 rounded-full bg-sky-400 text-black font-bold text-[11px] shrink-0 touch-manipulation"
                >
                  تفعيل
                </button>
              </div>
            )}

            {/* Empty Welcome Screen (Ultra-minimal pure-black style) */}
            {messages.length === 0 ? (
              <div className="pt-12 pb-6 space-y-7 max-w-md mx-auto">
                <div className="text-center space-y-2.5">
                  <div className="w-11 h-11 rounded-full bg-white/[0.07] text-[#F3D26B] flex items-center justify-center mx-auto">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <h3 className="text-xl font-bold text-white">كيف أساعدك؟</h3>
                  <p className="text-[12.5px] text-slate-400 leading-relaxed">
                    نفّذ أمراً مباشراً أو عدة أوامر متتالية بصوتك أو كتابة:
                    <br />
                    <span className="text-slate-300">«اتصل لـ ... ثم ...»</span> · <span className="text-slate-300">«واتساب إلى ... ثم ...»</span>
                  </p>
                </div>

                <div className="flex flex-wrap justify-center gap-2">
                  {quickExamples.map((ex) => (
                    <button
                      key={ex.label}
                      type="button"
                      onClick={() => executeCommand(ex.cmd)}
                      className="min-h-[38px] px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] font-medium text-slate-200 touch-manipulation transition-colors"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              /* Conversation Messages Stream — open unboxed assistant text on pure black */
              <div className="space-y-5 max-w-2xl mx-auto">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const fb = msg.feedback;
                  const activeDraft = fb ? (draftMessages[fb.id] ?? fb.draftMessage) : '';

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? 'justify-start' : 'justify-end'}`}
                    >
                      <div
                        className={`space-y-2.5 ${
                          isUser
                            ? 'max-w-[85%] rounded-3xl bg-[#1E1E24] px-4 py-2.5 text-slate-100'
                            : 'w-full text-slate-100 px-0.5'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {!isUser && (
                            <div
                              className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                                msg.tone === 'success'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : msg.tone === 'warning'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : msg.tone === 'error'
                                  ? 'bg-red-500/15 text-red-300'
                                  : 'bg-white/[0.08] text-[#F3D26B]'
                              }`}
                            >
                              {msg.tone === 'success' ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : fb?.command.intent === 'summary' ? (
                                fb.command.summaryKind === 'cashboxes' ? (
                                  <Wallet className="w-3.5 h-3.5" />
                                ) : (
                                  <TrendingUp className="w-3.5 h-3.5" />
                                )
                              ) : fb?.matches?.length ? (
                                <UserCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-[14.5px] leading-relaxed whitespace-pre-wrap break-words font-normal flex items-start gap-1.5">
                              {isUser && msg.isVoice && (
                                <Mic className="w-3.5 h-3.5 text-[#F3D26B] shrink-0 mt-1" />
                              )}
                              <span>{msg.text}</span>
                            </div>
                            {fb?.statusSubtitle && (
                              <p className="text-[11.5px] text-slate-400 mt-0.5">{fb.statusSubtitle}</p>
                            )}
                          </div>
                        </div>

                        {/* Scheduled Job Cancel Shortcut */}
                        {fb?.scheduledJobId && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                refreshScheduledJobs();
                                setActiveTab('scheduled');
                              }}
                              className="min-h-[34px] px-3 rounded-lg bg-[#D9B23B]/20 border border-[#D9B23B]/45 text-[#F3D26B] font-bold text-[11px] inline-flex items-center gap-1 touch-manipulation"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                              <span>عرض المجدولة</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                cancelScheduledMobileMessage(fb.scheduledJobId!);
                                refreshScheduledJobs();
                                appendMessage({
                                  id: `ast_${Date.now()}`,
                                  role: 'assistant',
                                  tone: 'info',
                                  timestamp: nowTimeLabel(),
                                  text: 'تم إلغاء الرسالة المجدولة.',
                                });
                              }}
                              className="min-h-[34px] px-3 rounded-lg bg-red-500/15 border border-red-400/35 text-red-200 font-bold text-[11px] inline-flex items-center gap-1 touch-manipulation"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>إلغاء الجدولة</span>
                            </button>
                          </div>
                        )}

                        {/* Interactive Contacts Inside Chat Bubble */}
                        {fb && fb.matches.length > 0 && (
                          <div className="space-y-2 border-t border-slate-800 pt-2.5">
                            <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
                              <span>نص الرسالة:</span>
                              {fb.matches[0]?.party && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const p = fb.matches[0].party;
                                    if (!p) return;
                                    try {
                                      setDraftMessages((prev) => ({
                                        ...prev,
                                        [fb.id]: buildCustomerReminderMsg(p, true),
                                      }));
                                    } catch {
                                      // ignore
                                    }
                                  }}
                                  className="text-[#F3D26B] font-bold"
                                >
                                  تعبئة تذكير الحساب
                                </button>
                              )}
                            </div>
                            <ImeSafeTextarea
                              value={activeDraft}
                              dir="rtl"
                              onChange={(e) =>
                                setDraftMessages((prev) => ({ ...prev, [fb.id]: e.target.value }))
                              }
                              rows={2}
                              placeholder="اكتب نص الرسالة..."
                              className="w-full rounded-xl bg-white/[0.04] border border-white/10 focus:border-[#D9B23B]/60 focus:outline-none p-2.5 text-[12.5px] text-slate-100 leading-relaxed resize-none"
                            />

                            {/* Schedule Preset Row */}
                            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                              <span className="inline-flex items-center gap-1 text-[#F3D26B] font-bold">
                                <Clock className="w-3.5 h-3.5" />
                                {formatScheduleDateTime(selectedScheduleMs)}
                              </span>
                              {SCHEDULE_PRESETS.map((preset) => (
                                <button
                                  key={preset.key}
                                  type="button"
                                  onClick={() => {
                                    setSchedulePresetKey(preset.key);
                                    setCustomDateTimeOpen(false);
                                    setSelectedScheduleMs(Date.now() + preset.ms);
                                  }}
                                  className={`min-h-[30px] px-2 rounded-lg border font-bold touch-manipulation ${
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
                                className="min-h-[30px] px-2 rounded-lg border border-slate-700 text-slate-300 font-bold touch-manipulation"
                              >
                                مخصص
                              </button>
                            </div>
                            {customDateTimeOpen && (
                              <input
                                type="datetime-local"
                                dir="ltr"
                                value={toDatetimeLocalValue(selectedScheduleMs)}
                                onChange={(e) => {
                                  const parsedMs = new Date(e.target.value).getTime();
                                  if (!Number.isNaN(parsedMs)) setSelectedScheduleMs(parsedMs);
                                }}
                                className="w-full min-h-[38px] px-3 rounded-xl bg-[#0B0D11] border border-[#D9B23B]/45 text-[12px] text-slate-100"
                              />
                            )}

                            {fb.matches.map((m) => {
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
                                  <div className="min-w-0">
                                    <div className="font-bold text-[13.5px] text-white break-words">{m.name}</div>
                                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-400">
                                      <span className={m.source === 'erp' ? 'font-bold text-[#F3D26B]' : 'font-bold text-sky-300'}>
                                        {m.sourceLabel}
                                      </span>
                                      <span dir="ltr" className="font-mono-num">{m.phone || 'بدون رقم'}</span>
                                    </div>
                                  </div>

                                  {partySummaries.length > 0 && (
                                    <div className="flex flex-wrap gap-2 text-[11.5px] font-mono-num border-t border-slate-800 pt-1.5">
                                      {partySummaries.map((s) => (
                                        <span
                                          key={s.currency}
                                          dir="ltr"
                                          className={s.closingBalance > 0 ? 'font-bold text-red-400' : 'font-bold text-emerald-400'}
                                        >
                                          {formatMoney(Math.abs(s.closingBalance), s.currency)}{' '}
                                          {s.closingBalance > 0 ? '(عليه)' : '(له)'}
                                        </span>
                                      ))}
                                    </div>
                                  )}

                                  <div className="grid grid-cols-3 gap-1.5">
                                    <button
                                      type="button"
                                      disabled={!m.phone}
                                      onClick={() => runDirectAction('call', m.phone, m.name, '')}
                                      className="min-h-[38px] rounded-xl bg-sky-600/20 border border-sky-400/35 text-sky-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                                    >
                                      <PhoneCall className="w-3.5 h-3.5" />
                                      <span>اتصال</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!m.phone}
                                      onClick={() => {
                                        const msg = activeDraft.trim() || (m.party ? buildCustomerReminderMsg(m.party, true) : '');
                                        runDirectAction('whatsapp', m.phone, m.name, msg);
                                      }}
                                      className="min-h-[38px] rounded-xl bg-emerald-600/20 border border-emerald-400/35 text-emerald-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                                    >
                                      <MessageCircle className="w-3.5 h-3.5" />
                                      <span>واتساب</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!m.phone}
                                      onClick={() => {
                                        const msg = activeDraft.trim() || (m.party ? buildCustomerReminderMsg(m.party, true) : '');
                                        runDirectAction('sms', m.phone, m.name, msg);
                                      }}
                                      className="min-h-[38px] rounded-xl bg-amber-500/20 border border-amber-400/35 text-amber-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                      <span>SMS</span>
                                    </button>
                                  </div>

                                  <div className="grid grid-cols-2 gap-1.5">
                                    <button
                                      type="button"
                                      disabled={!m.phone}
                                      onClick={() => {
                                        const msg = activeDraft.trim() || (m.party ? buildCustomerReminderMsg(m.party, true) : '');
                                        handleScheduleForMatch(m, 'sms', msg);
                                      }}
                                      className="min-h-[36px] rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/45 text-[#F3D26B] font-bold text-[11px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                                    >
                                      <CalendarClock className="w-3.5 h-3.5" />
                                      <span>جدولة SMS</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!m.phone}
                                      onClick={() => {
                                        const msg = activeDraft.trim() || (m.party ? buildCustomerReminderMsg(m.party, true) : '');
                                        handleScheduleForMatch(m, preferredWhatsAppApp, msg);
                                      }}
                                      className="min-h-[36px] rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-emerald-200 font-bold text-[11px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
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
                                      className="w-full min-h-[36px] rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1.5 touch-manipulation"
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

                        {/* Summary Rows Inside Chat Bubble */}
                        {fb?.summaryRows && fb.summaryRows.length > 0 && (
                          <div className="space-y-2 border-t border-slate-800 pt-2">
                            {fb.summaryRows.map((row, idx) => (
                              <div
                                key={`${row.title}-${idx}`}
                                className="rounded-xl bg-[#0D1118] border border-slate-700/70 p-2.5 space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-bold text-[12.5px] text-white">{row.title}</div>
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
                                            onClick={() => runDirectAction('call', row.party!.phone || '', row.party!.name, '')}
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
                                <div className="space-y-1 border-t border-slate-800 pt-1">
                                  {row.values.map((v, vi) => (
                                    <div key={`${v.label}-${vi}`} className="flex items-center justify-between gap-2 text-[12px]">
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
                    </div>
                  );
                })}
              </div>
            )}

            {/* Calm Unboxed Processing Indicator */}
            {processing && (
              <div className="flex justify-end max-w-2xl mx-auto px-0.5">
                <div className="text-[13px] text-[#F3D26B] font-medium inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{processingLabel}</span>
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </main>

          {/* Live Sequential Multi-Action Queue Bar (shows when chained commands are active) */}
          {activeQueue && activeQueue.steps.length > 0 && (
            <div className="shrink-0 px-3 pb-1.5 max-w-2xl w-full mx-auto">
              <div
                className={`rounded-2xl border px-3 py-2.5 space-y-2 transition-colors ${
                  activeQueue.returnPromptVisible && nextPendingQueueStep
                    ? 'bg-[#1D1B12] border-[#D9B23B]/55'
                    : 'bg-[#141418] border-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 text-slate-200 font-bold min-w-0">
                    <Zap className="w-3.5 h-3.5 text-[#F3D26B] shrink-0" />
                    <span className="truncate">
                      قائمة التنفيذ المتتالي ({activeQueue.steps.filter((s) => s.status === 'done').length}/{activeQueue.steps.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveQueue(null)}
                    aria-label="إغلاق القائمة"
                    className="p-0.5 text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Compact Step Pills */}
                <div className="flex flex-wrap gap-1.5">
                  {activeQueue.steps.map((step, idx) => {
                    const name = step.selectedMatch?.name || step.command.recipientQuery || 'ملخص';
                    const intentIcon =
                      step.command.intent === 'call'
                        ? 'اتصال'
                        : step.command.intent === 'whatsapp'
                        ? 'واتساب'
                        : step.command.intent === 'sms'
                        ? 'SMS'
                        : 'حساب';
                    return (
                      <div
                        key={step.id}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10.5px] font-semibold border ${
                          step.status === 'done'
                            ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-300'
                            : step.status === 'skipped' || step.status === 'not_found'
                            ? 'bg-white/[0.04] border-white/10 text-slate-400 line-through'
                            : idx === nextPendingQueueIndex
                            ? 'bg-[#D9B23B]/18 border-[#D9B23B]/50 text-[#F3D26B]'
                            : 'bg-white/[0.05] border-white/10 text-slate-300'
                        }`}
                      >
                        <span className="font-mono-num">{idx + 1}.</span>
                        <span>{intentIcon}: {name}</span>
                        {step.status === 'done' && <Check className="w-3 h-3" />}
                      </div>
                    );
                  })}
                </div>

                {/* Primary Next-Step Trigger */}
                {nextPendingQueueStep && (
                  <div className="space-y-1.5 pt-0.5">
                    {nextPendingQueueStep.status === 'needs_choice' && nextPendingQueueStep.matches.length > 0 ? (
                      <div className="space-y-1">
                        <div className="text-[10.5px] text-amber-300 font-semibold">
                          اختر جهة الاتصال الصحيحة للخطوة {nextPendingQueueIndex + 1}:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {nextPendingQueueStep.matches.slice(0, 4).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => advanceQueueFrom(activeQueue.id, nextPendingQueueStep.id, m)}
                              className="min-h-[32px] px-2.5 rounded-full bg-[#D9B23B] text-black text-[11px] font-bold inline-flex items-center gap-1 touch-manipulation"
                            >
                              <Play className="w-3 h-3" />
                              <span>{m.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => advanceQueueFrom(activeQueue.id, nextPendingQueueStep.id)}
                          className="flex-1 min-h-[38px] px-3.5 rounded-full bg-[#D9B23B] hover:bg-[#E5C14D] text-black text-[12px] font-extrabold inline-flex items-center justify-center gap-1.5 touch-manipulation"
                        >
                          {nextPendingQueueStep.command.intent === 'call' ? (
                            <PhoneCall className="w-3.5 h-3.5" />
                          ) : nextPendingQueueStep.command.intent === 'whatsapp' ? (
                            <MessageCircle className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span className="truncate">
                            تنفيذ التالي ({nextPendingQueueIndex + 1}/{activeQueue.steps.length}):{' '}
                            {nextPendingQueueStep.selectedMatch?.name || nextPendingQueueStep.command.recipientQuery}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => skipQueueStep(activeQueue.id, nextPendingQueueStep.id)}
                          aria-label="تخطي الخطوة"
                          className="min-h-[38px] px-3 rounded-full bg-white/[0.06] border border-white/10 text-slate-300 text-[11px] font-semibold inline-flex items-center gap-1 touch-manipulation"
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                          <span>تخطي</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Floating Pure-Black Bottom Pill Composer */}
          <footer className="shrink-0 bg-black px-3 pt-1.5 pb-[max(12px,env(safe-area-inset-bottom))] space-y-2 relative">
            {showQuickSheet && !listening && (
              <div className="max-w-2xl mx-auto rounded-2xl bg-[#16161B] border border-white/10 p-2 flex flex-wrap gap-1.5">
                {quickExamples.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      setShowQuickSheet(false);
                      executeCommand(ex.cmd);
                    }}
                    className="min-h-[34px] px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-slate-100 text-[11.5px] font-medium touch-manipulation"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
            )}

            {voiceError && (
              <div className="max-w-2xl mx-auto rounded-2xl bg-red-500/12 border border-red-400/25 px-3 py-2 text-[11.5px] text-red-200 font-medium flex flex-wrap items-center justify-between gap-2">
                <span>{voiceError}</span>
                <div className="flex items-center gap-1.5">
                  {voicePackMissing && (
                    <button
                      type="button"
                      onClick={handleOpenOfflineVoiceSettings}
                      className="min-h-[28px] px-2.5 rounded-full bg-[#D9B23B] text-black font-bold text-[11px] inline-flex items-center gap-1 touch-manipulation"
                    >
                      <Settings2 className="w-3 h-3" />
                      <span>إعداد الصوت</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setVoiceError(null)}
                    aria-label="إغلاق التنبيه"
                    className="p-1 text-red-300"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {listening ? (
              /* Calm Live Voice Recording Pill */
              <div className="max-w-2xl mx-auto rounded-full bg-[#1C1417] border border-rose-400/35 px-3.5 py-2 flex items-center justify-between gap-2.5">
                <div className="min-w-0 flex items-center gap-2.5 flex-1">
                  <span className="relative flex h-3 w-3 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-500" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-bold text-rose-100 flex items-center gap-2">
                      <span>جارٍ الاستماع</span>
                      <span className="font-mono-num text-rose-300">
                        00:{String(recordingSec).padStart(2, '0')}
                      </span>
                    </div>
                    <p className="text-[11px] text-rose-200/85 truncate">
                      {partialText || 'تحدث الآن بوضوح...'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={cancelVoiceRecording}
                    className="min-h-[34px] px-3 rounded-full bg-white/[0.08] text-rose-200 font-semibold text-[11px] touch-manipulation"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={stopVoiceAndSend}
                    className="min-h-[34px] px-3.5 rounded-full bg-emerald-500 text-black font-bold text-[11px] inline-flex items-center gap-1 touch-manipulation"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>إرسال</span>
                  </button>
                </div>
              </div>
            ) : (
              /* Floating Minimal Dark Pill Composer (matches reference aesthetic) */
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (inputText.trim() && !processing) {
                    executeCommand(inputText);
                  }
                }}
                className="max-w-2xl mx-auto rounded-[28px] bg-[#18181D] border border-white/10 focus-within:border-white/25 px-2 py-1.5 flex items-end gap-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  onClick={() => setShowQuickSheet((v) => !v)}
                  aria-label="أوامر سريعة"
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors touch-manipulation ${
                    showQuickSheet ? 'bg-white/[0.16] text-white' : 'text-slate-300 hover:bg-white/[0.08]'
                  }`}
                >
                  <Plus className={`w-5 h-5 transition-transform ${showQuickSheet ? 'rotate-45' : ''}`} />
                </button>

                <ImeSafeTextarea
                  ref={textareaRef}
                  data-enter-ignore="true"
                  dir="rtl"
                  enterKeyHint="send"
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeComposingKeyEvent(e)) return;
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (inputText.trim() && !processing) executeCommand(inputText);
                    }
                  }}
                  disabled={processing}
                  placeholder="اسأل أو اطلب تنفيذ أمر..."
                  className="flex-1 min-w-0 bg-transparent text-[14.5px] text-slate-100 placeholder:text-slate-500 focus:outline-none resize-none max-h-28 leading-relaxed py-2 px-1"
                />

                {inputText.trim() ? (
                  <button
                    type="submit"
                    disabled={processing}
                    aria-label="إرسال الأمر"
                    className="w-10 h-10 rounded-full bg-[#D9B23B] disabled:opacity-40 text-black flex items-center justify-center shrink-0 active:scale-95 transition-transform touch-manipulation"
                  >
                    <Send className="w-4.5 h-4.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => void startVoiceRecording()}
                    aria-label="تسجيل أمر صوتي"
                    className="w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 text-slate-100 flex items-center justify-center shrink-0 active:scale-95 transition-transform touch-manipulation"
                  >
                    <Mic className="w-4.5 h-4.5" />
                  </button>
                )}
              </form>
            )}
          </footer>
        </>
      ) : (
        /* Scheduled Messages Tab */
        <main className="flex-1 overflow-y-auto px-3.5 py-4 space-y-3 max-w-2xl mx-auto w-full">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[14px] font-black text-white">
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
            <div className="rounded-2xl bg-[#141923] border border-slate-800 p-8 text-center space-y-2">
              <CalendarClock className="w-10 h-10 text-[#D9B23B]/60 mx-auto" />
              <div className="text-[13.5px] font-bold text-slate-200">
                لا توجد رسائل مجدولة حالياً
              </div>
              <p className="text-[12px] text-slate-400 leading-relaxed">
                قل للمحاسب الذكي مثلاً: «أرسل لـ {sampleCustomerName} رسالة نصية بعد نص ساعة».
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {scheduledJobs.map((job) => {
                const isPending = job.status === 'pending';
                const isWa = job.channel !== 'sms';
                return (
                  <div
                    key={job.id}
                    className="rounded-2xl bg-[#141923] border border-slate-700/80 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[13.5px] text-white truncate">
                          {job.recipientName}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-400">
                          <span className={isWa ? 'font-bold text-emerald-300' : 'font-bold text-[#F3D26B]'}>
                            {isWa ? 'واتساب' : 'SMS'}
                          </span>
                          <span dir="ltr" className="font-mono-num">{job.phone}</span>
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
                                job.channel === 'whatsapp_business' ? 'whatsapp_business' : 'whatsapp'
                              );
                            } else {
                              executePhoneSms(job.phone, job.message, countryCode);
                            }
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold touch-manipulation"
                        >
                          إرسال الآن
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            cancelScheduledMobileMessage(job.id);
                            refreshScheduledJobs();
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-red-500/15 border border-red-400/35 text-red-200 inline-flex items-center gap-1 text-[11px] font-bold touch-manipulation"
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
        </main>
      )}
    </div>,
    document.body
  );
}
