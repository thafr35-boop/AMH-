import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  BookUser,
  CheckCircle2,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  RefreshCw,
  Send,
  Sparkles,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  executePhoneCall,
  executePhoneSms,
  executePhoneWhatsApp,
  getNativeContactsBridge,
  getNativeVoiceBridge,
  hasNativeContactsPermission,
  invalidatePhoneContactsCache,
  loadPhoneContacts,
  matchPartiesAndContacts,
  parseMobileVoiceCommand,
  ParsedMobileVoiceCommand,
  PhoneContactEntry,
  pickContactsViaBrowserApi,
  requestNativeContactsPermission,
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
  'إجمالي الديون',
  'الصناديق',
  'أكثر العملاء مديونية',
  'مبيعات اليوم',
  'اتصل لأحمد شمهان',
  'سوي رسالة واتساب لأحمد شمهان',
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
  const [inputText, setInputText] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoExecute, setAutoExecute] = useState(true);
  const [phoneContacts, setPhoneContacts] = useState<PhoneContactEntry[]>([]);
  const [contactsPermissionGranted, setContactsPermissionGranted] = useState(false);
  const [contactsBridgePresent, setContactsBridgePresent] = useState(false);
  const [feedback, setFeedback] = useState<AssistantFeedback | null>(null);
  const [draftMessage, setDraftMessage] = useState('');
  const [browserPickBusy, setBrowserPickBusy] = useState(false);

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

  useEffect(() => {
    if (!open) return;
    refreshContacts(false);
    setVoiceError(null);
  }, [open, refreshContacts]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const w = window as Window & {
      __amhOnNativePermissionsChanged?: () => void;
    };
    const prev = w.__amhOnNativePermissionsChanged;
    w.__amhOnNativePermissionsChanged = () => {
      invalidatePhoneContactsCache();
      refreshContacts(true);
    };
    const onFocus = () => {
      invalidatePhoneContactsCache();
      refreshContacts(true);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      w.__amhOnNativePermissionsChanged = prev;
      window.removeEventListener('focus', onFocus);
    };
  }, [open, refreshContacts]);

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
      setListening(false);
    }
  }, [open]);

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

  const executeCommand = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text) return;

      const parsed = parseMobileVoiceCommand(text);

      if (parsed.intent === 'summary') {
        setFeedback(executeSummary(parsed));
        setDraftMessage('');
        return;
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

        if (autoExecute && (parsed.intent === 'call' || parsed.intent === 'sms' || parsed.intent === 'whatsapp')) {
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
              ? 'جرّب قول: «اتصل لأحمد شمهان» أو «سوي رسالة واتساب لأحمد شمهان» أو «إجمالي الديون».'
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

      // Auto-execute immediately for unambiguous call / SMS / WhatsApp
      const unambiguous = isClearSingleAutoMatch(matches);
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
      parties,
      partyMultiCurrencyMap,
      phoneContacts,
      runDirectAction,
    ]
  );

  useEffect(() => {
    executeCommandRef.current = executeCommand;
  }, [executeCommand]);

  // Register Android Native Voice callback once while modal is open
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const w = window as Window & {
      __amhOnNativeVoiceResult?: (bestText: string, errCode: string, alts?: string[]) => void;
    };
    const prevHandler = w.__amhOnNativeVoiceResult;
    w.__amhOnNativeVoiceResult = (bestText: string, errCode: string) => {
      setListening(false);
      if (errCode === 'cancelled') return;
      if (errCode === 'unavailable') {
        setVoiceError('التعرف على الصوت غير متوفر على هذا الهاتف. يمكنك الكتابة مباشرة.');
        return;
      }
      if (errCode === 'empty' || errCode === 'error' || !bestText?.trim()) {
        setVoiceError('لم يُلتقط صوت واضح، حاول التحدث مرة أخرى.');
        return;
      }
      setVoiceError(null);
      const transcript = bestText.trim();
      setInputText(transcript);
      executeCommandRef.current(transcript);
    };
    return () => {
      w.__amhOnNativeVoiceResult = prevHandler;
    };
  }, [open]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore stop error
      }
      recognitionRef.current = null;
    }
    setListening(false);
  }, []);

  const startListening = useCallback(() => {
    setVoiceError(null);

    if (listening) {
      stopListening();
      return;
    }

    // 1. Prefer Android Native Speech Recognizer inside APK (most reliable on Android WebView!)
    const nativeVoice = getNativeVoiceBridge();
    if (nativeVoice && typeof nativeVoice.startListening === 'function') {
      try {
        const avail = typeof nativeVoice.isAvailable === 'function' ? nativeVoice.isAvailable() : true;
        if (avail) {
          setListening(true);
          const started = nativeVoice.startListening('ar-YE');
          if (started) return;
        }
      } catch {
        // Fall through to Web Speech API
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
          setInputText(clean);
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        recognitionRef.current = null;
        if (ev?.error === 'no-speech') {
          setVoiceError('لم يُسمع صوت، اضغط الميكروفون وتحدث بوضوح.');
        } else if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          setVoiceError('يرجى السماح بصلاحية الميكروفون في إعدادات الهاتف.');
        } else if (ev?.error && ev.error !== 'aborted') {
          setVoiceError('تعذر تشغيل التعرف الصوتي الآن. يمكنك كتابة الأمر مباشرة.');
        }
      };
      rec.onend = () => {
        setListening(false);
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
  }, [listening, stopListening]);

  const handleRequestContacts = () => {
    const requested = requestNativeContactsPermission();
    if (requested) {
      invalidatePhoneContactsCache();
      refreshContacts(true);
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
        <div className="px-4 py-3.5 bg-[#12161E] border-b border-[#D9B23B]/20 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#F3D26B] via-[#D9B23B] to-[#9E7B1C] text-[#0B0D11] flex items-center justify-center shadow-lg shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-black text-[15px] text-[#F3D26B] leading-tight truncate">
                المحاسب الذكي الصوتي
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                اتصال · واتساب · SMS · جهات الاتصال · عرض فقط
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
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
                {listening ? 'جارٍ الاستماع... تحدث الآن' : 'اضغط الميكروفون وتحدث بالأمر'}
              </div>
              <p className="text-[11px] text-slate-400">
                مثال: «اتصل لأحمد شمهان» · «سوي رسالة واتساب لأحمد شمهان»
              </p>
            </div>

            {voiceError && (
              <div className="w-full rounded-xl bg-red-500/15 border border-red-400/35 px-3 py-2 text-[11.5px] text-red-200 font-semibold">
                {voiceError}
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
                placeholder="أو اكتب الأمر هنا (اتصل، واتساب، رسالة، رصيد...)"
                className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl bg-[#0B0D11] border border-slate-700 focus:border-[#D9B23B] focus:outline-none text-[13px] text-slate-100 placeholder:text-slate-500"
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

            {/* Compact Status Row */}
            <div className="w-full flex items-center justify-between gap-2 pt-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setAutoExecute((v) => !v)}
                className={`min-h-[34px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1.5 transition-colors touch-manipulation ${
                  autoExecute
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-slate-800/80 border-slate-700 text-slate-400'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>تنفيذ مباشر: {autoExecute ? 'مفعّل' : 'متوقف'}</span>
              </button>

              <div className="flex items-center gap-1.5 text-slate-400">
                {canPickBrowserContacts && (
                  <button
                    type="button"
                    onClick={handlePickBrowserContacts}
                    disabled={browserPickBusy}
                    className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1 touch-manipulation"
                  >
                    {browserPickBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BookUser className="w-3.5 h-3.5 text-[#D9B23B]" />
                    )}
                    <span>جهات الاتصال</span>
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
                </div>
              </div>

              {/* Editable Message Box for WhatsApp / SMS commands */}
              {feedback.matches.length > 0 &&
                (feedback.command.intent === 'whatsapp' || feedback.command.intent === 'sms') && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
                      <span>نص الرسالة الجاهز (قابل للتعديل):</span>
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
                          تعبئة رسالة تذكير الحساب
                        </button>
                      )}
                    </div>
                    <textarea
                      value={draftMessage}
                      onChange={(e) => setDraftMessage(e.target.value)}
                      rows={3}
                      placeholder="اكتب نص الرسالة أو اتركه فارغاً لفتح المحادثة مباشرة..."
                      className="w-full rounded-xl bg-[#0B0D11] border border-slate-700 focus:border-[#D9B23B] focus:outline-none p-2.5 text-[12px] text-slate-100 leading-relaxed resize-none"
                    />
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

                        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={!m.phone}
                            onClick={() => runDirectAction('call', m.phone, m.name, '')}
                            className="min-h-[40px] rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-400/35 text-sky-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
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
                            className="min-h-[40px] rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-400/35 text-emerald-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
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
                            className="min-h-[40px] rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1 disabled:opacity-40 touch-manipulation"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>SMS</span>
                          </button>
                        </div>

                        {m.party && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenStatementModal(m.party!);
                            }}
                            className="w-full min-h-[36px] rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-slate-200 font-bold text-[11.5px] inline-flex items-center justify-center gap-1.5 touch-manipulation"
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
        </div>
      </div>
    </div>,
    document.body
  );
}
