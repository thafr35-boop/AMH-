import { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  LockOpen,
  MessageCircle,
  MessageSquare,
  Pause,
  PhoneCall,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Repeat,
  Save,
  Search,
  Send,
  ShieldCheck,
  SkipForward,
  Smartphone,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  AUTOTEXT_CHANNEL_LABELS,
  AUTOTEXT_REPEAT_LABELS,
  AUTOTEXT_SIM_LABELS,
  AUTOTEXT_VARIABLE_CHIPS,
  AutoTextAccessibilitySettings,
  AutoTextChannel,
  AutoTextLogEntry,
  AutoTextRecipient,
  AutoTextRepeatMode,
  AutoTextSimSlot,
  AutoTextTask,
  AutoTextTemplate,
  BUILTIN_AUTOTEXT_TEMPLATES,
  computeSmsSegmentStats,
  DEBT_REMINDER_NO_AMOUNT_TEMPLATE,
  DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
  DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS,
  DEFAULT_SIM_SMS_DEBT_TEMPLATE,
  exportAutoTextReportsCsv,
  formatCountdownUntil,
  formatHumanDateTime,
  formatLocalDateTimeInput,
  getNativeAndroidAccessibilityBridge,
  getNativeAndroidSmsBridge,
  isAndroidDevice,
  isValidAutoTextPhone,
  openAndroidAccessibilitySettings,
  renderUnmixedAutoTextMessage,
  stripWhatsAppFormattingForSms,
} from '../../lib/autoTextEngine';
import { CurrencyBalanceSummary } from '../../lib/multiCurrencyStatement';
import {
  cleanPhoneForSave,
  getDefaultPhonePrefix,
  isLegacyNoAmountDebtTemplate,
} from '../../lib/whatsapp';
import {
  formatMoney,
  Invoice,
  Party,
  Voucher,
  WorkspaceSettings,
} from '../../types/amh';
import { ContactPickerButton } from '../ContactPickerButton';
import { isPhoneDevice, isPhoneReadOnlyMode } from '../../lib/appMode';

export interface ActiveRunnerState {
  taskId: string;
  taskTitle: string;
  channel: AutoTextChannel;
  simSlot: AutoTextSimSlot;
  delaySec: number;
  messageTemplate: string;
  useLiveBalance: boolean;
  useAccessibilityAutoSend?: boolean;
  wakeAndUnlockScreen?: boolean;
  approvalMode?: 'auto_no_approval' | 'approved' | 'manual_immediate';
  recipients: AutoTextRecipient[];
  index: number;
  countdown: number;
  paused: boolean;
}

interface AutoTextWorkspaceProps {
  allParties: Party[];
  debtors: Party[];
  dueParties: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  getPartySummaries: (p: Party) => CurrencyBalanceSummary[];
  tasks: AutoTextTask[];
  logs: AutoTextLogEntry[];
  customTemplates: AutoTextTemplate[];
  accessibilitySettings?: AutoTextAccessibilitySettings;
  wakeLockActive?: boolean;
  onUpdateAccessibility?: (next: AutoTextAccessibilitySettings) => void;
  activeRunner: ActiveRunnerState | null;
  activeSmsRunner?: ActiveRunnerState | null;
  nativeSmsPermissionGranted?: boolean;
  onRequestNativeSmsPermission?: () => boolean;
  pendingConfirmTask: AutoTextTask | null;
  nowMs: number;
  composerInitialRecipients: AutoTextRecipient[] | null;
  composerOpen: boolean;
  editingTask: AutoTextTask | null;
  onCloseComposer: () => void;
  onOpenNewComposer: (
    prefillRecipients?: AutoTextRecipient[],
    prefillTemplate?: string,
    prefillChannel?: AutoTextChannel
  ) => void;
  onEditTask: (task: AutoTextTask) => void;
  onSaveTask: (
    taskInput: Omit<AutoTextTask, 'id' | 'createdAt' | 'sentCount' | 'failedCount'>,
    options: { editingId?: string; runImmediately?: boolean }
  ) => void;
  onToggleTaskEnabled: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onDuplicateTask: (task: AutoTextTask) => void;
  onRunTaskNow: (task: AutoTextTask) => void;
  onConfirmPendingTask: (action: 'run' | 'snooze15' | 'skip') => void;
  onRunnerControl: (action: 'pause' | 'resume' | 'send_now' | 'skip' | 'stop') => void;
  onSmsRunnerControl?: (action: 'pause' | 'resume' | 'send_now' | 'skip' | 'stop') => void;
  onResendLogEntry: (entry: AutoTextLogEntry, updatedPhone?: string) => Promise<void>;
  onClearLogs: (statusFilter: 'sent' | 'failed') => void;
  onSaveCustomTemplate: (tpl: Omit<AutoTextTemplate, 'id' | 'builtIn'>, editId?: string) => void;
  onDeleteCustomTemplate: (tplId: string) => void;
  composerTemplatePrefill?: string;
  composerChannelPrefill?: AutoTextChannel;
  autoSendEnabled?: boolean;
  autoSendTime?: string;
  autoSendIncludeAmount?: boolean;
  autoSendRepeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
  autoSendWeekDays?: number[];
  autoSendEveryDays?: number;
  onUpdateAutoSendConfig?: (patch: {
    enabled?: boolean;
    sendTime?: string;
    includeAmount?: boolean;
    repeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
    repeatWeekDays?: number[];
    repeatEveryDays?: number;
  }) => void;
  onBulkApplyAutoSendToAllCustomers?: () => Promise<void> | void;
  onPushAutoSendSettingsToPc?: () => Promise<void> | void;
  autoSendSyncBusy?: boolean;
  autoSendSyncFeedback?: string | null;
}

type AutoTextSubTab = 'pending' | 'sent' | 'failed' | 'templates';

const TEMPLATE_CATEGORY_LABELS: Record<AutoTextTemplate['category'], string> = {
  debt: 'تذكير دين',
  urgent: 'مطالبة عاجلة',
  installment: 'أقساط',
  statement: 'كشف حساب',
  thanks: 'شكر وتأكيد',
  custom: 'قالب مخصص',
};

