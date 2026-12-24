import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  MessageCircle,
  MessageSquare,
  Plus,
  Save,
  Search,
  Send,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  AUTOTEXT_REPEAT_LABELS,
  AUTOTEXT_SIM_LABELS,
  AUTOTEXT_VARIABLE_CHIPS,
  AutoTextChannel,
  AutoTextRecipient,
  AutoTextRepeatMode,
  AutoTextSimSlot,
  AutoTextTask,
  AutoTextTemplate,
  BUILTIN_AUTOTEXT_TEMPLATES,
  DEBT_REMINDER_NO_AMOUNT_TEMPLATE,
  DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
  formatLocalDateTimeInput,
  getNativeAndroidSmsBridge,
  isValidAutoTextPhone,
  renderUnmixedAutoTextMessage,
} from '../lib/autoTextEngine';
import { isPhoneDevice } from '../lib/appMode';
import { CurrencyBalanceSummary } from '../lib/multiCurrencyStatement';
import { formatMoney, Invoice, Party, Voucher, WorkspaceSettings } from '../types/amh';

interface Props {
  open: boolean;
  parties: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  initialSelectedIds: string[];
  defaultTemplate: string;
  customTemplates: AutoTextTemplate[];
  settings: WorkspaceSettings;
  getPartyCurrencySummaries: (p: Party) => CurrencyBalanceSummary[];
  hasDebtInAnyCurrency: (p: Party) => boolean;
  isDueOrOverdue: (p: Party) => boolean;
  onClose: () => void;
  onLaunchInstant: (payload: {
    recipients: AutoTextRecipient[];
    channel: AutoTextChannel;
    simSlot: AutoTextSimSlot;
    messageTemplate: string;
    delaySec: number;
    title: string;
  }) => void;
  onSaveScheduledTask: (
    taskInput: Omit<AutoTextTask, 'id' | 'createdAt' | 'sentCount' | 'failedCount'>
  ) => void;
  onSaveCustomTemplate?: (tpl: Omit<AutoTextTemplate, 'id' | 'builtIn'>) => void;
}

type RecipientQuickFilter = 'all' | 'debtors' | 'due' | 'with_phone';

