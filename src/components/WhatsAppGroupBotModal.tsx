import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  Account,
  DEFAULT_WHATSAPP_GROUP_BOT_SETTINGS,
  DEFAULT_WHATSAPP_GROUP_BOT_WAKE_WORDS,
  DEFAULT_WHATSAPP_GROUP_INVITE_URL,
  InstallmentContract,
  Invoice,
  Party,
  Product,
  RepairCard,
  Voucher,
  WhatsAppGroupBotSettings,
  WhatsAppGroupBotTriggerMode,
  WorkspaceSettings,
} from '../types/amh';
import {
  buildDailyGroupExecutiveBriefing,
  buildSmartGroupIntelSnapshot,
} from '../lib/smartGroupIntel';
import {
  fetchGroupBotStatus,
  fetchWhatsAppGroups,
  linkGroupBot,
  sendGroupBotBriefing,
  SmartGroupBotStatus,
  syncGroupBotSnapshot,
  testGroupBotReply,
} from '../lib/whatsappBackgroundClient';
import { isPhoneDevice } from '../lib/appMode';

interface Props {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  settings: WorkspaceSettings;
  onSaveSettings?: (next: WhatsAppGroupBotSettings) => Promise<void>;
  onClose: () => void;
}

const SAMPLE_GROUP_QUESTIONS = [
  'يامحاسب',
  'يامحاسب كم السيولة والصناديق؟',
  'يامحاسب من يجب علينا تحصيله اليوم؟',
  'يامحاسب من الذي يأخر الحساب ويرقده؟',
  'يامحاسب من أخذ آخر فواتير آجل ولم يسدد؟',
  'يامحاسب ما هي الأصناف التي شارفت على النفاذ؟',
  'يامحاسب ما هي الأصناف الراكدة في المخزون؟',
  'يامحاسب كم باقي عند أحمد محمد؟',
];