function ChannelBadge({ channel }: { channel: AutoTextChannel }) {
  const styles: Record<AutoTextChannel, string> = {
    sms: 'bg-sky-100 text-sky-900 border-sky-200',
    whatsapp: 'bg-emerald-100 text-emerald-900 border-emerald-200',
    whatsapp_business: 'bg-teal-100 text-teal-900 border-teal-200',
    both: 'bg-indigo-100 text-indigo-900 border-indigo-200',
    call_reminder: 'bg-amber-100 text-amber-900 border-amber-200',
  };
  const Icon =
    channel === 'sms'
      ? MessageSquare
      : channel === 'call_reminder'
      ? PhoneCall
      : MessageCircle;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${styles[channel]}`}
    >
      <Icon className="w-3 h-3" />
      <span>{AUTOTEXT_CHANNEL_LABELS[channel]}</span>
    </span>
  );
}

export function AutoTextWorkspace({
  allParties,
  debtors,
  dueParties,
  invoices,
  vouchers,
  settings,
  getPartySummaries,
  tasks,
  logs,
  customTemplates,
  accessibilitySettings = DEFAULT_AUTOTEXT_ACCESSIBILITY_SETTINGS,
  wakeLockActive = false,
  onUpdateAccessibility,
  activeRunner,
  activeSmsRunner = null,
  nativeSmsPermissionGranted = false,
  onRequestNativeSmsPermission,
  pendingConfirmTask,
  nowMs,
  composerInitialRecipients,
  composerOpen,
  editingTask,
  onCloseComposer,
  onOpenNewComposer,
  onEditTask,
  onSaveTask,
  onToggleTaskEnabled,
  onDeleteTask,
  onDuplicateTask,
  onRunTaskNow,
  onConfirmPendingTask,
  onRunnerControl,
  onSmsRunnerControl,
  onResendLogEntry,
  onClearLogs,
  onSaveCustomTemplate,
  onDeleteCustomTemplate,
  composerTemplatePrefill,
  composerChannelPrefill,
  autoSendEnabled = true,
  autoSendTime = '19:00',
  autoSendIncludeAmount = true,
  autoSendRepeatMode = 'daily',
  autoSendWeekDays = [6, 0, 1, 2, 3, 4],
  autoSendEveryDays = 1,
  onUpdateAutoSendConfig,
  onBulkApplyAutoSendToAllCustomers,
  onPushAutoSendSettingsToPc,
  autoSendSyncBusy = false,
  autoSendSyncFeedback = null,
}: AutoTextWorkspaceProps) {
  const countryCode = settings.whatsappCountryCode || '967';
  const nativeSmsBridge = getNativeAndroidSmsBridge();
  const nativeAccBridge = getNativeAndroidAccessibilityBridge();
  const onAndroid = isAndroidDevice();

  const [subTab, setSubTab] = useState<AutoTextSubTab>('pending');
  const [channelScopeFilter, setChannelScopeFilter] = useState<'all' | 'sms' | 'whatsapp'>('all');
  const [logSearch, setLogSearch] = useState('');
  const [reportStatusFilter, setReportStatusFilter] = useState<'all' | 'sent' | 'failed' | 'skipped'>('all');
  const [accNotice, setAccNotice] = useState<string | null>(null);
  const [showPin, setShowPin] = useState(false);
  const [nativeAccActive, setNativeAccActive] = useState<boolean>(() =>
    Boolean(nativeAccBridge?.isAccessibilityEnabled?.())
  );
  const [fixingLogId, setFixingLogId] = useState<string | null>(null);
  const [fixPhoneInput, setFixPhoneInput] = useState('');

  useEffect(() => {
    const refreshNativeStatus = () => {
      const bridge = getNativeAndroidAccessibilityBridge();
      setNativeAccActive(Boolean(bridge?.isAccessibilityEnabled?.()));
    };
    refreshNativeStatus();
    const onVis = () => {
      if (document.visibilityState === 'visible') refreshNativeStatus();
    };
    window.addEventListener('focus', refreshNativeStatus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', refreshNativeStatus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const updateAcc = (patch: Partial<AutoTextAccessibilitySettings>) => {
    onUpdateAccessibility?.({ ...accessibilitySettings, ...patch });
  };

  // Template editor state
  const [tplFormOpen, setTplFormOpen] = useState(false);
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<AutoTextTemplate['category']>('debt');
  const [tplBody, setTplBody] = useState('');

  const allTemplates = useMemo(
    () => [...BUILTIN_AUTOTEXT_TEMPLATES, ...customTemplates],
    [customTemplates]
  );

  const pendingTasks = useMemo(
    () =>
      tasks
        .filter((t) => {
          if (!(t.status === 'pending' || t.status === 'paused' || t.status === 'running')) {
            return false;
          }
          if (channelScopeFilter === 'sms') return t.channel === 'sms';
          if (channelScopeFilter === 'whatsapp') return t.channel !== 'sms';
          return true;
        })
        .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
    [tasks, channelScopeFilter]
  );

  const reportLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (channelScopeFilter === 'sms' && l.channel !== 'sms') return false;
      if (channelScopeFilter === 'whatsapp' && l.channel === 'sms') return false;
      if (reportStatusFilter !== 'all' && l.status !== reportStatusFilter) return false;
      if (!q) return true;
      return (
        l.recipientName.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        l.taskTitle.toLowerCase().includes(q) ||
        l.message.toLowerCase().includes(q) ||
        (l.deliveryMethod || '').toLowerCase().includes(q)
      );
    });
  }, [logs, logSearch, reportStatusFilter, channelScopeFilter]);

  const totalSentCount = useMemo(() => logs.filter((l) => l.status === 'sent').length, [logs]);
  const totalFailedCount = useMemo(
    () => logs.filter((l) => l.status === 'failed' || l.status === 'skipped').length,
    [logs]
  );
  const successRatePct = useMemo(() => {
    if (logs.length === 0) return 100;
    return Math.round((totalSentCount / logs.length) * 100);
  }, [logs.length, totalSentCount]);

  const failedLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (l.status !== 'failed' && l.status !== 'skipped') return false;
      if (!q) return true;
      return (
        l.recipientName.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        (l.reason || '').toLowerCase().includes(q)
      );
    });
  }, [logs, logSearch]);

  const partyById = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of allParties) map.set(p.id, p);
    return map;
  }, [allParties]);

  const handleOpenTemplateForm = (tpl?: AutoTextTemplate) => {
    if (tpl) {
      setEditingTplId(tpl.id);
      setTplName(tpl.name);
      setTplCategory(tpl.category || 'custom');
      setTplBody(tpl.body);
    } else {
      setEditingTplId(null);
      setTplName('');
      setTplCategory('debt');
      setTplBody(BUILTIN_AUTOTEXT_TEMPLATES[0].body);
    }
    setTplFormOpen(true);
  };

  const handleSubmitTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || !tplBody.trim()) return;
    onSaveCustomTemplate(
      {
        name: tplName.trim(),
        category: tplCategory,
        body: tplBody.trim(),
      },
      editingTplId || undefined
    );
    setTplFormOpen(false);
    setEditingTplId(null);
    setTplName('');
    setTplCategory('debt');
    setTplBody('');
  };

  const activeCurrentRecipient =
    activeRunner && activeRunner.recipients[activeRunner.index]
      ? activeRunner.recipients[activeRunner.index]
      : null;

  const activePreviewText = useMemo(() => {
    if (!activeRunner || !activeCurrentRecipient) return '';
    const party = activeCurrentRecipient.partyId
      ? partyById.get(activeCurrentRecipient.partyId)
      : null;
    return renderUnmixedAutoTextMessage(
      activeRunner.messageTemplate,
      {
        name: activeCurrentRecipient.name,
        party,
        summaries: party ? getPartySummaries(party) : [],
        customBalanceText: activeRunner.useLiveBalance
          ? undefined
          : activeCurrentRecipient.customBalanceText,
        invoices,
        vouchers,
      },
      settings
    );
  }, [activeRunner, activeCurrentRecipient, partyById, getPartySummaries, settings, invoices, vouchers]);

  const activeSmsCurrentRecipient =
    activeSmsRunner && activeSmsRunner.recipients[activeSmsRunner.index]
      ? activeSmsRunner.recipients[activeSmsRunner.index]
      : null;

  const activeSmsPreviewText = useMemo(() => {
    if (!activeSmsRunner || !activeSmsCurrentRecipient) return '';
    const party = activeSmsCurrentRecipient.partyId
      ? partyById.get(activeSmsCurrentRecipient.partyId)
      : null;
    return stripWhatsAppFormattingForSms(
      renderUnmixedAutoTextMessage(
        activeSmsRunner.messageTemplate,
        {
          name: activeSmsCurrentRecipient.name,
          party,
          summaries: party ? getPartySummaries(party) : [],
          customBalanceText: activeSmsRunner.useLiveBalance
            ? undefined
            : activeSmsCurrentRecipient.customBalanceText,
          invoices,
          vouchers,
        },
        settings,
        { forSms: true }
      )
    );
  }, [activeSmsRunner, activeSmsCurrentRecipient, partyById, getPartySummaries, settings, invoices, vouchers]);

  const liveModePreview = useMemo(() => {
    const sampleParty = dueParties[0] || debtors[0] || allParties[0] || null;
    const tpl = autoSendIncludeAmount
      ? DEBT_REMINDER_WITH_AMOUNT_TEMPLATE
      : DEBT_REMINDER_NO_AMOUNT_TEMPLATE;
    if (!sampleParty) {
      return renderUnmixedAutoTextMessage(
        tpl,
        {
          name: 'عميل تجريبي',
          summaries: [{ currency: 'YER', openingBalance: 0, totalDebit: 25000, totalCredit: 0, closingBalance: 25000, movementsCount: 1 }],
        },
        settings,
        { includeAmount: autoSendIncludeAmount }
      );
    }
    return renderUnmixedAutoTextMessage(
      tpl,
      {
        name: sampleParty.name,
        party: sampleParty,
        summaries: getPartySummaries(sampleParty),
        invoices,
        vouchers,
      },
      settings,
      { includeAmount: autoSendIncludeAmount }
    );
  }, [autoSendIncludeAmount, dueParties, debtors, allParties, getPartySummaries, settings, invoices, vouchers]);

  const toggleWeekDay = (day: number) => {
    const exists = autoSendWeekDays.includes(day);
    const next = exists
      ? autoSendWeekDays.filter((d) => d !== day)
      : [...autoSendWeekDays, day];
    onUpdateAutoSendConfig?.({ repeatWeekDays: next.length > 0 ? next : [day] });
  };

  return (
    <div className="space-y-4">
      {/* Sleek 3-Card Obsidian-Gold Auto Text Control Panel */}
      <div className="rounded-2xl bg-[#0d1117] text-slate-100 border border-amber-500/30 p-3.5 sm:p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-amber-100">
                الإرسال التلقائي — Auto Text
              </h2>
              <p className="text-[11px] text-slate-400">
                {pendingTasks.length} مهمة معلّقة • {totalSentCount} مرسلة • {totalFailedCount} فشل
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {(isPhoneDevice() || Boolean(nativeSmsBridge)) && (
              <button
                type="button"
                onClick={() => onOpenNewComposer(undefined, DEFAULT_SIM_SMS_DEBT_TEMPLATE, 'sms')}
                className="min-h-[44px] px-3 text-xs font-bold bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/40 rounded-xl inline-flex items-center gap-1.5"
              >
                <Smartphone className="w-4 h-4" />
                <span>+ SMS</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenNewComposer(undefined, undefined, 'whatsapp')}
              className="min-h-[44px] px-3.5 text-xs font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl inline-flex items-center gap-1.5"
            >
              <MessageCircle className="w-4 h-4" />
              <span>+ جدولة واتساب</span>
            </button>
          </div>
        </div>

        {/* 3 Clean Obsidian-Gold Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {/* Card 1: الحالة والوقت */}
          <div className="rounded-xl bg-[#161b22] border border-amber-500/25 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <Clock className="w-4 h-4" />
                <span>1. الحالة والوقت</span>
              </div>
              <button
                type="button"
                onClick={() => onUpdateAutoSendConfig?.({ enabled: !autoSendEnabled })}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border transition-all ${
                  autoSendEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                    : 'bg-slate-800 text-slate-400 border-slate-600'
                }`}
              >
                {autoSendEnabled ? 'مفعّل ✓' : 'متوقف'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">وقت الإرسال</label>
                <input
                  type="time"
                  value={autoSendTime}
                  onChange={(e) => onUpdateAutoSendConfig?.({ sendTime: e.target.value })}
                  className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#0d1117] border border-amber-500/30 text-amber-100 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">التكرار</label>
                <select
                  value={autoSendRepeatMode}
                  onChange={(e) =>
                    onUpdateAutoSendConfig?.({
                      repeatMode: e.target.value as 'daily' | 'weekly_days' | 'every_x_days',
                    })
                  }
                  className="w-full min-h-[44px] px-2 rounded-lg bg-[#0d1117] border border-amber-500/30 text-slate-100 text-xs font-bold"
                >
                  <option value="daily">يومياً</option>
                  <option value="weekly_days">أيام محددة</option>
                  <option value="every_x_days">كل عدة أيام</option>
                </select>
              </div>
            </div>

            {autoSendRepeatMode === 'weekly_days' && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {ARABIC_WEEKDAYS.map((wd) => {
                  const active = autoSendWeekDays.includes(wd.day);
                  return (
                    <button
                      key={wd.day}
                      type="button"
                      onClick={() => toggleWeekDay(wd.day)}
                      className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold border transition-all ${
                        active
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : 'bg-[#0d1117] text-slate-400 border-slate-700 hover:border-amber-500/40'
                      }`}
                    >
                      {wd.short}
                    </button>
                  );
                })}
              </div>
            )}

            {autoSendRepeatMode === 'every_x_days' && (
              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-[11px] text-slate-300">كل</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={autoSendEveryDays}
                  onChange={(e) =>
                    onUpdateAutoSendConfig?.({
                      repeatEveryDays: Math.max(1, Math.min(90, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-20 min-h-[44px] px-2.5 rounded-lg bg-[#0d1117] border border-amber-500/30 text-amber-100 text-sm font-mono-num text-center"
                />
                <span className="text-[11px] text-slate-300">أيام</span>
              </div>
            )}
          </div>

          {/* Card 2: نمط الرسالة */}
          <div className="rounded-xl bg-[#161b22] border border-amber-500/25 p-3.5 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <MessageCircle className="w-4 h-4" />
              <span>2. نمط الرسالة</span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 bg-[#0d1117] p-1 rounded-xl border border-slate-700/80">
              <button
                type="button"
                onClick={() => onUpdateAutoSendConfig?.({ includeAmount: true })}
                className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
                  autoSendIncludeAmount
                    ? 'bg-amber-400 text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                مع المبلغ
              </button>
              <button
                type="button"
                onClick={() => onUpdateAutoSendConfig?.({ includeAmount: false })}
                className={`min-h-[44px] rounded-lg text-xs font-bold transition-all ${
                  !autoSendIncludeAmount
                    ? 'bg-amber-400 text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                بدون المبلغ
              </button>
            </div>

            <div className="rounded-lg bg-[#0d1117] border border-slate-700/80 px-2.5 py-2 text-[11px] text-slate-200 leading-relaxed whitespace-pre-wrap max-h-[84px] overflow-y-auto">
              {liveModePreview}
            </div>
          </div>

          {/* Card 3: الاعتماد والمزامنة */}
          <div className="rounded-xl bg-[#161b22] border border-amber-500/25 p-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <RefreshCw className="w-4 h-4" />
              <span>3. الاعتماد والمزامنة</span>
            </div>

            {isPhoneReadOnlyMode() ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 px-3 py-2.5 text-[11px] leading-relaxed text-amber-200 font-bold text-center">
                الهاتف في وضع العرض والمراجعة فقط — يستقبل ويطابق البيانات من الكمبيوتر ولا يرفع أي تعديلات.
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => void onBulkApplyAutoSendToAllCustomers?.()}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/45 text-amber-200 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Users className="w-4 h-4" />
                  <span>اعتماد الإعدادات لكل العملاء</span>
                </button>

                <button
                  type="button"
                  disabled={autoSendSyncBusy}
                  onClick={() => void onPushAutoSendSettingsToPc?.()}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  <span>
                    {autoSendSyncBusy
                      ? 'جاري الرفع للكمبيوتر...'
                      : 'حفظ ورفع الإعدادات للكمبيوتر'}
                  </span>
                </button>
              </div>
            )}

            {autoSendSyncFeedback && (
              <div className="text-[11px] text-emerald-300 bg-emerald-950/50 border border-emerald-500/30 rounded-lg px-2.5 py-1.5 text-center">
                {autoSendSyncFeedback}
              </div>
            )}
          </div>
        </div>

        {/* Compact Sub-Tabs Switcher */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          <button
            type="button"
            onClick={() => setSubTab('pending')}
            className={`min-h-[44px] px-3 rounded-xl border text-right transition-all ${
              subTab === 'pending'
                ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold'
                : 'bg-[#161b22] text-slate-200 border-slate-700 hover:border-amber-500/40'
            }`}
          >
            <div className="text-[10px] opacity-80">المعلقة / المجدولة</div>
            <div className="font-mono-num text-sm font-bold">{pendingTasks.length}</div>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('sent')}
            className={`min-h-[44px] px-3 rounded-xl border text-right transition-all ${
              subTab === 'sent'
                ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold'
                : 'bg-[#161b22] text-slate-200 border-slate-700 hover:border-amber-500/40'
            }`}
          >
            <div className="text-[10px] opacity-80">المرسلة والتقارير</div>
            <div className="font-mono-num text-sm font-bold">{totalSentCount}</div>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('failed')}
            className={`min-h-[44px] px-3 rounded-xl border text-right transition-all ${
              subTab === 'failed'
                ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold'
                : 'bg-[#161b22] text-slate-200 border-slate-700 hover:border-amber-500/40'
            }`}
          >
            <div className="text-[10px] opacity-80">فشل / بدون رقم</div>
            <div className="font-mono-num text-sm font-bold">{totalFailedCount}</div>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('templates')}
            className={`min-h-[44px] px-3 rounded-xl border text-right transition-all ${
              subTab === 'templates'
                ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold'
                : 'bg-[#161b22] text-slate-200 border-slate-700 hover:border-amber-500/40'
            }`}
          >
            <div className="text-[10px] opacity-80">القوالب</div>
            <div className="font-mono-num text-sm font-bold">{allTemplates.length}</div>
          </button>
        </div>
      </div>

      {/* Accessibility, Screen Wake/Unlock, Auto-Send & WhatsApp Automation Control Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <Accessibility className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  التفعيل من إمكانية الوصول (Accessibility) والإرسال التلقائي عبر واتساب
                </h3>
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                    nativeAccActive
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : nativeAccBridge
                      ? 'bg-amber-50 text-amber-900 border-amber-200'
                      : accessibilitySettings.accessibilityEnabled
                      ? 'bg-sky-50 text-sky-900 border-sky-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {nativeAccActive
                    ? 'خدمة إمكانية الوصول مفعّلة بالنظام ✓'
                    : nativeAccBridge
                    ? 'بانتظار التفعيل من إعدادات إمكانية الوصول'
                    : accessibilitySettings.accessibilityEnabled
                    ? 'وضع إمكانية الوصول جاهز (ثبّت APK v2.9.9)'
                    : 'غير مفعّل'}
                </span>
                {wakeLockActive && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-900 border border-amber-200">
                    الشاشة نشطة (Wake Lock ✓)
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                إيقاظ وفتح قفل الشاشة، الدخول إلى واتساب وكتابة الرسالة والضغط تلقائياً على زر الإرسال (بموافقة أو بدون موافقة) مع حفظ تقارير الإرسال كاملة
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const opened = openAndroidAccessibilitySettings();
              if (!opened) {
                setAccNotice(
                  'افتح التطبيق على هاتف الأندرويد، ثم من الإعدادات ← إمكانية الوصول (Accessibility) ← التطبيقات المثبّتة ← فعّل «تحصيل الديون AMH».'
                );
              } else {
                setAccNotice(
                  'تم فتح إعدادات إمكانية الوصول في الهاتف — اختر «التطبيقات المثبّتة» ثم فعّل تطبيق «تحصيل الديون AMH».'
                );
              }
            }}
            className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>
              {onAndroid
                ? 'فتح إعدادات إمكانية الوصول في الهاتف'
                : 'تفعيل إمكانية الوصول (Android)'}
            </span>
          </button>
        </div>

        {accNotice && (
          <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] flex items-center justify-between gap-2">
            <span>{accNotice}</span>
            <button
              type="button"
              onClick={() => setAccNotice(null)}
              className="p-0.5 text-sky-700 hover:text-sky-950"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 4 Automation Feature Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {/* 1. Accessibility Service Activation */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-2 cursor-pointer hover:border-emerald-300">
            <div className="space-y-0.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Accessibility className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>تفعيل إمكانية الوصول</span>
              </div>
              <div className="text-[10px] text-slate-500 leading-relaxed">
                الدخول إلى واتساب وكتابة الرسالة للعميل تلقائياً
              </div>
            </div>
            <input
              type="checkbox"
              checked={accessibilitySettings.accessibilityEnabled}
              onChange={(e) => updateAcc({ accessibilityEnabled: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
            />
          </label>

          {/* 2. Auto Wake & Unlock Screen */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-2 cursor-pointer hover:border-emerald-300">
            <div className="space-y-0.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <LockOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>إيقاظ وفتح قفل الشاشة</span>
              </div>
              <div className="text-[10px] text-slate-500 leading-relaxed">
                تشغيل الشاشة وإبقائها نشطة عند حلول موعد الإرسال
              </div>
            </div>
            <input
              type="checkbox"
              checked={accessibilitySettings.wakeAndUnlockScreen}
              onChange={(e) => updateAcc({ wakeAndUnlockScreen: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-amber-600 shrink-0"
            />
          </label>

          {/* 3. Auto-Click WhatsApp Send Button */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-2 cursor-pointer hover:border-emerald-300">
            <div className="space-y-0.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Send className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>الضغط تلقائياً على إرسال</span>
              </div>
              <div className="text-[10px] text-slate-500 leading-relaxed">
                الضغط فوق زر إرسال واتساب تلقائياً بعد كتابة الرسالة
              </div>
            </div>
            <input
              type="checkbox"
              checked={accessibilitySettings.whatsappAutoClickSend}
              onChange={(e) => updateAcc({ whatsappAutoClickSend: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-sky-600 shrink-0"
            />
          </label>

          {/* 4. Auto Save Delivery Reports */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-2 cursor-pointer hover:border-emerald-300">
            <div className="space-y-0.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span>حفظ تقارير الإرسال</span>
              </div>
              <div className="text-[10px] text-slate-500 leading-relaxed">
                توثيق كل رسالة وتوقيتها وحالتها وتصديرها Excel
              </div>
            </div>
            <input
              type="checkbox"
              checked={accessibilitySettings.saveDeliveryReports}
              onChange={(e) => updateAcc({ saveDeliveryReports: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-indigo-600 shrink-0"
            />
          </label>

          {(isPhoneDevice() || Boolean(nativeSmsBridge)) && (
            <label className="p-3 rounded-xl border border-sky-200 bg-sky-50/60 flex items-start justify-between gap-2 cursor-pointer hover:border-sky-400 sm:col-span-2">
              <div className="space-y-0.5">
                <div className="font-bold text-sky-950 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                  <span>تحويل SMS لواتساب بالخلفية عند غياب شريحة الهاتف (مغلق افتراضياً للفصل التام)</span>
                </div>
                <div className="text-[10px] text-sky-900/90 leading-relaxed">
                  يبقى مغلقاً افتراضياً لإبقاء رسائل SMS الشريحة منفصلة تماماً عن رسائل واتساب؛ في تطبيق الهاتف تُرسل SMS عبر الشريحة مباشرة.
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(accessibilitySettings.smsFallbackToBackgroundWa)}
                onChange={(e) => updateAcc({ smsFallbackToBackgroundWa: e.target.checked })}
                className="w-4 h-4 mt-0.5 accent-sky-600 shrink-0"
              />
            </label>
          )}
        </div>

        {/* Lock-Screen PIN Prompt & Hands-Free Unlock Configuration */}
        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
              <div>
                <div className="font-bold text-amber-950">
                  التعامل مع قفل الشاشة وطلب الرمز (PIN) تلقائياً
                </div>
                <div className="text-[10.5px] text-amber-900/90">
                  عند قفل الشاشة: يوقظ الهاتف ويطلب رمز الشاشة تلقائياً، أو يُدخل الرمز المحفوظ محلياً عبر إمكانية الوصول لفتح القفل والإرسال مباشرة.
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const bridge = getNativeAndroidAccessibilityBridge();
                if (bridge?.requestPinUnlock) {
                  const ok = bridge.requestPinUnlock();
                  setAccNotice(
                    ok
                      ? 'تم تفعيل إيقاظ الشاشة وطلب فتح القفل بنجاح ✓'
                      : 'الشاشة مفتوحة حالياً — عند قفلها سيظهر طلب الرمز تلقائياً وقت الإرسال.'
                  );
                } else {
                  setAccNotice(
                    'لتفعيل الظهور في «إمكانية الوصول» وطلب رمز القفل تلقائياً على الهاتف، حمّل وثبّت التحديث الجديد من تطبيق تحصيل الديون (AMH-Debt-Collector.apk v2.9.9) من قسم المزامنة وتحميل APK.'
                  );
                }
              }}
              className="px-2.5 py-1.5 text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
            >
              <LockOpen className="w-3.5 h-3.5" />
              <span>اختبار إيقاظ وطلب الرمز</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-amber-200 cursor-pointer">
              <span className="text-[11px] font-bold text-slate-800">
                طلب رمز الشاشة تلقائياً لو كانت الشاشة مقفلة
              </span>
              <input
                type="checkbox"
                checked={accessibilitySettings.requestPinWhenLocked ?? true}
                onChange={(e) => updateAcc({ requestPinWhenLocked: e.target.checked })}
                className="w-4 h-4 accent-amber-600 shrink-0"
              />
            </label>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  dir="ltr"
                  value={accessibilitySettings.screenUnlockPin || ''}
                  onChange={(e) =>
                    updateAcc({
                      screenUnlockPin: e.target.value.replace(/\D/g, '').slice(0, 12),
                    })
                  }
                  placeholder="رمز PIN اختياري لفتح القفل تلقائياً (يُحفظ محلياً فقط)"
                  className="w-full px-3 py-2 pl-9 text-xs font-mono-num bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  title={showPin ? 'إخفاء الرمز' : 'إظهار الرمز'}
                  className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                >
                  {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              {accessibilitySettings.screenUnlockPin && (
                <button
                  type="button"
                  onClick={() => updateAcc({ screenUnlockPin: '' })}
                  className="px-2 py-2 text-[11px] font-bold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap"
                >
                  مسح
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Default Approval Mode Toggle (With Approval vs Without Approval) + Quick Report Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold text-slate-700">وضع الإرسال الافتراضي:</span>
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 overflow-hidden">
              <button
                type="button"
                onClick={() => updateAcc({ defaultApprovalMode: 'auto' })}
                className={`px-3 py-1 text-[11px] font-bold transition-colors ${
                  accessibilitySettings.defaultApprovalMode === 'auto'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                تلقائي بدون موافقة ✓
              </button>
              <button
                type="button"
                onClick={() => updateAcc({ defaultApprovalMode: 'ask' })}
                className={`px-3 py-1 text-[11px] font-bold transition-colors ${
                  accessibilitySettings.defaultApprovalMode === 'ask'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                بموافقة قبل الإرسال
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('sent')}
              className="px-2.5 py-1 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg inline-flex items-center gap-1"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>تقارير الإرسال ({logs.length})</span>
            </button>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => exportAutoTextReportsCsv(logs)}
                className="px-2.5 py-1 text-[11px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير التقرير Excel</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Ask Before Sending Confirmation Banner (AutoText.apk feature) */}
      {pendingConfirmTask && (
        <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CalendarClock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-amber-950">
                  حان موعد مهمة AutoText: «{pendingConfirmTask.title}»
                </div>
                <div className="text-xs text-amber-900 mt-0.5">
                  المستلمون: {pendingConfirmTask.recipients.length} · القناة:{' '}
                  {AUTOTEXT_CHANNEL_LABELS[pendingConfirmTask.channel]} · هل تريد بدء الإرسال الآن؟
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onConfirmPendingTask('run')}
                className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>نعم، إرسال الآن</span>
              </button>
              <button
                type="button"
                onClick={() => onConfirmPendingTask('snooze15')}
                className="px-3 py-2 text-xs font-semibold bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100"
              >
                تأجيل 15 دقيقة
              </button>
              <button
                type="button"
                onClick={() => onConfirmPendingTask('skip')}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                تخطي
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Active AutoText Execution Console */}
      {activeRunner && activeCurrentRecipient && (
        <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 border border-emerald-500/50 shadow-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
              <span className="font-display text-sm font-bold">
                جارٍ تشغيل: {activeRunner.taskTitle}
              </span>
              <span className="text-xs text-emerald-300 font-mono-num">
                ({activeRunner.index + 1} / {activeRunner.recipients.length})
              </span>
            </div>
            <div className="text-xs font-mono-num bg-white/10 px-2.5 py-1 rounded-lg">
              {activeRunner.paused
                ? 'متوقف مؤقتاً ⏸'
                : `الإرسال التالي خلال: ${activeRunner.countdown} ث`}
            </div>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    ((activeRunner.index + 1) / Math.max(1, activeRunner.recipients.length)) * 100
                  )
                )}%`,
              }}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-white/10 rounded-xl p-3 space-y-1">
              <div className="text-[11px] text-slate-300">المستلم الحالي:</div>
              <div className="font-bold text-sm text-white">{activeCurrentRecipient.name}</div>
              <div className="font-mono-num text-emerald-300" dir="ltr">
                {activeCurrentRecipient.phone || 'بدون رقم'}
              </div>
              <div className="text-[11px] text-slate-300 pt-1">
                {AUTOTEXT_CHANNEL_LABELS[activeRunner.channel]} ·{' '}
                {AUTOTEXT_SIM_LABELS[activeRunner.simSlot]}
              </div>
            </div>
            <div className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="text-[11px] text-slate-300 mb-1">معاينة النص المُرسل:</div>
              <div className="whitespace-pre-line text-[11px] text-slate-100 max-h-24 overflow-y-auto leading-relaxed">
                {activePreviewText}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onRunnerControl('send_now')}
              className="px-3.5 py-2 text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>إرسال الحالي الآن</span>
            </button>
            <button
              type="button"
              onClick={() => onRunnerControl(activeRunner.paused ? 'resume' : 'pause')}
              className="px-3.5 py-2 text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg inline-flex items-center gap-1.5"
            >
              {activeRunner.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{activeRunner.paused ? 'استئناف' : 'إيقاف مؤقت'}</span>
            </button>
            <button
              type="button"
              onClick={() => onRunnerControl('skip')}
              className="px-3 py-2 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg inline-flex items-center gap-1.5"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>تخطي</span>
            </button>
            <button
              type="button"
              onClick={() => onRunnerControl('stop')}
              className="px-3 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg inline-flex items-center gap-1.5 mr-auto"
            >
              <Square className="w-3.5 h-3.5" />
              <span>إيقاف الكل</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Independent SIM SMS Execution Console (100% Separate from WhatsApp Runner!) */}
      {activeSmsRunner && activeSmsCurrentRecipient && (
        <div className="bg-sky-950 text-white rounded-2xl p-4 sm:p-5 border border-sky-400/60 shadow-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400 animate-pulse" />
              <Smartphone className="w-4 h-4 text-sky-300" />
              <span className="font-display text-sm font-bold">
                إرسال SMS عبر شريحة الهاتف: {activeSmsRunner.taskTitle}
              </span>
              <span className="text-xs text-sky-300 font-mono-num">
                ({activeSmsRunner.index + 1} / {activeSmsRunner.recipients.length})
              </span>
            </div>
            <div className="text-xs font-mono-num bg-white/10 px-2.5 py-1 rounded-lg">
              {activeSmsRunner.paused
                ? 'متوقف مؤقتاً ⏸'
                : `الرسالة التالية خلال: ${activeSmsRunner.countdown} ث`}
            </div>
          </div>

          <div className="w-full h-2 bg-sky-900 rounded-full overflow-hidden">
            <div
              className="h-full bg-sky-400 transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    ((activeSmsRunner.index + 1) / Math.max(1, activeSmsRunner.recipients.length)) *
                      100
                  )
                )}%`,
              }}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-white/10 rounded-xl p-3 space-y-1">
              <div className="text-[11px] text-sky-200">المستلم الحالي (SMS شريحة):</div>
              <div className="font-bold text-sm text-white">{activeSmsCurrentRecipient.name}</div>
              <div className="font-mono-num text-sky-300" dir="ltr">
                {activeSmsCurrentRecipient.phone || 'بدون رقم'}
              </div>
              <div className="text-[11px] text-sky-200 pt-1">
                رسالة نصية SMS · {AUTOTEXT_SIM_LABELS[activeSmsRunner.simSlot]}
              </div>
            </div>
            <div className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="text-[11px] text-sky-200 mb-1">معاينة النص الصافي (بدون نجوم واتساب):</div>
              <div className="whitespace-pre-line text-[11px] text-sky-50 max-h-24 overflow-y-auto leading-relaxed">
                {activeSmsPreviewText}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onSmsRunnerControl?.('send_now')}
              className="px-3.5 py-2 text-xs font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 rounded-lg inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>إرسال SMS الحالي الآن</span>
            </button>
            <button
              type="button"
              onClick={() => onSmsRunnerControl?.(activeSmsRunner.paused ? 'resume' : 'pause')}
              className="px-3.5 py-2 text-xs font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg inline-flex items-center gap-1.5"
            >
              {activeSmsRunner.paused ? (
                <Play className="w-3.5 h-3.5" />
              ) : (
                <Pause className="w-3.5 h-3.5" />
              )}
              <span>{activeSmsRunner.paused ? 'استئناف' : 'إيقاف مؤقت'}</span>
            </button>
            <button
              type="button"
              onClick={() => onSmsRunnerControl?.('skip')}
              className="px-3 py-2 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg inline-flex items-center gap-1.5"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>تخطي</span>
            </button>
            <button
              type="button"
              onClick={() => onSmsRunnerControl?.('stop')}
              className="px-3 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg inline-flex items-center gap-1.5 mr-auto"
            >
              <Square className="w-3.5 h-3.5" />
              <span>إيقاف SMS</span>
            </button>
          </div>
        </div>
      )}

      {/* Channel Separation Filter Bar (All | Phone SIM SMS Only | WhatsApp Only) */}
      {(subTab === 'pending' || subTab === 'sent') && (
        <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[11px] font-bold text-slate-600 px-1">تصفية القناة:</span>
            <button
              type="button"
              onClick={() => setChannelScopeFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                channelScopeFilter === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              الكل
            </button>
            <button
              type="button"
              onClick={() => setChannelScopeFilter('sms')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                channelScopeFilter === 'sms'
                  ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B]'
                  : 'bg-sky-50 text-sky-900 border border-sky-200 hover:bg-sky-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>SMS الشريحة فقط</span>
            </button>
            <button
              type="button"
              onClick={() => setChannelScopeFilter('whatsapp')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                channelScopeFilter === 'whatsapp'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 text-emerald-900 border border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>واتساب فقط</span>
            </button>
          </div>
          <span className="text-[11px] text-slate-500">
            مهام SMS الشريحة تعمل بمحرك مستقل تماماً عن واتساب
          </span>
        </div>
      )}

      {/* SUB-TAB 1: PENDING / SCHEDULED TASKS */}
      {subTab === 'pending' && (
        <div className="space-y-3">
          {/* AutoText.apk 1-Tap Quick Launch Strip */}
          <div className="bg-gradient-to-l from-slate-50 to-emerald-50/60 border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
              <Zap className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>حملات AutoText سريعة:</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(isPhoneDevice() || Boolean(nativeSmsBridge)) && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenNewComposer(
                      (dueParties.length > 0 ? dueParties : debtors).map((d) => ({
                        id: d.id,
                        partyId: d.id,
                        name: d.name,
                        phone: d.phone || '',
                      })),
                      DEFAULT_SIM_SMS_DEBT_TEMPLATE,
                      'sms'
                    )
                  }
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>
                    SMS للمستحقين ({dueParties.length > 0 ? dueParties.length : debtors.length})
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onOpenNewComposer(
                    dueParties.map((d) => ({
                      id: d.id,
                      partyId: d.id,
                      name: d.name,
                      phone: d.phone || '',
                    })),
                    DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
                    'whatsapp'
                  )
                }
                disabled={dueParties.length === 0}
                className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
              >
                <MessageCircle className="w-3 h-3" />
                <span>تذكير مستحقي اليوم ({dueParties.length})</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenNewComposer(
                    debtors.map((d) => ({
                      id: d.id,
                      partyId: d.id,
                      name: d.name,
                      phone: d.phone || '',
                    })),
                    DEBT_REMINDER_WITH_AMOUNT_TEMPLATE,
                    'whatsapp'
                  )
                }
                disabled={debtors.length === 0}
                className="px-2.5 py-1.5 text-[11px] font-bold bg-white hover:bg-slate-100 disabled:opacity-45 text-slate-800 border border-slate-300 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Users className="w-3 h-3 text-emerald-700" />
                <span>كل المدينين ({debtors.length})</span>
              </button>
            </div>
          </div>
          {pendingTasks.length === 0 ? (
            <div className="bg-white border-2 border-dashed border-slate-200 rounded-2xl p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
                <CalendarClock className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  لا توجد رسائل AutoText مجدولة قيد الانتظار حالياً
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  اضغط على الزر أدناه لجدولة رسالة تذكير لعميل واحد أو لجميع العملاء بتاريخ ووقت محدد وتكرار يومي/أسبوعي/شهري تماماً مثل AutoText.apk
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenNewComposer()}
                  className="px-4 py-2.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>جدولة رسالة AutoText جديدة</span>
                </button>
                {debtors.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenNewComposer(
                        debtors.map((d) => ({
                          id: d.id,
                          partyId: d.id,
                          name: d.name,
                          phone: d.phone || '',
                        }))
                      )
                    }
                    className="px-4 py-2.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-xl inline-flex items-center gap-1.5"
                  >
                    <Users className="w-4 h-4" />
                    <span>جدولة لجميع المدينين ({debtors.length})</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {pendingTasks.map((task) => {
                const invalidPhonesCount = task.recipients.filter(
                  (r) => !isValidAutoTextPhone(r.phone, countryCode)
                ).length;
                const repeatLabel =
                  task.repeatMode === 'weekly_days'
                    ? `أيام الأسبوع: ${ARABIC_WEEKDAYS.filter((d) =>
                        task.repeatWeekDays.includes(d.day)
                      )
                        .map((d) => d.short)
                        .join('، ')}`
                    : task.repeatMode === 'monthly_days'
                    ? `أيام الشهر: ${(task.repeatMonthDays || [1]).join('، ')}`
                    : task.repeatMode === 'custom_days'
                    ? `كل ${task.repeatEveryDays} أيام`
                    : AUTOTEXT_REPEAT_LABELS[task.repeatMode];

                const smsMeta =
                  task.channel === 'sms' || task.channel === 'both'
                    ? computeSmsSegmentStats(stripWhatsAppFormattingForSms(task.messageTemplate))
                    : null;

                return (
                  <div
                    key={task.id}
                    className={`bg-white rounded-2xl border-2 p-4 space-y-3 transition-all ${
                      task.enabled
                        ? 'border-slate-200 hover:border-emerald-300 shadow-2xs'
                        : 'border-slate-200 opacity-70 bg-slate-50/70'
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ChannelBadge channel={task.channel} />
                          {(task.channel === 'sms' || task.channel === 'both') && (
                            <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[10px] font-bold text-sky-900">
                              {AUTOTEXT_SIM_LABELS[task.simSlot || 'default']}
                            </span>
                          )}
                          {smsMeta && (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-mono-num font-bold text-slate-700">
                              {smsMeta.chars} حرف · {smsMeta.segments} SMS
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-900">
                            <Repeat className="w-3 h-3" />
                            <span>{repeatLabel}</span>
                          </span>
                          {(task.sentCount > 0 || task.failedCount > 0) && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-mono-num font-bold text-emerald-800">
                              تم {task.sentCount}
                              {task.failedCount > 0 ? ` · فشل ${task.failedCount}` : ''}
                            </span>
                          )}
                        </div>
                        <h3 className="font-display text-sm font-bold text-slate-900 mt-2 truncate">
                          {task.title}
                        </h3>
                      </div>

                      {/* AutoText.apk On/Off Toggle */}
                      <button
                        type="button"
                        onClick={() => onToggleTaskEnabled(task.id)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          task.enabled ? 'bg-emerald-600' : 'bg-slate-300'
                        }`}
                        title={task.enabled ? 'إيقاف المهمة مؤقتاً' : 'تفعيل المهمة'}
                        aria-label="تفعيل أو إيقاف المهمة"
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            task.enabled ? '-translate-x-1' : '-translate-x-6'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Schedule Countdown & Recipients */}
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs">
                      <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                        <Clock className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                        <span className="font-mono-num" dir="ltr">
                          {formatHumanDateTime(task.scheduledAt)}
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                          task.enabled
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {task.enabled ? formatCountdownUntil(task.scheduledAt, nowMs) : 'متوقفة'}
                      </span>
                    </div>

                    {/* Recipients Preview */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700">
                          المستلمون ({task.recipients.length}):
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          {task.askBeforeSending ? (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
                              بموافقة قبل الإرسال
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">
                              تلقائي بدون موافقة
                            </span>
                          )}
                          {(task.useAccessibilityAutoSend ??
                            accessibilitySettings.accessibilityEnabled) && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 font-semibold">
                              إمكانية الوصول
                            </span>
                          )}
                          {(task.wakeAndUnlockScreen ??
                            accessibilitySettings.wakeAndUnlockScreen) && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                              فتح الشاشة
                            </span>
                          )}
                          {task.useLiveBalance && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-semibold">
                              رصيد حي بكل العملات
                            </span>
                          )}
                          <span className="text-slate-500">فاصل {task.delaySec}ث</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {task.recipients.slice(0, 5).map((r) => (
                          <span
                            key={r.id}
                            className={`px-2 py-0.5 rounded-md text-[11px] border ${
                              isValidAutoTextPhone(r.phone, countryCode)
                                ? 'bg-slate-100 border-slate-200 text-slate-800'
                                : 'bg-red-50 border-red-200 text-red-700'
                            }`}
                          >
                            {r.name}
                          </span>
                        ))}
                        {task.recipients.length > 5 && (
                          <span className="px-2 py-0.5 rounded-md text-[11px] bg-sky-50 border border-sky-200 text-sky-800 font-bold">
                            +{task.recipients.length - 5} آخرين
                          </span>
                        )}
                      </div>
                      {invalidPhonesCount > 0 && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            تنبيه: {invalidPhonesCount} مستلم بدون رقم هاتف صالح (سيُحفظون في تبويب «فشل» لإضافة الرقم لاحقاً)
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Message Snippet */}
                    <div className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-200/70 text-[11px] text-slate-700 whitespace-pre-line line-clamp-3 leading-relaxed">
                      {task.messageTemplate}
                    </div>

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={
                          Boolean(activeRunner) ||
                          (task.channel === 'sms' && !isPhoneDevice() && !nativeSmsBridge)
                        }
                        onClick={() => onRunTaskNow(task)}
                        title={
                          task.channel === 'sms' && !isPhoneDevice() && !nativeSmsBridge
                            ? 'إرسال رسائل SMS متاح عبر الهاتف فقط'
                            : 'إرسال الآن'
                        }
                        className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>
                          {task.channel === 'sms' && !isPhoneDevice() && !nativeSmsBridge
                            ? 'SMS عبر الهاتف فقط'
                            : 'إرسال الآن'}
                        </span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onEditTask(task)}
                          className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateTask(task)}
                          title="نسخ المهمة"
                          className="p-1.5 bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 rounded-lg"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTask(task.id)}
                          title="حذف المهمة"
                          className="p-1.5 bg-white border border-red-200 text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* SUB-TAB 2: DELIVERY REPORTS & SENT HISTORY (تقارير الإرسال الكاملة) */}
      {subTab === 'sent' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden space-y-0">
          {/* Delivery Report Summary Strip */}
          <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  تقارير الإرسال المحفوظة (AutoText Delivery Reports)
                </h3>
                <p className="text-[11px] text-slate-500">
                  سجل كامل لكل رسالة تم إرسالها أو محاولتها مع توقيتها الدقيق وحالة إمكانية الوصول ووضع الموافقة
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {logs.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => exportAutoTextReportsCsv(reportLogs.length ? reportLogs : logs)}
                      className="px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير CSV / Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-3 py-1.5 text-xs font-bold bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>طباعة التقرير</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onClearLogs('sent')}
                      className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>مسح المرسلة</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                <div className="text-[10px] text-slate-500">إجمالي التقارير</div>
                <div className="font-mono-num text-base font-extrabold text-slate-900">
                  {logs.length}
                </div>
              </div>
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                <div className="text-[10px] text-emerald-700">تم الإرسال بنجاح</div>
                <div className="font-mono-num text-base font-extrabold text-emerald-900">
                  {totalSentCount}
                </div>
              </div>
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl">
                <div className="text-[10px] text-red-700">فشل / تم التخطي</div>
                <div className="font-mono-num text-base font-extrabold text-red-900">
                  {totalFailedCount}
                </div>
              </div>
              <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl">
                <div className="text-[10px] text-sky-700">نسبة نجاح الإرسال</div>
                <div className="font-mono-num text-base font-extrabold text-sky-900">
                  {successRatePct}%
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="بحث في تقارير الإرسال بالاسم أو الرقم أو المهمة أو النص..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    ['all', `الكل (${logs.length})`],
                    ['sent', `تم الإرسال (${totalSentCount})`],
                    ['failed', `فشل (${logs.filter((l) => l.status === 'failed').length})`],
                    ['skipped', `تخطي (${logs.filter((l) => l.status === 'skipped').length})`],
                  ] as const
                ).map(([st, lbl]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReportStatusFilter(st)}
                    className={`px-2.5 py-1.5 text-[11px] font-bold rounded-lg border ${
                      reportStatusFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {reportLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              لا توجد تقارير إرسال مطابقة للبحث أو التصفية الحالية.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {reportLogs.map((entry) => (
                <div key={entry.id} className="p-3.5 hover:bg-slate-50/70 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {entry.status === 'sent' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                      <span className="text-xs font-bold text-slate-900">
                        {entry.recipientName}
                      </span>
                      <span className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                        {entry.phone}
                      </span>
                      <ChannelBadge channel={entry.channel} />
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          entry.approvalMode === 'approved'
                            ? 'bg-amber-100 text-amber-900'
                            : entry.approvalMode === 'manual_immediate'
                            ? 'bg-sky-100 text-sky-900'
                            : 'bg-emerald-100 text-emerald-900'
                        }`}
                      >
                        {entry.approvalMode === 'approved'
                          ? 'بموافقة'
                          : entry.approvalMode === 'manual_immediate'
                          ? 'إرسال فوري'
                          : 'تلقائي بدون موافقة'}
                      </span>
                      {entry.accessibilityUsed && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                          إمكانية الوصول
                        </span>
                      )}
                      {entry.screenUnlocked && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          فتح الشاشة
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-[11px] text-slate-400" dir="ltr">
                        {entry.timestamp}
                      </span>
                      {(entry.channel !== 'sms' || isPhoneDevice() || Boolean(nativeSmsBridge)) && (
                        <button
                          type="button"
                          onClick={() => void onResendLogEntry(entry)}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md hover:bg-emerald-100 inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>إعادة إرسال</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 whitespace-pre-line bg-slate-50 border border-slate-200/70 rounded-lg p-2.5 leading-relaxed">
                    {entry.message}
                  </div>
                  <div className="text-[10px] font-semibold flex flex-wrap items-center gap-2">
                    <span className={entry.status === 'sent' ? 'text-emerald-700' : 'text-red-700'}>
                      {entry.deliveryMethod || entry.reason || 'تم التسجيل'}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600">المهمة: {entry.taskTitle}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: FAILED / MISSING PHONE */}
      {subTab === 'failed' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-800">
              الرسائل التي فشل إرسالها أو تحتاج رقم هاتف ({failedLogs.length})
            </div>
            {failedLogs.length > 0 && (
              <button
                type="button"
                onClick={() => onClearLogs('failed')}
                className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
              >
                مسح القائمة
              </button>
            )}
          </div>

          {failedLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-emerald-700 font-medium">
              ممتاز! لا توجد أي رسائل فاشلة حالياً ✓
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {failedLogs.map((entry) => {
                const isFixing = fixingLogId === entry.id;
                return (
                  <div key={entry.id} className="p-4 space-y-2.5 bg-red-50/20">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                          <span className="text-xs font-bold text-slate-900">
                            {entry.recipientName}
                          </span>
                          <span className="font-mono-num text-[11px] text-red-700" dir="ltr">
                            {entry.phone || 'بدون رقم'}
                          </span>
                        </div>
                        <div className="text-[11px] text-red-700 mt-0.5">
                          السبب: {entry.reason || 'تعذر الإرسال'} · {entry.timestamp}
                        </div>
                      </div>

                      {!isFixing && (
                        <button
                          type="button"
                          onClick={() => {
                            setFixingLogId(entry.id);
                            setFixPhoneInput(
                              entry.phone && entry.phone !== 'بدون رقم'
                                ? entry.phone
                                : getDefaultPhonePrefix(countryCode)
                            );
                          }}
                          className="px-3 py-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          <span>إضافة/تعديل الرقم وإعادة الإرسال</span>
                        </button>
                      )}
                    </div>

                    {isFixing && (
                      <div className="flex flex-wrap items-center gap-2 bg-white p-2.5 border border-sky-200 rounded-xl">
                        <input
                          type="text"
                          dir="ltr"
                          value={fixPhoneInput}
                          onChange={(e) => setFixPhoneInput(e.target.value)}
                          placeholder="+967 77 XXX XXXX"
                          className="flex-1 min-w-[160px] px-3 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg"
                        />
                        <ContactPickerButton
                          compact
                          countryCode={countryCode}
                          parties={allParties}
                          onSelect={(picked) => {
                            if (picked[0]?.phone) setFixPhoneInput(picked[0].phone);
                          }}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const cleaned = cleanPhoneForSave(fixPhoneInput, countryCode);
                            if (!cleaned) return;
                            await onResendLogEntry(entry, cleaned);
                            setFixingLogId(null);
                          }}
                          className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                        >
                          حفظ وإرسال الآن
                        </button>
                        <button
                          type="button"
                          onClick={() => setFixingLogId(null)}
                          className="px-2.5 py-1.5 text-xs bg-slate-100 text-slate-700 rounded-lg"
                        >
                          إلغاء
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: TEMPLATES LIBRARY */}
      {subTab === 'templates' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                مكتبة قوالب AutoText الجاهزة والمخصصة
              </h3>
              <p className="text-[11px] text-slate-500">
                انقر على أي قالب لاستخدامه مباشرة في جدولة AutoText مع تبديل تلقائي لاسم العميل ورصيده بكل العملات بدون خلط
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleOpenTemplateForm()}
              className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إنشاء قالب جديد</span>
            </button>
          </div>

          {tplFormOpen && (
            <form
              onSubmit={handleSubmitTemplate}
              className="bg-white border-2 border-sky-300 rounded-2xl p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {editingTplId ? 'تعديل القالب المخصص' : 'إنشاء قالب AutoText جديد'}
                </span>
                <button
                  type="button"
                  onClick={() => setTplFormOpen(false)}
                  className="p-1 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="اسم القالب (مثال: تذكير نهاية الشهر)"
                  className="sm:col-span-2 w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
                <select
                  value={tplCategory}
                  onChange={(e) =>
                    setTplCategory(e.target.value as AutoTextTemplate['category'])
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {(Object.keys(TEMPLATE_CATEGORY_LABELS) as AutoTextTemplate['category'][]).map(
                    (cat) => (
                      <option key={cat} value={cat}>
                        {TEMPLATE_CATEGORY_LABELS[cat]}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AUTOTEXT_VARIABLE_CHIPS.map((chip) => (
                  <button
                    key={chip.token}
                    type="button"
                    onClick={() => setTplBody((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${chip.token}`)}
                    className="px-2 py-1 text-[10px] font-semibold bg-sky-50 text-sky-900 border border-sky-200 rounded-md hover:bg-sky-100"
                  >
                    + {chip.label}
                  </button>
                ))}
              </div>
              <textarea
                rows={5}
                required
                data-enter-newline="true"
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg leading-relaxed"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTplFormOpen(false)}
                  className="px-3.5 py-2 bg-slate-100 text-slate-700 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800"
                >
                  حفظ القالب
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {allTemplates.map((tpl) => (
              <div
                key={tpl.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-bold text-xs text-slate-900">
                      <FileText className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                      <span>{tpl.name}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold border border-emerald-200">
                        {TEMPLATE_CATEGORY_LABELS[tpl.category || 'custom']}
                      </span>
                      {tpl.builtIn ? (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                          جاهز
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-semibold">
                          مخصص
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 whitespace-pre-line bg-slate-50 border border-slate-200/70 rounded-xl p-2.5 leading-relaxed">
                    {tpl.body}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => onOpenNewComposer(undefined, tpl.body)}
                    className="px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1"
                  >
                    <Send className="w-3 h-3" />
                    <span>استخدام في جدولة AutoText</span>
                  </button>
                  {!tpl.builtIn && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenTemplateForm(tpl)}
                        className="p-1.5 text-slate-600 hover:text-sky-700 border border-slate-200 rounded-lg"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteCustomTemplate(tpl.id)}
                        className="p-1.5 text-red-600 hover:bg-red-50 border border-red-200 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* FULL AUTOTEXT.APK TASK COMPOSER MODAL */}
      {composerOpen && (
        <AutoTextTaskComposerModal
          allParties={allParties}
          debtors={debtors}
          dueParties={dueParties}
          invoices={invoices}
          vouchers={vouchers}
          settings={settings}
          accessibilitySettings={accessibilitySettings}
          allTemplates={allTemplates}
          getPartySummaries={getPartySummaries}
          initialRecipients={composerInitialRecipients}
          initialTemplate={composerTemplatePrefill}
          initialChannel={composerChannelPrefill}
          editingTask={editingTask}
          onClose={onCloseComposer}
          onSave={onSaveTask}
          onSaveCustomTemplate={onSaveCustomTemplate}
        />
      )}
    </div>
  );
}

interface ComposerModalProps {
  allParties: Party[];
  debtors: Party[];
  dueParties: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  accessibilitySettings: AutoTextAccessibilitySettings;
  allTemplates: AutoTextTemplate[];
  getPartySummaries: (p: Party) => CurrencyBalanceSummary[];
  initialRecipients: AutoTextRecipient[] | null;
  initialTemplate?: string;
  initialChannel?: AutoTextChannel;
  editingTask: AutoTextTask | null;
  onClose: () => void;
  onSave: (
    taskInput: Omit<AutoTextTask, 'id' | 'createdAt' | 'sentCount' | 'failedCount'>,
    options: { editingId?: string; runImmediately?: boolean }
  ) => void;
  onSaveCustomTemplate?: (tpl: Omit<AutoTextTemplate, 'id' | 'builtIn'>) => void;
}

function AutoTextTaskComposerModal({
  allParties,
  debtors,
  dueParties,
  invoices,
  vouchers,
  settings,
  accessibilitySettings,
  allTemplates,
  getPartySummaries,
  initialRecipients,
  initialTemplate,
  initialChannel,
  editingTask,
  onClose,
  onSave,
  onSaveCustomTemplate,
}: ComposerModalProps) {
  const countryCode = settings.whatsappCountryCode || '967';

  const defaultFutureTime = useMemo(() => {
    const d = new Date(Date.now() + 5 * 60 * 1000);
    return formatLocalDateTimeInput(d);
  }, []);

  const [title, setTitle] = useState(
    editingTask?.title ||
      (initialRecipients && initialRecipients.length === 1
        ? `${initialChannel === 'sms' ? 'تذكير SMS شريحة' : 'تذكير AutoText'} — ${initialRecipients[0].name}`
        : initialChannel === 'sms'
        ? 'حملة رسائل SMS مجدولة عبر شريحة الهاتف'
        : 'حملة تذكير تحصيل الديون AutoText')
  );
  const canUseSmsOnDevice = isPhoneDevice() || Boolean(getNativeAndroidSmsBridge());
  const resolvedInitialChannel: AutoTextChannel = (() => {
    const candidate =
      editingTask?.channel || initialChannel || accessibilitySettings.preferredWhatsAppApp || 'whatsapp';
    if (!canUseSmsOnDevice && candidate === 'sms') return 'whatsapp';
    if (!canUseSmsOnDevice && candidate === 'both') return 'whatsapp';
    return candidate;
  })();
  const [channel, setChannel] = useState<AutoTextChannel>(resolvedInitialChannel);
  const [simSlot, setSimSlot] = useState<AutoTextSimSlot>(editingTask?.simSlot || 'default');
  const [scheduleMode, setScheduleMode] = useState<'scheduled' | 'immediate'>('scheduled');
  const [scheduledAt, setScheduledAt] = useState(editingTask?.scheduledAt || defaultFutureTime);
  const [repeatMode, setRepeatMode] = useState<AutoTextRepeatMode>(
    editingTask?.repeatMode || 'once'
  );
  const [repeatWeekDays, setRepeatWeekDays] = useState<number[]>(
    editingTask?.repeatWeekDays?.length ? editingTask.repeatWeekDays : [6, 1, 3]
  );
  const [repeatMonthDays, setRepeatMonthDays] = useState<number[]>(
    editingTask?.repeatMonthDays?.length ? editingTask.repeatMonthDays : [1, 15]
  );
  const [repeatEveryDays, setRepeatEveryDays] = useState<number>(
    editingTask?.repeatEveryDays || 2
  );
  const [delaySec, setDelaySec] = useState<number>(editingTask?.delaySec || 5);
  const [askBeforeSending, setAskBeforeSending] = useState<boolean>(
    editingTask?.askBeforeSending ?? (accessibilitySettings.defaultApprovalMode === 'ask')
  );
  const [useAccessibilityAutoSend, setUseAccessibilityAutoSend] = useState<boolean>(
    editingTask?.useAccessibilityAutoSend ?? accessibilitySettings.accessibilityEnabled
  );
  const [wakeAndUnlockScreen, setWakeAndUnlockScreen] = useState<boolean>(
    editingTask?.wakeAndUnlockScreen ?? accessibilitySettings.wakeAndUnlockScreen
  );
  const [useLiveBalance, setUseLiveBalance] = useState<boolean>(
    editingTask?.useLiveBalance ?? true
  );
  const [messageTemplate, setMessageTemplate] = useState<string>(() => {
    if (editingTask?.messageTemplate) return editingTask.messageTemplate;
    if (initialTemplate && !isLegacyNoAmountDebtTemplate(initialTemplate)) {
      return initialTemplate;
    }
    if (
      settings.whatsappDebtReminderTemplate &&
      !isLegacyNoAmountDebtTemplate(settings.whatsappDebtReminderTemplate)
    ) {
      return settings.whatsappDebtReminderTemplate;
    }
    return BUILTIN_AUTOTEXT_TEMPLATES[0].body;
  });

  // Recipients selection state
  const [recipients, setRecipients] = useState<AutoTextRecipient[]>(() => {
    if (editingTask?.recipients?.length) return editingTask.recipients;
    if (initialRecipients && initialRecipients.length > 0) return initialRecipients;
    return [];
  });
  const [recipientSearch, setRecipientSearch] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState(() => getDefaultPhonePrefix(countryCode));
  const [formError, setFormError] = useState<string | null>(null);
  const [quickSaveTplOpen, setQuickSaveTplOpen] = useState(false);
  const [quickTplName, setQuickTplName] = useState('');
  const [quickTplCategory, setQuickTplCategory] =
    useState<AutoTextTemplate['category']>('debt');
  const [quickTplSavedNotice, setQuickTplSavedNotice] = useState<string | null>(null);

  const selectedPartyIds = useMemo(
    () => new Set(recipients.map((r) => r.partyId).filter(Boolean) as string[]),
    [recipients]
  );

  const filteredParties = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    return allParties.filter((p) => {
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) || (p.phone || '').toLowerCase().includes(q)
      );
    });
  }, [allParties, recipientSearch]);

  const togglePartyRecipient = (party: Party) => {
    if (selectedPartyIds.has(party.id)) {
      setRecipients((prev) => prev.filter((r) => r.partyId !== party.id));
    } else {
      setRecipients((prev) => [
        ...prev,
        {
          id: party.id,
          partyId: party.id,
          name: party.name,
          phone: party.phone || '',
        },
      ]);
    }
  };

  const selectGroup = (list: Party[]) => {
    const manualOnly = recipients.filter((r) => !r.partyId);
    const mapped: AutoTextRecipient[] = list.map((p) => ({
      id: p.id,
      partyId: p.id,
      name: p.name,
      phone: p.phone || '',
    }));
    setRecipients([...mapped, ...manualOnly]);
  };

  const handleAddManualRecipient = () => {
    const cleaned = cleanPhoneForSave(manualPhone, countryCode);
    if (!cleaned) return;
    setRecipients((prev) => [
      ...prev,
      {
        id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: manualName.trim() || cleaned,
        phone: cleaned,
      },
    ]);
    setManualName('');
    setManualPhone(getDefaultPhonePrefix(countryCode));
  };

  const toggleWeekday = (day: number) => {
    setRepeatWeekDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const toggleMonthDay = (day: number) => {
    setRepeatMonthDays((prev) =>
      prev.includes(day)
        ? prev.filter((d) => d !== day)
        : [...prev, day].sort((a, b) => a - b)
    );
  };

  const applyTimePreset = (
    preset: '5m' | '1h' | 'today4pm' | 'tomorrow9am' | 'daily9am' | 'every2days' | 'weekly9am'
  ) => {
    const now = new Date();
    if (preset === '5m') {
      now.setMinutes(now.getMinutes() + 5);
    } else if (preset === '1h') {
      now.setHours(now.getHours() + 1);
    } else if (preset === 'today4pm') {
      now.setHours(16, 0, 0, 0);
      if (now.getTime() <= Date.now()) now.setDate(now.getDate() + 1);
    } else if (preset === 'tomorrow9am') {
      now.setDate(now.getDate() + 1);
      now.setHours(9, 0, 0, 0);
    } else if (preset === 'daily9am') {
      now.setHours(9, 0, 0, 0);
      if (now.getTime() <= Date.now()) now.setDate(now.getDate() + 1);
      setRepeatMode('daily');
    } else if (preset === 'every2days') {
      now.setHours(9, 0, 0, 0);
      if (now.getTime() <= Date.now()) now.setDate(now.getDate() + 1);
      setRepeatMode('custom_days');
      setRepeatEveryDays(2);
    } else if (preset === 'weekly9am') {
      now.setHours(9, 0, 0, 0);
      if (now.getTime() <= Date.now()) now.setDate(now.getDate() + 1);
      setRepeatMode('weekly');
    }
    setScheduledAt(formatLocalDateTimeInput(now));
    setScheduleMode('scheduled');
  };

  const previewRecipient = recipients[0] || null;
  const previewParty = previewRecipient?.partyId
    ? allParties.find((p) => p.id === previewRecipient.partyId) || null
    : allParties[0] || null;

  const livePreview = useMemo(() => {
    return renderUnmixedAutoTextMessage(
      messageTemplate,
      {
        name: previewRecipient?.name || previewParty?.name || 'أحمد محمد',
        party: previewParty,
        summaries: previewParty ? getPartySummaries(previewParty) : [],
        invoices,
        vouchers,
      },
      settings,
      { forSms: channel === 'sms' }
    );
  }, [
    messageTemplate,
    previewRecipient,
    previewParty,
    getPartySummaries,
    settings,
    invoices,
    vouchers,
    channel,
  ]);

  const liveSmsStats = useMemo(
    () => computeSmsSegmentStats(stripWhatsAppFormattingForSms(livePreview)),
    [livePreview]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (recipients.length === 0) {
      setFormError('يرجى اختيار عميل واحد على الأقل أو إضافة رقم هاتف للمستلمين.');
      return;
    }
    if (!messageTemplate.trim() && channel !== 'call_reminder') {
      setFormError('يرجى كتابة نص الرسالة قبل الحفظ.');
      return;
    }
    setFormError(null);

    const runNow = scheduleMode === 'immediate';
    onSave(
      {
        title:
          title.trim() ||
          (recipients.length === 1
            ? `تذكير ${recipients[0].name}`
            : `رسالة مجدولة (${recipients.length} عميل)`),
        channel,
        simSlot,
        messageTemplate: messageTemplate.trim(),
        recipients,
        scheduledAt: runNow ? formatLocalDateTimeInput(new Date()) : scheduledAt,
        repeatMode: runNow && repeatMode === 'once' ? 'once' : repeatMode,
        repeatWeekDays,
        repeatMonthDays,
        repeatEveryDays,
        delaySec,
        askBeforeSending: runNow ? false : askBeforeSending,
        useAccessibilityAutoSend,
        wakeAndUnlockScreen,
        useLiveBalance,
        enabled: true,
        status: 'pending',
      },
      {
        editingId: editingTask?.id,
        runImmediately: runNow,
      }
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-1 sm:p-2.5 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-[98vw] xl:max-w-[1380px] max-h-[96dvh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-emerald-200 bg-gradient-to-l from-emerald-50 to-sky-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                {editingTask ? 'تعديل مهمة AutoText المجدولة' : 'جدولة رسالة AutoText جديدة'}
              </h3>
              <p className="text-[11px] text-slate-600">
                اختر المستلمين، القناة، التوقيت والتكرار — تماماً مثل AutoText.apk
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs">
          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Task Title */}
          <div>
            <label className="block font-bold text-slate-800 mb-1">عنوان المهمة (للتنظيم)</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: تذكير الديون الصباحي اليومي"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
          </div>

          {/* 1. Channel & SIM Selection */}
          <div className="space-y-2.5">
            <label className="block font-bold text-slate-800">1. قناة الإرسال والشريحة</label>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {(
                [
                  ...(canUseSmsOnDevice
                    ? [{ id: 'sms', label: 'SMS شريحة الهاتف', icon: MessageSquare }]
                    : []),
                  { id: 'whatsapp', label: 'واتساب', icon: MessageCircle },
                  { id: 'whatsapp_business', label: 'واتساب أعمال', icon: MessageCircle },
                  ...(canUseSmsOnDevice
                    ? [{ id: 'both', label: 'SMS + واتساب', icon: Zap }]
                    : []),
                  { id: 'call_reminder', label: 'تذكير اتصال', icon: PhoneCall },
                ] as Array<{ id: AutoTextChannel; label: string; icon: typeof MessageSquare }>
              ).map((item) => {
                const Icon = item.icon;
                const active = channel === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setChannel(item.id)}
                    className={`p-2.5 rounded-xl border text-center flex flex-col items-center gap-1 transition-all ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs font-bold'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-[11px]">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {(channel === 'sms' || channel === 'both') && (
              <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <span className="text-[11px] font-bold text-slate-700">اختيار شريحة SIM:</span>
                {(['default', 'sim1', 'sim2'] as AutoTextSimSlot[]).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setSimSlot(slot)}
                    className={`px-3 py-1 rounded-lg text-[11px] font-semibold border ${
                      simSlot === slot
                        ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {AUTOTEXT_SIM_LABELS[slot]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 2. Recipients Picker (ALL Customers + Manual Numbers) */}
          <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-bold text-slate-900">
                2. المستلمون ({recipients.length} محدد)
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => selectGroup(allParties)}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                >
                  تحديد كل العملاء ({allParties.length})
                </button>
                {isPhoneDevice() && filteredParties.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const total = filteredParties.length;
                        const size = total <= 2 ? 1 : Math.ceil(total / 3);
                        selectGroup(filteredParties.slice(0, size));
                      }}
                      className="px-2 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-100"
                    >
                      الأولى
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const total = filteredParties.length;
                        const size = Math.ceil(total / 3);
                        const slice = total <= 2 ? filteredParties : filteredParties.slice(size, Math.min(total, size * 2));
                        selectGroup(slice);
                      }}
                      className="px-2 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-100"
                    >
                      الوسط
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const total = filteredParties.length;
                        const size = total <= 2 ? 1 : Math.ceil(total / 3);
                        selectGroup(filteredParties.slice(Math.max(0, total - size)));
                      }}
                      className="px-2 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg hover:bg-emerald-100"
                    >
                      الأخيرة
                    </button>
                  </>
                )}
                <ContactPickerButton
                  compact
                  multiple
                  countryCode={countryCode}
                  parties={allParties}
                  label="من جهات اتصال الهاتف"
                  onSelect={(picked) => {
                    setRecipients((prev) => {
                      const existingPhones = new Set(prev.map((r) => r.phone));
                      const additions: AutoTextRecipient[] = picked
                        .filter((c) => c.phone && !existingPhones.has(c.phone))
                        .map((c, idx) => ({
                          id: `contact_${Date.now()}_${idx}`,
                          name: c.name || c.phone,
                          phone: c.phone,
                        }));
                      return [...prev, ...additions];
                    });
                  }}
                />
                <button
                  type="button"
                  onClick={() => selectGroup(debtors)}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-red-50 text-red-800 border border-red-200 rounded-lg hover:bg-red-100"
                >
                  كل المدينين ({debtors.length})
                </button>
                {dueParties.length > 0 && (
                  <button
                    type="button"
                    onClick={() => selectGroup(dueParties)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded-lg hover:bg-amber-100"
                  >
                    المستحقون اليوم ({dueParties.length})
                  </button>
                )}
                {recipients.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRecipients([])}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-600 rounded-lg hover:bg-slate-100"
                  >
                    إلغاء التحديد
                  </button>
                )}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={recipientSearch}
                onChange={(e) => setRecipientSearch(e.target.value)}
                placeholder="ابحث عن عميل بالاسم أو الرقم من القائمة الكاملة..."
                className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div className="max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
              {filteredParties.map((p) => {
                const checked = selectedPartyIds.has(p.id);
                const sums = getPartySummaries(p).filter((s) => Math.abs(s.closingBalance) > 0.009);
                const validPhone = isValidAutoTextPhone(p.phone, countryCode);
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-sky-50/50 ${
                      checked ? 'bg-emerald-50/60' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePartyRecipient(p)}
                        className="w-4 h-4 accent-emerald-600 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                        <div
                          className={`font-mono-num text-[10px] ${
                            validPhone ? 'text-slate-500' : 'text-red-600 font-semibold'
                          }`}
                          dir="ltr"
                        >
                          {p.phone || 'بدون رقم هاتف'}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-1 shrink-0">
                      {sums.length > 0 ? (
                        sums.map((s) => (
                          <span
                            key={s.currency}
                            className={`px-1.5 py-0.5 rounded font-mono-num text-[10px] font-bold ${
                              s.closingBalance > 0
                                ? 'bg-red-50 text-red-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                            dir="ltr"
                          >
                            {formatMoney(s.closingBalance, s.currency)}
                          </span>
                        ))
                      ) : (
                        <span className="text-[10px] text-slate-400">مسدد</span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Add Manual Phone Number (AutoText.apk style) */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="اسم مستلم يدوي (اختياري)"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                dir="ltr"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="+967 77 XXX XXXX"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 font-mono-num bg-white border border-slate-300 rounded-lg"
              />
              <ContactPickerButton
                compact
                countryCode={countryCode}
                parties={allParties}
                label="جهات الاتصال"
                onSelect={(picked) => {
                  const first = picked[0];
                  if (first) {
                    if (first.phone) setManualPhone(first.phone);
                    if (first.name && !manualName.trim()) setManualName(first.name);
                  }
                }}
              />
              <button
                type="button"
                onClick={handleAddManualRecipient}
                className="px-3 py-1.5 font-bold bg-slate-800 hover:bg-slate-900 text-white rounded-lg inline-flex items-center gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>إضافة رقم يدوي</span>
              </button>
            </div>
          </div>

          {/* 3. Schedule, Repeat & Timing (Exact AutoText.apk) */}
          <div className="space-y-3 bg-sky-50/40 border border-sky-200 rounded-2xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-bold text-slate-900">3. وقت الإرسال والتكرار</label>
              <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setScheduleMode('scheduled')}
                  className={`px-3 py-1 text-[11px] font-bold ${
                    scheduleMode === 'scheduled'
                      ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B]'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  جدولة بتاريخ ووقت
                </button>
                <button
                  type="button"
                  onClick={() => setScheduleMode('immediate')}
                  className={`px-3 py-1 text-[11px] font-bold ${
                    scheduleMode === 'immediate'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  إرسال فوري الآن
                </button>
              </div>
            </div>

            {scheduleMode === 'scheduled' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      تاريخ ووقت الإرسال{' '}
                      {!isPhoneDevice() && (
                        <span className="text-[10px] font-bold text-amber-700">
                          (تعديل الوقت عبر الهاتف فقط)
                        </span>
                      )}
                    </label>
                    <input
                      type="datetime-local"
                      disabled={!isPhoneDevice()}
                      value={scheduledAt}
                      onChange={(e) => {
                        if (isPhoneDevice()) setScheduledAt(e.target.value);
                      }}
                      className="w-full px-3 py-2 font-mono-num bg-white border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      التكرار التلقائي
                    </label>
                    <select
                      value={repeatMode}
                      onChange={(e) => setRepeatMode(e.target.value as AutoTextRepeatMode)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                    >
                      {Object.entries(AUTOTEXT_REPEAT_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      الفاصل بين كل رسالة (حماية من الحظر)
                    </label>
                    <select
                      value={delaySec}
                      onChange={(e) => setDelaySec(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                    >
                      <option value={3}>3 ثوانٍ (سريع)</option>
                      <option value={5}>5 ثوانٍ (متوازن)</option>
                      <option value={8}>8 ثوانٍ (موصى به)</option>
                      <option value={15}>15 ثانية (آمن)</option>
                      <option value={30}>30 ثانية</option>
                      <option value={60}>60 ثانية</option>
                    </select>
                  </div>
                </div>

                {/* Quick Time & Repeat Presets (AutoText.apk style) */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-slate-500">
                    اختيار سريع {!isPhoneDevice() ? '(الوقت عبر الهاتف):' : ':'}
                  </span>
                  <button
                    type="button"
                    disabled={!isPhoneDevice()}
                    onClick={() => isPhoneDevice() && applyTimePreset('5m')}
                    className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    بعد 5 دقائق
                  </button>
                  <button
                    type="button"
                    disabled={!isPhoneDevice()}
                    onClick={() => isPhoneDevice() && applyTimePreset('1h')}
                    className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    بعد ساعة
                  </button>
                  <button
                    type="button"
                    disabled={!isPhoneDevice()}
                    onClick={() => isPhoneDevice() && applyTimePreset('today4pm')}
                    className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    4 عصراً
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isPhoneDevice()) {
                        applyTimePreset('daily9am');
                      } else {
                        setRepeatMode('daily');
                      }
                    }}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md border ${
                      repeatMode === 'daily'
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    كل يوم 9ص
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isPhoneDevice()) {
                        applyTimePreset('every2days');
                      } else {
                        setRepeatMode('custom_days');
                        setRepeatEveryDays(2);
                      }
                    }}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md border ${
                      repeatMode === 'custom_days' && repeatEveryDays === 2
                        ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    كل يومين
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isPhoneDevice()) {
                        applyTimePreset('weekly9am');
                      } else {
                        setRepeatMode('weekly');
                      }
                    }}
                    className={`px-2 py-1 text-[10px] font-bold rounded-md border ${
                      repeatMode === 'weekly'
                        ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    أسبوعياً
                  </button>
                </div>

                {/* Specific Weekdays Picker */}
                {repeatMode === 'weekly_days' && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700">
                      حدد أيام الأسبوع للتكرار التلقائي:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ARABIC_WEEKDAYS.map((wd) => {
                        const active = repeatWeekDays.includes(wd.day);
                        return (
                          <button
                            key={wd.day}
                            type="button"
                            onClick={() => toggleWeekday(wd.day)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border ${
                              active
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            {wd.full}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Specific Days of the Month Picker (1..31) */}
                {repeatMode === 'monthly_days' && (
                  <div className="space-y-2 bg-white border border-sky-200 rounded-xl p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-bold text-slate-800">
                        حدد أيام الشهر للتكرار ({repeatMonthDays.length} يوم محدد):
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setRepeatMonthDays([1])}
                          className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          بداية الشهر (1)
                        </button>
                        <button
                          type="button"
                          onClick={() => setRepeatMonthDays([1, 15])}
                          className="px-2 py-0.5 text-[10px] font-semibold bg-sky-100 text-sky-900 hover:bg-sky-200 rounded"
                        >
                          1 و 15 من الشهر
                        </button>
                        <button
                          type="button"
                          onClick={() => setRepeatMonthDays([1, 10, 20])}
                          className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          1، 10، 20
                        </button>
                        <button
                          type="button"
                          onClick={() => setRepeatMonthDays([28])}
                          className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          نهاية الشهر (28)
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-7 sm:grid-cols-11 gap-1">
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((dayNum) => {
                        const active = repeatMonthDays.includes(dayNum);
                        return (
                          <button
                            key={dayNum}
                            type="button"
                            onClick={() => toggleMonthDay(dayNum)}
                            className={`h-7 rounded-md font-mono-num text-[11px] font-bold border transition-colors ${
                              active
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-sky-50'
                            }`}
                          >
                            {dayNum}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {repeatMode === 'custom_days' && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-700">تكرار كل</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={repeatEveryDays}
                      onChange={(e) => setRepeatEveryDays(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 px-2.5 py-1.5 font-mono-num bg-white border border-slate-300 rounded-lg"
                    />
                    <span className="text-[11px] text-slate-700">يوم</span>
                  </div>
                )}
              </>
            )}

            <div className="space-y-2.5 pt-2 border-t border-sky-200/70">
              {scheduleMode === 'scheduled' && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-800">وضع الموافقة عند حلول الموعد:</span>
                  <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setAskBeforeSending(false)}
                      className={`px-3 py-1 text-[11px] font-bold ${
                        !askBeforeSending
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      إرسال تلقائي بدون موافقة
                    </button>
                    <button
                      type="button"
                      onClick={() => setAskBeforeSending(true)}
                      className={`px-3 py-1 text-[11px] font-bold ${
                        askBeforeSending
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      اسألني للموافقة قبل الإرسال
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={useAccessibilityAutoSend}
                    onChange={(e) => setUseAccessibilityAutoSend(e.target.checked)}
                    className="w-4 h-4 accent-indigo-600"
                  />
                  <span>
                    تفعيل إمكانية الوصول (الدخول للواتساب وكتابة الرسالة والضغط تلقائياً على إرسال)
                  </span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={wakeAndUnlockScreen}
                    onChange={(e) => setWakeAndUnlockScreen(e.target.checked)}
                    className="w-4 h-4 accent-amber-600"
                  />
                  <span>إيقاظ وفتح قفل الشاشة تلقائياً عند حلول الموعد</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={useLiveBalance}
                    onChange={(e) => setUseLiveBalance(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span>تحديث رصيد العميل تلقائياً (بكل العملات بدون خلط) لحظة الإرسال</span>
                </label>
              </div>
            </div>
          </div>

          {/* 4. Message Composer & Live Unmixed Preview */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-bold text-slate-900">4. نص الرسالة والقوالب</label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMessageTemplate(DEBT_REMINDER_WITH_AMOUNT_TEMPLATE)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${
                    messageTemplate.trim() === DEBT_REMINDER_WITH_AMOUNT_TEMPLATE.trim()
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
                  }`}
                >
                  1. مع المبلغ المتبقي (الافتراضي)
                </button>
                <button
                  type="button"
                  onClick={() => setMessageTemplate(DEBT_REMINDER_NO_AMOUNT_TEMPLATE)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${
                    messageTemplate.trim() === DEBT_REMINDER_NO_AMOUNT_TEMPLATE.trim()
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                  }`}
                >
                  2. بدون ذكر المبلغ
                </button>
                <select
                  value=""
                  onChange={(e) => {
                    const found = allTemplates.find((t) => t.id === e.target.value);
                    if (found) setMessageTemplate(found.body);
                  }}
                  className="px-2.5 py-1 text-[11px] bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— اختر من القوالب الجاهزة ({allTemplates.length}) —</option>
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
                      setQuickSaveTplOpen((v) => !v);
                      setQuickTplSavedNotice(null);
                    }}
                    className="px-2.5 py-1 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>حفظ كقالب مجدول جديد</span>
                  </button>
                )}
              </div>
            </div>

            {quickSaveTplOpen && onSaveCustomTemplate && (
              <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={quickTplName}
                  onChange={(e) => setQuickTplName(e.target.value)}
                  placeholder="اسم القالب الجديد (مثال: تذكير شهري معتمد)"
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs bg-white border border-sky-300 rounded-lg"
                />
                <select
                  value={quickTplCategory}
                  onChange={(e) =>
                    setQuickTplCategory(e.target.value as AutoTextTemplate['category'])
                  }
                  className="px-2.5 py-1.5 text-xs bg-white border border-sky-300 rounded-lg font-semibold"
                >
                  {(Object.keys(TEMPLATE_CATEGORY_LABELS) as AutoTextTemplate['category'][]).map(
                    (cat) => (
                      <option key={cat} value={cat}>
                        {TEMPLATE_CATEGORY_LABELS[cat]}
                      </option>
                    )
                  )}
                </select>
                <button
                  type="button"
                  disabled={!quickTplName.trim() || !messageTemplate.trim()}
                  onClick={() => {
                    if (!quickTplName.trim() || !messageTemplate.trim()) return;
                    onSaveCustomTemplate({
                      name: quickTplName.trim(),
                      category: quickTplCategory,
                      body: messageTemplate.trim(),
                    });
                    setQuickTplSavedNotice(
                      `تم حفظ القالب المجدول «${quickTplName.trim()}» في مكتبة القوالب بنجاح ✓`
                    );
                    setQuickTplName('');
                    setQuickSaveTplOpen(false);
                  }}
                  className="px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 inline-flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ القالب</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuickSaveTplOpen(false)}
                  className="px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                >
                  إلغاء
                </button>
              </div>
            )}

            {quickTplSavedNotice && (
              <div className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] font-bold text-emerald-800 flex items-center justify-between gap-2">
                <span>{quickTplSavedNotice}</span>
                <button
                  type="button"
                  onClick={() => setQuickTplSavedNotice(null)}
                  className="text-emerald-700 hover:text-emerald-950"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-1">
              {AUTOTEXT_VARIABLE_CHIPS.map((chip) => (
                <button
                  key={chip.token}
                  type="button"
                  onClick={() =>
                    setMessageTemplate(
                      (prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${chip.token}`
                    )
                  }
                  className="px-2 py-1 text-[10px] font-semibold bg-slate-100 hover:bg-sky-100 text-slate-800 border border-slate-200 rounded-md"
                >
                  + {chip.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <textarea
                rows={6}
                data-enter-newline="true"
                value={messageTemplate}
                onChange={(e) => setMessageTemplate(e.target.value)}
                placeholder="اكتب نص الرسالة هنا..."
                className="w-full px-3 py-2.5 border border-slate-300 rounded-xl leading-relaxed"
              />
              <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1.5">
                <div className="text-[11px] font-bold text-emerald-900 flex flex-wrap items-center justify-between gap-1">
                  <span>
                    معاينة حية ({previewRecipient?.name || previewParty?.name || 'مثال عميل'}):
                  </span>
                  <span className="text-[10px] font-normal text-emerald-700">
                    بدون خلط العملات ✓
                  </span>
                </div>
                {(channel === 'sms' || channel === 'both') && (
                  <div
                    className={`px-2 py-1 rounded-lg border text-[10.5px] font-bold flex flex-wrap items-center justify-between gap-1 ${
                      liveSmsStats.segments > 1
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-sky-50 border-sky-200 text-sky-900'
                    }`}
                  >
                    <span className="font-mono-num">
                      {liveSmsStats.chars} / {liveSmsStats.perSegment} حرف ·{' '}
                      {liveSmsStats.segments} رسالة SMS
                    </span>
                    <span className="text-[10px]">
                      {liveSmsStats.isUnicode ? 'عربي (UCS-2)' : 'لاتيني (GSM-7)'}
                    </span>
                  </div>
                )}
                <div className="whitespace-pre-line text-[11px] text-slate-800 leading-relaxed max-h-36 overflow-y-auto">
                  {livePreview}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-600">
            المستلمون المحددون: <strong className="text-slate-900">{recipients.length}</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-xl"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center gap-1.5"
            >
              {scheduleMode === 'immediate' ? (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>بدء الإرسال التلقائي الآن ({recipients.length})</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>{editingTask ? 'حفظ التعديلات' : 'حفظ وجدولة المهمة'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