export function InstantCustomSendModal({
  open,
  parties,
  invoices,
  vouchers,
  initialSelectedIds,
  defaultTemplate,
  customTemplates,
  settings,
  getPartyCurrencySummaries,
  hasDebtInAnyCurrency,
  isDueOrOverdue,
  onClose,
  onLaunchInstant,
  onSaveScheduledTask,
  onSaveCustomTemplate,
}: Props) {
  const countryCode = settings.whatsappCountryCode || '967';

  const [selectedSet, setSelectedSet] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<RecipientQuickFilter>('all');

  const [sendMode, setSendMode] = useState<'instant' | 'scheduled'>('instant');
  const [channel, setChannel] = useState<AutoTextChannel>('whatsapp');
  const [simSlot, setSimSlot] = useState<AutoTextSimSlot>('default');
  const [delaySec, setDelaySec] = useState<number>(5);
  const [messageText, setMessageText] = useState<string>(defaultTemplate);
  const [taskTitle, setTaskTitle] = useState<string>('');

  // Scheduling fields (when sendMode === 'scheduled')
  const [scheduledAt, setScheduledAt] = useState<string>(() =>
    formatLocalDateTimeInput(new Date(Date.now() + 15 * 60 * 1000))
  );
  const [repeatMode, setRepeatMode] = useState<AutoTextRepeatMode>('once');
  const [repeatWeekDays, setRepeatWeekDays] = useState<number[]>([6, 2]);
  const [repeatEveryDays, setRepeatEveryDays] = useState<number>(7);
  const [askBeforeSending, setAskBeforeSending] = useState<boolean>(false);

  const [previewIdx, setPreviewIdx] = useState<number>(0);

  // Save current formula as a reusable scheduled message template
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplCategory, setNewTplCategory] =
    useState<AutoTextTemplate['category']>('debt');
  const [tplSavedNotice, setTplSavedNotice] = useState<string | null>(null);

  // Initialize modal state whenever opened
  useEffect(() => {
    if (!open) return;
    if (initialSelectedIds.length > 0) {
      setSelectedSet(new Set(initialSelectedIds));
    } else {
      const autoDebtors = parties
        .filter((p) => hasDebtInAnyCurrency(p) && isValidAutoTextPhone(p.phone, countryCode))
        .map((p) => p.id);
      setSelectedSet(new Set(autoDebtors));
    }
    setMessageText(defaultTemplate);
    setScheduledAt(formatLocalDateTimeInput(new Date(Date.now() + 15 * 60 * 1000)));
    setAskBeforeSending(false);
    setTaskTitle('');
    setPreviewIdx(0);
    setSaveTplOpen(false);
    setNewTplName('');
    setTplSavedNotice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const allTemplates = useMemo(
    () => [...BUILTIN_AUTOTEXT_TEMPLATES, ...customTemplates],
    [customTemplates]
  );

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      if (quickFilter === 'debtors' && !hasDebtInAnyCurrency(p)) return false;
      if (quickFilter === 'due' && !isDueOrOverdue(p)) return false;
      if (quickFilter === 'with_phone' && !isValidAutoTextPhone(p.phone, countryCode)) return false;
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parties, search, quickFilter, countryCode]);

  const selectedParties = useMemo(
    () => parties.filter((p) => selectedSet.has(p.id)),
    [parties, selectedSet]
  );

  const validPhoneCount = useMemo(
    () => selectedParties.filter((p) => isValidAutoTextPhone(p.phone, countryCode)).length,
    [selectedParties, countryCode]
  );

  const safePreviewIdx =
    selectedParties.length > 0 ? Math.min(previewIdx, selectedParties.length - 1) : 0;
  const previewParty = selectedParties[safePreviewIdx] || null;

  const previewRendered = useMemo(() => {
    if (!previewParty) return messageText;
    return renderUnmixedAutoTextMessage(
      messageText,
      {
        name: previewParty.name,
        party: previewParty,
        summaries: getPartyCurrencySummaries(previewParty),
        invoices,
        vouchers,
      },
      settings
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewParty, messageText, settings, invoices, vouchers]);

  if (!open) return null;

  const toggleId = (id: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectFiltered = () => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      filteredParties.forEach((p) => next.add(p.id));
      return next;
    });
  };

  const toggleWeekDay = (d: number) => {
    setRepeatWeekDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  };

  const insertToken = (token: string) => {
    setMessageText((prev) => (prev ? `${prev} ${token}` : token));
  };

  const handleSubmit = () => {
    if (selectedParties.length === 0 || !messageText.trim()) return;
    const recipients: AutoTextRecipient[] = selectedParties.map((p) => ({
      id: p.id,
      partyId: p.id,
      name: p.name,
      phone: p.phone || '',
    }));

    const finalTitle =
      taskTitle.trim() ||
      (sendMode === 'instant'
        ? `إرسال فوري مخصّص (${recipients.length} عميل)`
        : `إرسال تلقائي مجدول (${recipients.length} عميل)`);

    if (sendMode === 'instant') {
      onLaunchInstant({
        recipients,
        channel,
        simSlot,
        messageTemplate: messageText,
        delaySec,
        title: finalTitle,
      });
      onClose();
    } else {
      onSaveScheduledTask({
        title: finalTitle,
        channel,
        simSlot,
        messageTemplate: messageText,
        recipients,
        scheduledAt,
        repeatMode,
        repeatWeekDays: repeatMode === 'weekly_days' ? repeatWeekDays : [],
        repeatMonthDays: [],
        repeatEveryDays: Math.max(1, repeatEveryDays),
        delaySec: Math.max(3, delaySec),
        askBeforeSending,
        useAccessibilityAutoSend: true,
        wakeAndUnlockScreen: true,
        useLiveBalance: true,
        enabled: true,
        status: 'pending',
      });
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-1 sm:p-2.5"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-[98vw] 2xl:max-w-[1520px] max-h-[96dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-emerald-800 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Send className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold truncate">
                إرسال فوري أو مجدول تلقائي بصيغة مخصّصة للعملاء المحددين
              </h2>
              <p className="text-[11px] text-emerald-100 truncate">
                حدد العملاء الذين تريدهم، اكتب صيغتك الحرة بنفسك، واختر واتساب أو SMS أو كليهما معاً بدون تدخل
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-emerald-100 hover:bg-white/15 hover:text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body: 2 Columns on desktop, stacked on mobile */}
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Column 1: Customer Selector */}
          <div className="lg:col-span-5 flex flex-col border border-slate-200 rounded-xl overflow-hidden bg-slate-50/70 max-h-[460px] lg:max-h-[600px]">
            <div className="p-3 bg-white border-b border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-emerald-700" />
                  <span>تحديد العملاء المستهدفين</span>
                </div>
                <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-emerald-100 text-emerald-900 font-mono-num">
                  محدد: {selectedParties.length}
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث بالاسم أو الهاتف..."
                  className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'debtors', label: 'عليهم ذمم' },
                    { id: 'due', label: 'مستحق اليوم' },
                    { id: 'with_phone', label: 'برقم هاتف' },
                  ] as Array<{ id: RecipientQuickFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setQuickFilter(f.id)}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md border ${
                      quickFilter === f.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] pt-0.5">
                <button
                  type="button"
                  onClick={selectFiltered}
                  className="font-bold text-emerald-700 hover:underline"
                >
                  + تحديد المعروض ({filteredParties.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSet(new Set())}
                  className="font-semibold text-slate-500 hover:text-red-600"
                >
                  مسح التحديد
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 bg-white">
              {filteredParties.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  لا يوجد عملاء مطابقون للبحث.
                </div>
              ) : (
                filteredParties.map((p) => {
                  const checked = selectedSet.has(p.id);
                  const validPhone = isValidAutoTextPhone(p.phone, countryCode);
                  const summaries = getPartyCurrencySummaries(p).filter(
                    (s) => Math.abs(s.closingBalance) >= 0.01
                  );

                  return (
                    <label
                      key={p.id}
                      className={`flex items-start gap-2.5 p-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(p.id)}
                        className="mt-1 w-4 h-4 accent-emerald-600 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {p.name}
                          </span>
                          {!validPhone && (
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded shrink-0">
                              بدون رقم
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                          {p.phone || '—'}
                        </div>
                        {summaries.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {summaries.map((s) => (
                              <span
                                key={s.currency}
                                dir="ltr"
                                className={`text-[10px] font-mono-num font-bold px-1.5 py-0.5 rounded ${
                                  s.closingBalance > 0
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {formatMoney(Math.abs(s.closingBalance), s.currency)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Column 2: Message Formula, Channel & Instant/Schedule Controls */}
          <div className="lg:col-span-7 space-y-3.5">
            {/* Execution Mode Switcher */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setSendMode('instant')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  sendMode === 'instant'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <Zap className="w-4 h-4" />
                <span>إرسال فوري الآن (تلقائي)</span>
              </button>
              <button
                type="button"
                onClick={() => setSendMode('scheduled')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  sendMode === 'scheduled'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                <CalendarClock className="w-4 h-4" />
                <span>جدولة تلقائية بموعد محدد</span>
              </button>
            </div>

            {/* Channel Picker */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-800 block">
                قناة الإرسال التلقائي:
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    {
                      id: 'whatsapp',
                      label: 'واتساب',
                      icon: MessageCircle,
                      active: 'bg-emerald-600 text-white border-emerald-600',
                    },
                    {
                      id: 'whatsapp_business',
                      label: 'واتساب أعمال',
                      icon: MessageCircle,
                      active: 'bg-teal-700 text-white border-teal-700',
                    },
                    ...(isPhoneDevice() || Boolean(getNativeAndroidSmsBridge())
                      ? [
                          {
                            id: 'sms',
                            label: 'رسالة SMS',
                            icon: MessageSquare,
                            active: 'bg-sky-700 text-white border-sky-700',
                          },
                          {
                            id: 'both',
                            label: 'واتساب + SMS معاً',
                            icon: Sparkles,
                            active: 'bg-amber-600 text-white border-amber-600',
                          },
                        ]
                      : []),
                  ] as Array<{
                    id: AutoTextChannel;
                    label: string;
                    icon: typeof MessageCircle;
                    active: string;
                  }>
                ).map((ch) => {
                  const Icon = ch.icon;
                  const isSelected = channel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setChannel(ch.id)}
                      className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${
                        isSelected
                          ? ch.active
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{ch.label}</span>
                    </button>
                  );
                })}
              </div>

              {(channel === 'sms' || channel === 'both') && (
                <div className="flex items-center gap-2 pt-1 text-xs">
                  <span className="text-slate-600 font-semibold">شريحة الاتصال (SMS):</span>
                  <select
                    value={simSlot}
                    onChange={(e) => setSimSlot(e.target.value as AutoTextSimSlot)}
                    className="px-2.5 py-1 text-xs font-semibold bg-sky-50 border border-sky-200 rounded-lg text-sky-950"
                  >
                    {(Object.keys(AUTOTEXT_SIM_LABELS) as AutoTextSimSlot[]).map((slot) => (
                      <option key={slot} value={slot}>
                        {AUTOTEXT_SIM_LABELS[slot]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Custom Message Formula Box */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-800">
                  صيغة الرسالة (اكتب الصيغة التي تريدها بحرية):
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMessageText(DEBT_REMINDER_WITH_AMOUNT_TEMPLATE)}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md border ${
                      messageText.trim() === DEBT_REMINDER_WITH_AMOUNT_TEMPLATE.trim()
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
                    }`}
                  >
                    1. مع المبلغ المتبقي (الافتراضي)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMessageText(DEBT_REMINDER_NO_AMOUNT_TEMPLATE)}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md border ${
                      messageText.trim() === DEBT_REMINDER_NO_AMOUNT_TEMPLATE.trim()
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                    }`}
                  >
                    2. بدون ذكر المبلغ
                  </button>
                  <button
                    type="button"
                    onClick={() => setMessageText('')}
                    className="px-2 py-1 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md"
                  >
                    تفريغ لكتابة صيغة جديدة
                  </button>
                  <select
                    aria-label="اختيار قالب جاهز"
                    defaultValue=""
                    onChange={(e) => {
                      const found = allTemplates.find((t) => t.id === e.target.value);
                      if (found) setMessageText(found.body);
                      e.target.value = '';
                    }}
                    className="px-2 py-1 text-[10px] font-bold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md"
                  >
                    <option value="">قوالب جاهزة ({allTemplates.length})...</option>
                    {allTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  {onSaveCustomTemplate && (
                    <button
                      type="button"
                      onClick={() => {
                        setSaveTplOpen((v) => !v);
                        setTplSavedNotice(null);
                      }}
                      className="px-2 py-1 text-[10px] font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-md inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>حفظ كقالب مجدول جديد</span>
                    </button>
                  )}
                </div>
              </div>

              {saveTplOpen && onSaveCustomTemplate && (
                <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    placeholder="اسم القالب الجديد (مثال: تذكير نهاية الأسبوع)"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs bg-white border border-sky-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                  <select
                    value={newTplCategory}
                    onChange={(e) =>
                      setNewTplCategory(e.target.value as AutoTextTemplate['category'])
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-sky-300 rounded-lg font-semibold"
                  >
                    <option value="debt">تذكير دين</option>
                    <option value="urgent">مطالبة عاجلة</option>
                    <option value="installment">أقساط</option>
                    <option value="statement">كشف حساب</option>
                    <option value="thanks">شكر وتأكيد</option>
                    <option value="custom">قالب مخصص</option>
                  </select>
                  <button
                    type="button"
                    disabled={!newTplName.trim() || !messageText.trim()}
                    onClick={() => {
                      if (!newTplName.trim() || !messageText.trim()) return;
                      onSaveCustomTemplate({
                        name: newTplName.trim(),
                        category: newTplCategory,
                        body: messageText.trim(),
                      });
                      setTplSavedNotice(
                        `تم حفظ القالب المجدول «${newTplName.trim()}» بنجاح ويمكنك اختياره من القائمة ✓`
                      );
                      setNewTplName('');
                      setSaveTplOpen(false);
                    }}
                    className="px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>حفظ القالب</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaveTplOpen(false)}
                    className="px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                  >
                    إلغاء
                  </button>
                </div>
              )}

              {tplSavedNotice && (
                <div className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] font-bold text-emerald-800 flex items-center justify-between gap-2">
                  <span>{tplSavedNotice}</span>
                  <button
                    type="button"
                    onClick={() => setTplSavedNotice(null)}
                    className="text-emerald-700 hover:text-emerald-950"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <textarea
                rows={5}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder="اكتب رسالتك الخاصة هنا... ويمكنك إدراج متغيرات مثل {{customerName}} و {{balance}} لتتغير تلقائياً لكل عميل"
                className="w-full p-3 text-xs leading-relaxed bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />

              {/* Variable Chips */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] text-slate-500 font-semibold ml-1">إدراج متغير:</span>
                {AUTOTEXT_VARIABLE_CHIPS.map((chip) => (
                  <button
                    key={chip.token}
                    type="button"
                    onClick={() => insertToken(chip.token)}
                    className="px-2 py-0.5 text-[10px] font-bold bg-slate-100 hover:bg-emerald-100 hover:text-emerald-900 text-slate-700 border border-slate-200 rounded-md transition-colors"
                  >
                    + {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Message Preview */}
            {previewParty && (
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-emerald-700" />
                    <span>معاينة الرسالة الفعلية للعميل: {previewParty.name}</span>
                  </div>
                  {selectedParties.length > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewIdx(
                            (safePreviewIdx - 1 + selectedParties.length) % selectedParties.length
                          )
                        }
                        className="p-0.5 rounded bg-white border border-emerald-300 text-emerald-900"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono-num text-[10px] font-bold px-1">
                        {safePreviewIdx + 1}/{selectedParties.length}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewIdx((safePreviewIdx + 1) % selectedParties.length)
                        }
                        className="p-0.5 rounded bg-white border border-emerald-300 text-emerald-900"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                <pre className="text-[11px] text-slate-800 whitespace-pre-wrap font-sans bg-white border border-emerald-200/70 rounded-lg p-2.5 max-h-28 overflow-y-auto">
                  {previewRendered}
                </pre>
              </div>
            )}

            {/* Timing / Schedule Panel */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    عنوان الحملة / المهمة (اختياري)
                  </label>
                  <input
                    type="text"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder={
                      sendMode === 'instant'
                        ? 'مثال: تذكير فوري للعملاء المحددين'
                        : 'مثال: تحصيل نهاية الأسبوع التلقائي'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    الفاصل الزمني بين كل عميل وآخر (ثواني)
                  </label>
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="number"
                      min={2}
                      max={60}
                      value={delaySec}
                      onChange={(e) => setDelaySec(Math.max(2, Number(e.target.value) || 5))}
                      className="w-24 px-2.5 py-1.5 text-xs font-mono-num font-bold bg-white border border-slate-300 rounded-lg"
                    />
                    <span className="text-[11px] text-slate-500">ثانية</span>
                  </div>
                </div>
              </div>

              {sendMode === 'scheduled' && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        تاريخ ووقت الإرسال التلقائي:{' '}
                        {!isPhoneDevice() && (
                          <span className="text-[10px] font-bold text-amber-700">
                            (تعديل الوقت عبر الهاتف فقط)
                          </span>
                        )}
                      </label>
                      <input
                        type="datetime-local"
                        dir="ltr"
                        disabled={!isPhoneDevice()}
                        value={scheduledAt}
                        onChange={(e) => {
                          if (isPhoneDevice()) setScheduledAt(e.target.value);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        التكرار التلقائي:
                      </label>
                      <select
                        value={repeatMode}
                        onChange={(e) => setRepeatMode(e.target.value as AutoTextRepeatMode)}
                        className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg"
                      >
                        {(Object.keys(AUTOTEXT_REPEAT_LABELS) as AutoTextRepeatMode[]).map(
                          (mode) => (
                            <option key={mode} value={mode}>
                              {AUTOTEXT_REPEAT_LABELS[mode]}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                  </div>

                  {repeatMode === 'weekly_days' && (
                    <div className="flex flex-wrap gap-1">
                      {ARABIC_WEEKDAYS.map((d) => {
                        const active = repeatWeekDays.includes(d.day);
                        return (
                          <button
                            key={d.day}
                            type="button"
                            onClick={() => toggleWeekDay(d.day)}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${
                              active
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            {d.full}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {repeatMode === 'custom_days' && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-700">كل:</span>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={repeatEveryDays}
                        onChange={(e) =>
                          setRepeatEveryDays(Math.max(1, Number(e.target.value) || 7))
                        }
                        className="w-20 px-2 py-1 font-mono-num bg-white border border-slate-300 rounded-lg"
                      />
                      <span className="text-slate-600">يوم</span>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs font-bold text-emerald-950 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!askBeforeSending}
                      onChange={(e) => setAskBeforeSending(!e.target.checked)}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    <span>
                      إرسال تلقائي مباشر بدون تدخل مني عند حلول الموعد (واتساب / SMS تلقائياً)
                    </span>
                  </label>
                </div>
              )}
            </div>

            {selectedParties.length > 0 && validPhoneCount < selectedParties.length && (
              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  يوجد {selectedParties.length - validPhoneCount} عميل من المحددين بدون رقم هاتف
                  صالح — سيتم تسجيلهم في التقرير للمتابعة دون توقف الإرسال للبقية.
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-100"
          >
            إلغاء
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={selectedParties.length === 0 || !messageText.trim()}
            className={`px-5 py-2.5 text-xs font-bold text-white rounded-xl inline-flex items-center gap-2 shadow-sm disabled:opacity-50 ${
              sendMode === 'instant'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-slate-900 hover:bg-slate-800'
            }`}
          >
            {sendMode === 'instant' ? (
              <>
                <Send className="w-4 h-4" />
                <span>إرسال فوري الآن لـ ({selectedParties.length}) عميل بدون تدخل</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>حفظ الجدولة التلقائية لـ ({selectedParties.length}) عميل</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