export function WhatsAppGroupBotModal({
  accounts,
  parties,
  products,
  invoices,
  vouchers,
  repairs,
  installments,
  settings,
  onSaveSettings,
  onClose,
}: Props) {
  const initialCfg: WhatsAppGroupBotSettings = {
    ...DEFAULT_WHATSAPP_GROUP_BOT_SETTINGS,
    ...(settings.whatsappGroupBot || {}),
  };

  const [inviteUrl, setInviteUrl] = useState(
    initialCfg.inviteUrl || DEFAULT_WHATSAPP_GROUP_INVITE_URL
  );
  const [enabled, setEnabled] = useState(initialCfg.enabled !== false);
  const [autoDailyBriefing, setAutoDailyBriefing] = useState(
    initialCfg.autoDailyBriefing !== false
  );
  const [briefingTime, setBriefingTime] = useState(initialCfg.briefingTime || '09:30');
  const [triggerMode, setTriggerMode] = useState<WhatsAppGroupBotTriggerMode>(
    initialCfg.triggerMode || (initialCfg.replyToAllMessages === false ? 'wake_word' : 'all')
  );
  const [wakeWords, setWakeWords] = useState<string[]>(
    Array.isArray(initialCfg.wakeWords) && initialCfg.wakeWords.length > 0
      ? initialCfg.wakeWords
      : [...DEFAULT_WHATSAPP_GROUP_BOT_WAKE_WORDS]
  );
  const [newWakeWord, setNewWakeWord] = useState('');
  const [sendWelcomeToGroup, setSendWelcomeToGroup] = useState(true);

  const [serverStatus, setServerStatus] = useState<SmartGroupBotStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [linking, setLinking] = useState(false);
  const [savingTriggerConfig, setSavingTriggerConfig] = useState(false);
  const [sendingBriefing, setSendingBriefing] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [joinedGroups, setJoinedGroups] = useState<
    Array<{ jid: string; name: string; participantsCount: number }>
  >([]);
  const [groupSearch, setGroupSearch] = useState('');
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [groupsAutoLoaded, setGroupsAutoLoaded] = useState(false);
  const [testQuestion, setTestQuestion] = useState('');
  const [testingReply, setTestingReply] = useState(false);
  const [testReplyText, setTestReplyText] = useState('');

  const intel = useMemo(
    () =>
      buildSmartGroupIntelSnapshot({
        accounts,
        parties,
        products,
        invoices,
        vouchers,
        repairs,
        installments,
        settings,
      }),
    [accounts, parties, products, invoices, vouchers, repairs, installments, settings]
  );

  const loadStatus = async (silent = false) => {
    if (!silent) setLoadingStatus(true);
    try {
      const st = await fetchGroupBotStatus();
      if (st) {
        setServerStatus(st);
        if (!silent) {
          if (st.triggerMode) setTriggerMode(st.triggerMode);
          if (Array.isArray(st.wakeWords) && st.wakeWords.length > 0) {
            setWakeWords(st.wakeWords);
          }
        }
      }
    } finally {
      if (!silent) setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void loadStatus(false);
    const timer = window.setInterval(() => {
      void loadStatus(true);
    }, 6000);
    return () => window.clearInterval(timer);
  }, []);

  const handleLoadJoinedGroups = async () => {
    setLoadingGroups(true);
    try {
      const res = await fetchWhatsAppGroups();
      if (res.ok) {
        setJoinedGroups(res.groups);
      } else if (res.error) {
        setFeedback({ kind: 'error', text: res.error });
      }
    } finally {
      setLoadingGroups(false);
    }
  };

  // Automatically load participating WhatsApp groups when connected so user gets 1-click best-in-class selection!
  useEffect(() => {
    if (serverStatus?.connected && !groupsAutoLoaded && !loadingGroups) {
      setGroupsAutoLoaded(true);
      void handleLoadJoinedGroups();
    }
  }, [serverStatus?.connected, groupsAutoLoaded, loadingGroups]);

  const persistConfigLocally = async (override?: Partial<WhatsAppGroupBotSettings>) => {
    if (!onSaveSettings) return;
    const effectiveBriefingTime = isPhoneDevice()
      ? briefingTime
      : initialCfg.briefingTime || briefingTime;
    try {
      await onSaveSettings({
        enabled,
        inviteUrl: inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL,
        groupJid: override?.groupJid ?? serverStatus?.groupJid ?? initialCfg.groupJid ?? '',
        groupName: override?.groupName ?? serverStatus?.groupName ?? initialCfg.groupName ?? '',
        autoDailyBriefing,
        briefingTime: effectiveBriefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
        lastBriefingDate:
          override?.lastBriefingDate ??
          serverStatus?.lastBriefingDate ??
          initialCfg.lastBriefingDate ??
          '',
      });
    } catch {
      // Server state is already persisted on disk; ignore transient Firestore quota pause
    }
  };

  const handleSaveBehaviorAndSync = async () => {
    setSavingTriggerConfig(true);
    setFeedback(null);
    try {
      const cleanUrl = inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL;
      const effectiveBriefingTime = isPhoneDevice()
        ? briefingTime
        : initialCfg.briefingTime || briefingTime;
      const synced = await syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled,
        inviteUrl: cleanUrl,
        autoDailyBriefing,
        briefingTime: effectiveBriefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
      });
      if (synced.status) setServerStatus(synced.status);
      await persistConfigLocally();
      setFeedback({
        kind: synced.ok ? 'success' : 'error',
        text: synced.ok
          ? `تم حفظ إعدادات النداء (${wakeWords[0] || 'يامحاسب'}) ومزامنة كافة البيانات الحية للبوت بنجاح ✓`
          : 'تعذر مزامنة الإعدادات مع الخادم.',
      });
    } finally {
      setSavingTriggerConfig(false);
    }
  };

  const handleAddWakeWord = () => {
    const clean = newWakeWord.trim().slice(0, 40);
    if (clean.length < 2) return;
    if (!wakeWords.includes(clean)) {
      setWakeWords((prev) => [...prev, clean].slice(0, 20));
    }
    setNewWakeWord('');
  };

  const handleRemoveWakeWord = (word: string) => {
    if (wakeWords.length <= 1) return;
    setWakeWords((prev) => prev.filter((w) => w !== word));
  };

  const handleLinkAndActivate = async () => {
    setLinking(true);
    setFeedback(null);
    try {
      const cleanUrl = inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL;
      const res = await linkGroupBot({
        inviteUrl: cleanUrl,
        enabled,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
        sendWelcomeToGroup,
      });

      if (res.status) {
        setServerStatus(res.status);
      }

      if (!res.ok) {
        setFeedback({
          kind: 'error',
          text: res.error || 'تعذر ربط المجموعة — تأكد من اتصال واتساب بالخلفية أولاً.',
        });
        return;
      }

      const synced = await syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled,
        inviteUrl: cleanUrl,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
      });
      if (synced.status) setServerStatus(synced.status);

      await persistConfigLocally({
        groupJid: res.status?.groupJid || '',
        groupName: res.status?.groupName || '',
      });

      setFeedback({
        kind: 'success',
        text: `تم ربط وتفعيل المحاسب الذكي في المجموعة «${
          res.status?.groupName || 'مجموعة الإدارة'
        }» بكلمة النداء «${wakeWords[0] || 'يامحاسب'}» ومزامنة البيانات بنجاح ✓`,
      });
    } finally {
      setLinking(false);
    }
  };

  const handleSendBriefingNow = async () => {
    setSendingBriefing(true);
    setFeedback(null);
    try {
      const cleanUrl = inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL;
      await syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled,
        inviteUrl: cleanUrl,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
      });

      const briefingText = buildDailyGroupExecutiveBriefing(intel);
      const res = await sendGroupBotBriefing(briefingText, 'briefing');
      if (!res.ok) {
        setFeedback({
          kind: 'error',
          text: res.error || 'تعذر إرسال التقرير الذكي للمجموعة — تأكد من ربط المجموعة أولاً.',
        });
        return;
      }

      await persistConfigLocally({
        groupJid: res.groupJid || serverStatus?.groupJid || '',
        groupName: res.groupName || serverStatus?.groupName || '',
        lastBriefingDate: intel.todayDate,
      });
      await loadStatus();

      setFeedback({
        kind: 'success',
        text: `تم إرسال التقرير الذكي الشامل والتوصيات إلى مجموعة «${
          res.groupName || serverStatus?.groupName || 'واتساب'
        }» بنجاح.`,
      });
    } finally {
      setSendingBriefing(false);
    }
  };

  const handleLinkDirectGroup = async (groupJid: string, groupName: string) => {
    setLinking(true);
    setFeedback(null);
    try {
      const res = await linkGroupBot({
        inviteUrl: inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL,
        groupJid,
        groupName,
        enabled,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
        sendWelcomeToGroup,
      });
      if (res.status) setServerStatus(res.status);
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error || 'تعذر ربط المجموعة المختارة.' });
        return;
      }
      const synced = await syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled,
        inviteUrl: inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
      });
      if (synced.status) setServerStatus(synced.status);
      await persistConfigLocally({ groupJid, groupName });
      setFeedback({
        kind: 'success',
        text: `تم ربط وتفعيل المحاسب الذكي مباشرة في المجموعة «${groupName}» بكلمة النداء «${
          wakeWords[0] || 'يامحاسب'
        }» ✓`,
      });
    } finally {
      setLinking(false);
    }
  };

  const [reclaimingSession, setReclaimingSession] = useState(false);

  const handleReclaimAndRefreshKeys = async () => {
    setReclaimingSession(true);
    setFeedback(null);
    try {
      const cleanUrl = inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL;
      const res = await linkGroupBot({
        ...(serverStatus?.groupJid
          ? { groupJid: serverStatus.groupJid, groupName: serverStatus.groupName }
          : { inviteUrl: cleanUrl }),
        enabled,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
        sendWelcomeToGroup: false,
        reclaimSession: true,
      });
      if (res.status) setServerStatus(res.status);
      if (!res.ok) {
        setFeedback({
          kind: 'error',
          text: res.error || 'تعذر سحب اتصال واتساب وتجديد مفاتيح المجموعة.',
        });
        return;
      }
      const synced = await syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled,
        inviteUrl: cleanUrl,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
      });
      if (synced.status) setServerStatus(synced.status);
      setFeedback({
        kind: 'success',
        text: `تم سحب جلسة واتساب وتجديد مفاتيح تشفير المجموعة «${
          res.status?.groupName || serverStatus?.groupName || 'المجموعة'
        }» بنجاح ✓ — أعد إرسال رسالتك الآن.`,
      });
    } finally {
      setReclaimingSession(false);
    }
  };

  const handleTestQuestion = async (qOverride?: string, sendToGroup = false) => {
    const q = (qOverride ?? testQuestion).trim();
    if (!q) return;
    if (qOverride) setTestQuestion(qOverride);
    setTestingReply(true);
    setTestReplyText('');
    try {
      // Ensure latest wakeWords & snapshot are synced before testing
      await syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled,
        inviteUrl: inviteUrl.trim() || DEFAULT_WHATSAPP_GROUP_INVITE_URL,
        autoDailyBriefing,
        briefingTime,
        replyToAllMessages: triggerMode === 'all',
        triggerMode,
        wakeWords,
      });

      const res = await testGroupBotReply(
        q,
        intel as unknown as Record<string, unknown>,
        sendToGroup
      );
      if (res.status) {
        setServerStatus(res.status);
      }
      if (res.ok && res.reply) {
        setTestReplyText(res.reply);
        if (sendToGroup) {
          setFeedback({
            kind: res.sentToGroup ? 'success' : 'error',
            text: res.sentToGroup
              ? `تم إرسال الرد مباشرة إلى المجموعة «${res.status?.groupName || serverStatus?.groupName || 'واتساب'}» بنجاح.`
              : 'تم توليد الرد، لكن تعذر إرساله للمجموعة — تأكد من ربط المجموعة أولاً.',
          });
        }
      } else {
        setTestReplyText(res.error || 'تعذر الحصول على رد تجريبي.');
      }
    } finally {
      setTestingReply(false);
    }
  };

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return joinedGroups;
    return joinedGroups.filter(
      (g) => g.name.toLowerCase().includes(q) || g.jid.toLowerCase().includes(q)
    );
  }, [joinedGroups, groupSearch]);

  const isLinked = Boolean(serverStatus?.groupJid);
  const primaryWake = wakeWords[0] || 'يامحاسب';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-slate-950 truncate">
                ربط المحاسب الذكي بمجموعة واتساب
              </h3>
              <p className="text-xs text-slate-500">
                نادِه بكلمة <strong className="text-emerald-700">{primaryWake}</strong> في المجموعة للرد الفوري بالبيانات الحية + تقرير يومي تلقائي
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 max-h-[82dvh] overflow-y-auto text-xs">
          {/* Live Status Banner */}
          <div
            className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              isLinked && serverStatus?.connected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {loadingStatus ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-500 shrink-0" />
              ) : isLinked && serverStatus?.connected ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="font-bold">
                  {loadingStatus
                    ? 'جارٍ فحص حالة الربط بالمجموعة...'
                    : isLinked && serverStatus?.connected
                    ? `مرتبط ونشط في المجموعة: ${serverStatus.groupName || 'مجموعة المحاسب الذكي'}`
                    : !serverStatus?.connected
                    ? 'واتساب بالخلفية غير متصل — اربط رقمك من الإعدادات ثم اختر المجموعة هنا'
                    : 'اختر المجموعة من مجموعاتك أدناه أو الصق رابط الدعوة واضغط ربط وتفعيل'}
                </div>
                <div className="text-[11px] opacity-80 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {serverStatus?.lastSnapshotAt && (
                    <span>
                      آخر مزامنة بيانات:{' '}
                      <span className="font-mono-num font-bold">
                        {new Date(serverStatus.lastSnapshotAt).toLocaleTimeString('ar-SA', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </span>
                  )}
                  <span>
                    · وضع التفعيل:{' '}
                    <strong>
                      {triggerMode === 'wake_word'
                        ? `بالنداء فقط (${primaryWake})`
                        : triggerMode === 'keywords'
                        ? 'بالنداء أو الكلمات المحاسبية'
                        : 'كل رسائل المجموعة'}
                    </strong>
                  </span>
                  {serverStatus?.lastBriefingDate && (
                    <span>· آخر تقرير يومي: {serverStatus.lastBriefingDate}</span>
                  )}
                  {serverStatus?.lastInboundAt && (
                    <span>
                      · آخر رسالة واردة:{' '}
                      <span className="font-mono-num font-bold">
                        {new Date(serverStatus.lastInboundAt).toLocaleTimeString('ar-SA', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {serverStatus.lastInboundPreview
                        ? ` (${serverStatus.lastInboundPreview.slice(0, 32)})`
                        : ''}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isLinked && (
                <button
                  type="button"
                  disabled={reclaimingSession || linking}
                  onClick={() => void handleReclaimAndRefreshKeys()}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1"
                  title="سحب الجلسة النشطة لهذا الخادم وتجديد مفاتيح التشفير الجماعية فوراً"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${reclaimingSession ? 'animate-spin' : ''}`}
                  />
                  <span>{reclaimingSession ? 'جارٍ التجديد...' : 'تجديد المفاتيح'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadStatus()}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
                <span>تحديث</span>
              </button>
            </div>
          </div>

          {(serverStatus?.standby || (serverStatus?.peerConflictCount ?? 0) > 0) && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-rose-950">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-bold">
                    تم رصد تعارض جلسة مع تبويب أو رابط منشور آخر (وضع الاستعداد
                    {(serverStatus?.peerConflictCount ?? 0) > 0
                      ? ` · ${serverStatus?.peerConflictCount} تعارض`
                      : ''}
                    )
                  </div>
                  <p className="text-[11px] text-rose-800 leading-relaxed">
                    لضمان استلام رسائل المجموعة فوراً من هذا الخادم المحدّث، أغلق التبويب القديم أو
                    حدّث الرابط المشترك ثم اضغط زر سحب الاتصال وتجديد المفاتيح.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={reclaimingSession || linking}
                onClick={() => void handleReclaimAndRefreshKeys()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 shrink-0"
              >
                {reclaimingSession ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>سحب الاتصال وتجديد المفاتيح الآن</span>
              </button>
            </div>
          )}

          <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-[11px] text-sky-950 flex items-start gap-2">
            <MessageCircle className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
            <div>
              <strong>قناة استدعاء فورية مزدوجة:</strong> بجانب المجموعة، يمكنك إرسال سؤال يبدأ بـ{' '}
              <strong className="text-sky-900">{primaryWake}</strong> في محادثة{' '}
              <strong>«مراسلة نفسك»</strong> على واتساب وسيرد المحاسب الذكي فوراً في أجزاء من الثانية.
            </div>
          </div>

          {/* Step 1: Instant One-Click Group Picker from Joined Groups */}
          {serverStatus?.connected && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-emerald-700" />
                    <span>1) اختر مجموعة واتساب مباشرة بنقرة واحدة (الأسرع والأضمن):</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    يُظهر كل المجموعات المشترك بها رقمك المتصل حالياً — اضغط على أي مجموعة لربطها وتفعيلها فوراً
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingGroups}
                  onClick={() => void handleLoadJoinedGroups()}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingGroups ? 'animate-spin' : ''}`} />
                  <span>{joinedGroups.length > 0 ? 'تحديث المجموعات' : 'جلب مجموعاتي'}</span>
                </button>
              </div>

              {joinedGroups.length > 4 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                    placeholder="ابحث باسم المجموعة..."
                    className="w-full pr-8 pl-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
              )}

              {loadingGroups && joinedGroups.length === 0 ? (
                <div className="py-4 text-center text-slate-500 inline-flex items-center justify-center gap-2 w-full">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  <span>جارٍ جلب مجموعات واتساب الخاصة برقمك...</span>
                </div>
              ) : filteredGroups.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pt-0.5">
                  {filteredGroups.map((g) => {
                    const selected = serverStatus.groupJid === g.jid;
                    return (
                      <button
                        key={g.jid}
                        type="button"
                        disabled={linking}
                        onClick={() => void handleLinkDirectGroup(g.jid, g.name)}
                        className={`text-right px-3 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition-all ${
                          selected
                            ? 'bg-emerald-600 border-emerald-700 text-white font-bold shadow-xs'
                            : 'bg-white border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold">{g.name}</div>
                          <div
                            className={`text-[10px] font-mono-num ${
                              selected ? 'text-emerald-100' : 'text-slate-400'
                            }`}
                          >
                            {g.participantsCount} عضو
                          </div>
                        </div>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-md font-bold shrink-0 ${
                            selected
                              ? 'bg-white/20 text-white'
                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {selected ? 'مربوطة ✓' : 'ربط فوري'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 py-1">
                  لم يتم العثور على مجموعات مطابقة — يمكنك استخدام رابط الدعوة أدناه.
                </div>
              )}
            </div>
          )}

          {/* Step 2: Invite Link Fallback + Welcome Announcement Option */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <label className="block space-y-1.5">
              <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-emerald-600" />
                2) أو الربط عبر رابط دعوة مجموعة واتساب:
              </span>
              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={inviteUrl}
                  onChange={(e) => setInviteUrl(e.target.value)}
                  placeholder={DEFAULT_WHATSAPP_GROUP_INVITE_URL}
                  className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-300 font-mono-num text-xs text-left bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={linking || sendingBriefing}
                  onClick={() => void handleLinkAndActivate()}
                  className="py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                >
                  {linking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Link2 className="w-4 h-4" />
                  )}
                  <span>{linking ? 'جارٍ الربط...' : 'انضمام وربط بالرابط'}</span>
                </button>
              </div>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] text-slate-700">
              <input
                type="checkbox"
                checked={sendWelcomeToGroup}
                onChange={(e) => setSendWelcomeToGroup(e.target.checked)}
                className="w-3.5 h-3.5 accent-emerald-600"
              />
              <span>
                إرسال رسالة تعريفية للمجموعة عند الربط توضح طريقة النداء بـ <strong>{primaryWake}</strong>
              </span>
            </label>
          </div>

          {/* Step 3: Wake-Word Invocation System (كلمة الاستدعاء: يامحاسب) */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  <span>3) كلمة استدعاء المحاسب وطريقة التفاعل في المجموعة:</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  حدّد متى يرد المحاسب الذكي داخل المجموعة والكلمات التي تستدعيه بها (مثل: يامحاسب)
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="font-bold text-slate-800">تفعيل البوت</span>
              </label>
            </div>

            {/* 3 Trigger Modes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'all',
                    title: 'كل رسالة للمجموعة ← المحاسب الذكي فوراً (مُوصى به)',
                    desc: 'تُرسل كل رسالة في المجموعة تلقائياً للمحاسب الذكي ويرد عليها في لحظات بأقصى سرعة',
                  },
                  {
                    id: 'wake_word',
                    title: `بالنداء فقط (${primaryWake})`,
                    desc: 'يرد فقط عند مناداته بالكلمة المحددة أو عند الرد (اقتباس) على رسائله',
                  },
                  {
                    id: 'keywords',
                    title: 'بالنداء أو الكلمات المحاسبية',
                    desc: 'يرد عند النداء أو ذكر كلمات: تحصيل، ديون، سعر، رصيد، نواقص...',
                  },
                ] as const
              ).map((m) => {
                const active = triggerMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setTriggerMode(m.id)}
                    className={`text-right p-2.5 rounded-xl border transition-all ${
                      active
                        ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500/30'
                        : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className="font-bold text-slate-900">{m.title}</div>
                    <div className="text-[10.5px] text-slate-500 mt-0.5 leading-relaxed">
                      {m.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Wake Words Chips Editor */}
            <div className="space-y-2 pt-1">
              <div className="font-semibold text-slate-700">
                كلمات الاستدعاء (اكتب أياً منها قبل سؤالك في المجموعة، مثلاً: «يامحاسب كم السيولة؟»):
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {wakeWords.map((w) => (
                  <span
                    key={w}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-950 font-bold text-xs"
                  >
                    <span>{w}</span>
                    {wakeWords.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveWakeWord(w)}
                        className="text-emerald-700 hover:text-rose-600 font-bold"
                        title="إزالة الكلمة"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newWakeWord}
                  onChange={(e) => setNewWakeWord(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWakeWord();
                    }
                  }}
                  placeholder="أضف كلمة نداء جديدة (مثال: يا نظام أو المحاسبة)..."
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
                <button
                  type="button"
                  disabled={newWakeWord.trim().length < 2}
                  onClick={handleAddWakeWord}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة كلمة</span>
                </button>
              </div>
            </div>

            {/* Daily Briefing Schedule */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70">
              <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-[220px]">
                <input
                  type="checkbox"
                  checked={autoDailyBriefing}
                  onChange={(e) => setAutoDailyBriefing(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-600"
                />
                <div>
                  <div className="font-bold text-slate-900">
                    التقرير الذكي والتوصيات اليومية تلقائياً
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    يرسل قائمة التحصيل، المتأخرين، الآجل، النواقص، والراكد (يتخطى الجمعة تلقائياً)
                  </div>
                </div>
              </label>
              <label className="inline-flex items-center gap-2 shrink-0">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <span className="font-semibold text-slate-700">الوقت:</span>
                <input
                  type="time"
                  dir="ltr"
                  disabled={!isPhoneDevice()}
                  value={briefingTime}
                  onChange={(e) => {
                    if (isPhoneDevice()) setBriefingTime(e.target.value);
                  }}
                  title={
                    isPhoneDevice()
                      ? 'تعديل وقت التقرير التلقائي'
                      : 'تعديل الوقت متاح عبر الهاتف فقط'
                  }
                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-mono-num text-xs font-bold disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                />
                {!isPhoneDevice() && (
                  <span className="text-[10px] font-bold text-amber-700">
                    (عبر الهاتف فقط)
                  </span>
                )}
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingTriggerConfig}
                onClick={() => void handleSaveBehaviorAndSync()}
                className="flex-1 min-w-[180px] py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-2"
              >
                {savingTriggerConfig ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>حفظ إعدادات النداء والمزامنة الآن</span>
              </button>
              <button
                type="button"
                disabled={linking || sendingBriefing}
                onClick={() => void handleSendBriefingNow()}
                className="flex-1 min-w-[180px] py-2 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-2"
              >
                {sendingBriefing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>
                  {sendingBriefing
                    ? 'جارٍ إرسال التقرير الذكي...'
                    : 'إرسال التقرير والتوصيات للمجموعة الآن'}
                </span>
              </button>
            </div>
          </div>

          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 ${
                feedback.kind === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {feedback.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Live Smart Group Bot Interactive Tester */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5">
            <div className="font-bold text-slate-900 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              جرّب استدعاء المحاسب الذكي بالكلمة الجديدة قبل أو أثناء الاستخدام في المجموعة:
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={testQuestion}
                onChange={(e) => setTestQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleTestQuestion();
                  }
                }}
                placeholder={`مثال: ${primaryWake} كم باقي عند فلان؟ أو ${primaryWake} كم السيولة؟`}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
              <button
                type="button"
                disabled={testingReply || !testQuestion.trim()}
                onClick={() => void handleTestQuestion(undefined, false)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 shrink-0"
              >
                {testingReply ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>اختبار الرد</span>
              </button>
              {isLinked && (
                <button
                  type="button"
                  disabled={testingReply || !testQuestion.trim()}
                  onClick={() => void handleTestQuestion(undefined, true)}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 shrink-0"
                  title="اختبار الرد وإرساله فعلياً داخل مجموعة واتساب المربوطة"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>إرسال للمجموعة</span>
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-700">
              {SAMPLE_GROUP_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={testingReply}
                  onClick={() => void handleTestQuestion(q)}
                  className="text-right bg-white hover:bg-emerald-50 border border-slate-200/80 hover:border-emerald-300 rounded-lg px-2.5 py-1.5 transition-colors"
                >
                  «{q}»
                </button>
              ))}
            </div>
            {testReplyText && (
              <div className="rounded-xl bg-white border border-emerald-200 p-3 text-xs text-slate-900 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
                {testReplyText}
              </div>
            )}
          </div>

          {/* Recent Group Activity Logs */}
          {serverStatus?.logs && serverStatus.logs.length > 0 && (
            <div className="space-y-2">
              <div className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                <Bot className="w-3.5 h-3.5 text-emerald-600" />
                آخر الأوامر والردود التلقائية في المجموعة
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {serverStatus.logs.slice(0, 8).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-slate-900">{log.senderName}</span>
                      <span className="font-mono-num text-slate-400">{log.at}</span>
                    </div>
                    <div className="text-[11px] text-slate-700 truncate">{log.question}</div>
                    <div className="text-[11px] text-emerald-700 truncate">{log.replyPreview}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
