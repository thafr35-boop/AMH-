import { useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  Clock,
  MessageCircle,
  PhoneCall,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import {
  CustomerReminderItem,
  CustomerReminderKind,
  CustomerReminderRepeat,
  Party,
  realTodayISO,
} from '../../types/amh';
import {
  ARABIC_WEEKDAYS,
} from '../../lib/autoTextEngine';
import {
  advanceDateByDays,
  collectAllCustomerReminders,
  createCustomerReminderId,
  getReminderRepeatLabel,
} from '../../lib/customerReminders';
import {
  dispatchSystemBarNotification,
  getOsNotificationPermissionState,
  requestSystemNotificationPermission,
} from '../../lib/systemNotifications';

interface CustomerCardReminderPanelProps {
  party: Party;
  globalIncludeAmount: boolean;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onDirectWhatsAppReminder: (party: Party, includeAmount?: boolean) => void;
  disabled?: boolean;
}

export function CustomerCardReminderPanel({
  party,
  globalIncludeAmount,
  onUpdateParty,
  onDirectWhatsAppReminder,
  disabled = false,
}: CustomerCardReminderPanelProps) {
  const effectiveIncludeAmount =
    typeof party.debtReminderIncludeAmount === 'boolean'
      ? party.debtReminderIncludeAmount
      : globalIncludeAmount;

  const reminders = useMemo(
    () => (Array.isArray(party.customReminders) ? party.customReminders : []),
    [party.customReminders]
  );

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<CustomerReminderKind>('call');
  const [date, setDate] = useState<string>(realTodayISO());
  const [time, setTime] = useState<string>('10:00');
  const [repeat, setRepeat] = useState<CustomerReminderRepeat>('none');
  const [repeatDays, setRepeatDays] = useState<number>(3);
  const [remIncludeAmount, setRemIncludeAmount] = useState<boolean>(effectiveIncludeAmount);
  const [note, setNote] = useState<string>('');

  const resetForm = () => {
    setEditingId(null);
    setKind('call');
    setDate(realTodayISO());
    setTime('10:00');
    setRepeat('none');
    setRepeatDays(3);
    setRemIncludeAmount(effectiveIncludeAmount);
    setNote('');
  };

  const openNewForm = (defaultKind: CustomerReminderKind) => {
    resetForm();
    setKind(defaultKind);
    setFormOpen(true);
    void requestSystemNotificationPermission();
  };

  const openEditForm = (item: CustomerReminderItem) => {
    setEditingId(item.id);
    setKind(item.kind);
    setDate(item.date || realTodayISO());
    setTime(item.time || '10:00');
    setRepeat(item.repeat || 'none');
    setRepeatDays(item.repeatDays || 3);
    setRemIncludeAmount(
      typeof item.includeAmount === 'boolean' ? item.includeAmount : effectiveIncludeAmount
    );
    setNote(item.note || '');
    setFormOpen(true);
  };

  const handleSaveReminder = async () => {
    const nowMs = Date.now();
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : realTodayISO();
    const cleanTime = /^\d{2}:\d{2}$/.test(time) ? time : '10:00';
    const nextItem: CustomerReminderItem = {
      id: editingId || createCustomerReminderId(),
      kind,
      date: cleanDate,
      time: cleanTime,
      repeat,
      repeatDays: repeat === 'custom_days' ? Math.max(1, Math.min(365, repeatDays)) : undefined,
      includeAmount: kind === 'whatsapp' ? remIncludeAmount : undefined,
      note: note.trim() || undefined,
      enabled: true,
      createdAtMs: editingId
        ? reminders.find((r) => r.id === editingId)?.createdAtMs || nowMs
        : nowMs,
      updatedAtMs: nowMs,
    };
    const nextList = editingId
      ? reminders.map((r) => (r.id === editingId ? nextItem : r))
      : [nextItem, ...reminders];
    await onUpdateParty(party.id, { customReminders: nextList });
    void requestSystemNotificationPermission();
    setFormOpen(false);
    resetForm();
  };

  const handleToggle = async (remId: string) => {
    const nextList = reminders.map((r) =>
      r.id === remId ? { ...r, enabled: !r.enabled, updatedAtMs: Date.now() } : r
    );
    await onUpdateParty(party.id, { customReminders: nextList });
  };

  const handleSnooze = async (remId: string, minutes: number) => {
    const snoozedUntilMs = Date.now() + minutes * 60_000;
    const nextList = reminders.map((r) =>
      r.id === remId ? { ...r, enabled: true, snoozedUntilMs, updatedAtMs: Date.now() } : r
    );
    await onUpdateParty(party.id, { customReminders: nextList });
  };

  const handleDelete = async (remId: string) => {
    const nextList = reminders.filter((r) => r.id !== remId);
    await onUpdateParty(party.id, { customReminders: nextList });
  };

  return (
    <div className="bg-[#111318] border border-[#D9B23B]/40 rounded-xl p-2.5 space-y-2 text-slate-100">
      {/* Per-customer With/Without Amount toggle */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold text-[#F4D87B]">
          نمط رسالة العميل
        </span>
        <div className="grid grid-cols-2 gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-700">
          <button
            type="button"
            disabled={disabled}
            onClick={() => void onUpdateParty(party.id, { debtReminderIncludeAmount: true })}
            className={`min-h-[32px] px-2.5 rounded-md text-[10.5px] font-bold transition-colors ${
              effectiveIncludeAmount
                ? 'bg-[#D9B23B] text-[#111214]'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            مع المبلغ
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void onUpdateParty(party.id, { debtReminderIncludeAmount: false })}
            className={`min-h-[32px] px-2.5 rounded-md text-[10.5px] font-bold transition-colors ${
              !effectiveIncludeAmount
                ? 'bg-[#D9B23B] text-[#111214]'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            بدون المبلغ
          </button>
        </div>
      </div>

      {/* Add Call / WhatsApp Reminder Buttons */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => openNewForm('call')}
          className="min-h-[40px] px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
        >
          <PhoneCall className="w-3.5 h-3.5" />
          <span>+ تذكير مكالمة</span>
        </button>
        <button
          type="button"
          onClick={() => openNewForm('whatsapp')}
          className="min-h-[40px] px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          <span>+ تذكير واتساب</span>
        </button>
      </div>

      {/* Inline Add / Edit Reminder Form */}
      {formOpen && (
        <div className="rounded-lg bg-slate-900 border border-[#D9B23B]/45 p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#F4D87B]">
              {editingId ? 'تعديل التذكير' : kind === 'call' ? 'تذكير مكالمة جديدة' : 'تذكير واتساب جديد'}
            </span>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setKind('call')}
                className={`px-2 py-1 rounded text-[10px] font-bold ${
                  kind === 'call' ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                }`}
              >
                📞 مكالمة
              </button>
              <button
                type="button"
                onClick={() => setKind('whatsapp')}
                className={`px-2 py-1 rounded text-[10px] font-bold ${
                  kind === 'whatsapp' ? 'bg-emerald-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                }`}
              >
                💬 واتساب
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-[40px] px-2 rounded-lg bg-[#0d1117] border border-slate-700 text-slate-100 text-xs font-mono-num"
            />
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="min-h-[40px] px-2 rounded-lg bg-[#0d1117] border border-slate-700 text-slate-100 text-xs font-mono-num"
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={repeat}
              onChange={(e) => setRepeat(e.target.value as CustomerReminderRepeat)}
              className="min-h-[40px] px-2 rounded-lg bg-[#0d1117] border border-slate-700 text-slate-100 text-xs font-bold"
            >
              <option value="none">مرة واحدة</option>
              <option value="daily">يومياً</option>
              <option value="weekly">أسبوعياً</option>
              <option value="custom_days">كل عدة أيام</option>
            </select>
            {repeat === 'custom_days' ? (
              <input
                type="number"
                min={1}
                max={365}
                value={repeatDays}
                onChange={(e) => setRepeatDays(Math.max(1, Number(e.target.value) || 3))}
                className="min-h-[40px] px-2 rounded-lg bg-[#0d1117] border border-slate-700 text-slate-100 text-xs font-mono-num"
                placeholder="عدد الأيام"
              />
            ) : kind === 'whatsapp' ? (
              <button
                type="button"
                onClick={() => setRemIncludeAmount((v) => !v)}
                className={`min-h-[40px] px-2 rounded-lg text-[11px] font-bold border ${
                  remIncludeAmount
                    ? 'bg-[#D9B23B]/20 text-[#F4D87B] border-[#D9B23B]/50'
                    : 'bg-slate-800 text-slate-300 border-slate-600'
                }`}
              >
                {remIncludeAmount ? 'مع المبلغ' : 'بدون المبلغ'}
              </button>
            ) : (
              <div />
            )}
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="ملاحظة قصيرة (مثلاً: وعد بالسداد اليوم)"
            className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#0d1117] border border-slate-700 text-slate-100 text-xs"
          />

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void handleSaveReminder()}
              className="flex-1 min-h-[40px] rounded-lg bg-[#D9B23B] hover:bg-[#F4D87B] text-[#111214] text-xs font-extrabold inline-flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{editingId ? 'حفظ التعديل' : 'إضافة التذكير'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                resetForm();
              }}
              className="min-h-[40px] px-3 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* Existing reminders list for this customer */}
      {reminders.length > 0 && (
        <div className="space-y-1.5">
          {reminders.map((rem) => (
            <div
              key={rem.id}
              className={`rounded-lg border p-2 flex flex-col gap-1.5 ${
                rem.enabled
                  ? 'bg-slate-900/90 border-slate-700'
                  : 'bg-slate-900/40 border-slate-800 opacity-65'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openEditForm(rem)}
                  className="text-right min-w-0 flex-1"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-100">
                    <span>{rem.kind === 'call' ? '📞 مكالمة' : '💬 واتساب'}</span>
                    <span className="font-mono-num text-[#F4D87B]">
                      {rem.date} • {rem.time}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      ({getReminderRepeatLabel(rem.repeat, rem.repeatDays)})
                    </span>
                  </div>
                  {rem.note && (
                    <div className="text-[10px] text-slate-300 truncate mt-0.5">{rem.note}</div>
                  )}
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggle(rem.id)}
                    className={`min-h-[30px] px-2 rounded text-[10px] font-bold ${
                      rem.enabled
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    {rem.enabled ? 'مفعّل' : 'متوقف'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(rem.id)}
                    className="min-h-[30px] w-8 rounded bg-red-500/15 text-red-300 inline-flex items-center justify-center"
                    aria-label="حذف التذكير"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {party.phone && (
                  <a
                    href={`tel:${party.phone}`}
                    className="min-h-[32px] px-2.5 rounded-md bg-amber-500/20 text-amber-200 text-[10px] font-bold inline-flex items-center gap-1"
                  >
                    <PhoneCall className="w-3 h-3" />
                    <span>اتصال الآن</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onDirectWhatsAppReminder(party, rem.includeAmount)}
                  className="min-h-[32px] px-2.5 rounded-md bg-emerald-500/20 text-emerald-200 text-[10px] font-bold inline-flex items-center gap-1"
                >
                  <MessageCircle className="w-3 h-3" />
                  <span>واتساب</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSnooze(rem.id, 15)}
                  className="min-h-[32px] px-2 rounded-md bg-slate-800 text-slate-200 text-[10px] font-bold"
                >
                  تأجيل 15د
                </button>
                <button
                  type="button"
                  onClick={() => void handleSnooze(rem.id, 60)}
                  className="min-h-[32px] px-2 rounded-md bg-slate-800 text-slate-200 text-[10px] font-bold"
                >
                  +1 ساعة
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const nextList = reminders.map((r) =>
                      r.id === rem.id
                        ? {
                            ...r,
                            date: advanceDateByDays(realTodayISO(), 1),
                            snoozedUntilMs: undefined,
                            enabled: true,
                            updatedAtMs: Date.now(),
                          }
                        : r
                    );
                    await onUpdateParty(party.id, { customReminders: nextList });
                  }}
                  className="min-h-[32px] px-2 rounded-md bg-slate-800 text-slate-200 text-[10px] font-bold"
                >
                  غداً
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface MobileAutoSendSettingsCardProps {
  enabled: boolean;
  sendTime: string;
  includeAmount: boolean;
  repeatMode: 'daily' | 'weekly_days' | 'every_x_days';
  repeatWeekDays: number[];
  repeatEveryDays: number;
  onUpdateConfig: (patch: {
    enabled?: boolean;
    sendTime?: string;
    includeAmount?: boolean;
    repeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
    repeatWeekDays?: number[];
    repeatEveryDays?: number;
  }) => void;
  onBulkApplyAll: () => Promise<void> | void;
  onPushToPc: () => Promise<void> | void;
  syncBusy?: boolean;
  syncFeedback?: string | null;
}

export function MobileAutoSendSettingsCard({
  enabled,
  sendTime,
  includeAmount,
  repeatMode,
  repeatWeekDays,
  repeatEveryDays,
  onUpdateConfig,
  onBulkApplyAll,
  onPushToPc,
  syncBusy = false,
  syncFeedback = null,
}: MobileAutoSendSettingsCardProps) {
  const toggleDay = (day: number) => {
    const exists = repeatWeekDays.includes(day);
    const next = exists ? repeatWeekDays.filter((d) => d !== day) : [...repeatWeekDays, day];
    onUpdateConfig({ repeatWeekDays: next.length > 0 ? next : [day] });
  };

  return (
    <div className="bg-[#0d1117] text-slate-100 border border-[#D9B23B]/45 rounded-2xl p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/40 flex items-center justify-center text-[#F4D87B]">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-extrabold text-[#F4D87B]">
              ضبط الإرسال التلقائي (الهاتف ⇄ الكمبيوتر)
            </div>
            <div className="text-[11px] text-slate-400">
              مع المبلغ / بدون المبلغ • الوقت والتكرار • رفع فوري للكمبيوتر
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onUpdateConfig({ enabled: !enabled })}
          className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border ${
            enabled
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
              : 'bg-slate-800 text-slate-400 border-slate-600'
          }`}
        >
          {enabled ? 'مفعّل ✓' : 'متوقف'}
        </button>
      </div>

      {/* Mode toggle */}
      <div className="grid grid-cols-2 gap-1.5 bg-[#161b22] p-1 rounded-xl border border-slate-700">
        <button
          type="button"
          onClick={() => onUpdateConfig({ includeAmount: true })}
          className={`min-h-[44px] rounded-lg text-xs font-bold ${
            includeAmount ? 'bg-[#D9B23B] text-[#111214]' : 'text-slate-300'
          }`}
        >
          مع المبلغ
        </button>
        <button
          type="button"
          onClick={() => onUpdateConfig({ includeAmount: false })}
          className={`min-h-[44px] rounded-lg text-xs font-bold ${
            !includeAmount ? 'bg-[#D9B23B] text-[#111214]' : 'text-slate-300'
          }`}
        >
          بدون المبلغ
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] text-slate-400 mb-1">وقت الإرسال</label>
          <input
            type="time"
            value={sendTime}
            onChange={(e) => onUpdateConfig({ sendTime: e.target.value })}
            className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#161b22] border border-[#D9B23B]/35 text-amber-100 text-sm font-mono-num"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-1">التكرار</label>
          <select
            value={repeatMode}
            onChange={(e) =>
              onUpdateConfig({
                repeatMode: e.target.value as 'daily' | 'weekly_days' | 'every_x_days',
              })
            }
            className="w-full min-h-[44px] px-2 rounded-xl bg-[#161b22] border border-[#D9B23B]/35 text-slate-100 text-xs font-bold"
          >
            <option value="daily">يومياً</option>
            <option value="weekly_days">أيام محددة</option>
            <option value="every_x_days">كل عدة أيام</option>
          </select>
        </div>
      </div>

      {repeatMode === 'weekly_days' && (
        <div className="flex flex-wrap gap-1.5">
          {ARABIC_WEEKDAYS.map((wd) => (
            <button
              key={wd.day}
              type="button"
              onClick={() => toggleDay(wd.day)}
              className={`min-h-[38px] px-2.5 rounded-lg text-[11px] font-bold border ${
                repeatWeekDays.includes(wd.day)
                  ? 'bg-[#D9B23B] text-[#111214] border-[#F4D87B]'
                  : 'bg-[#161b22] text-slate-400 border-slate-700'
              }`}
            >
              {wd.short}
            </button>
          ))}
        </div>
      )}

      {repeatMode === 'every_x_days' && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-300">كل</span>
          <input
            type="number"
            min={1}
            max={90}
            value={repeatEveryDays}
            onChange={(e) =>
              onUpdateConfig({
                repeatEveryDays: Math.max(1, Math.min(90, Number(e.target.value) || 1)),
              })
            }
            className="w-20 min-h-[44px] px-2 rounded-xl bg-[#161b22] border border-[#D9B23B]/35 text-amber-100 text-sm font-mono-num text-center"
          />
          <span className="text-xs text-slate-300">أيام</span>
        </div>
      )}

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void onBulkApplyAll()}
          className="w-full min-h-[44px] px-3 rounded-xl bg-[#D9B23B]/15 hover:bg-[#D9B23B]/25 border border-[#D9B23B]/45 text-[#F4D87B] text-xs font-bold inline-flex items-center justify-center gap-1.5"
        >
          <Users className="w-4 h-4" />
          <span>اعتماد الإعدادات لكل العملاء</span>
        </button>
        <button
          type="button"
          disabled={syncBusy}
          onClick={() => void onPushToPc()}
          className="w-full min-h-[44px] px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          <span>
            {syncBusy
              ? 'جاري الرفع للكمبيوتر...'
              : 'حفظ ورفع إعدادات الإرسال والتذكيرات للكمبيوتر'}
          </span>
        </button>
      </div>

      {syncFeedback && (
        <div className="text-xs text-emerald-300 bg-emerald-950/60 border border-emerald-500/35 rounded-xl px-3 py-2 text-center inline-flex items-center justify-center gap-1.5 w-full">
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{syncFeedback}</span>
        </div>
      )}
    </div>
  );
}

interface MobileRemindersCenterCardProps {
  parties: Party[];
  onOpenParty: (party: Party) => void;
  onDirectWhatsAppReminder: (party: Party, includeAmount?: boolean) => void;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
}

export function MobileRemindersCenterCard({
  parties,
  onOpenParty,
  onDirectWhatsAppReminder,
  onUpdateParty,
}: MobileRemindersCenterCardProps) {
  const entries = useMemo(() => collectAllCustomerReminders(parties), [parties]);
  const dueCount = entries.filter((e) => e.isDueNow).length;

  const handleSnooze = async (party: Party, remId: string, minutes: number) => {
    const list = Array.isArray(party.customReminders) ? party.customReminders : [];
    const nextList = list.map((r) =>
      r.id === remId
        ? { ...r, enabled: true, snoozedUntilMs: Date.now() + minutes * 60_000, updatedAtMs: Date.now() }
        : r
    );
    await onUpdateParty(party.id, { customReminders: nextList });
  };

  return (
    <div className="bg-[#0d1117] text-slate-100 border border-[#D9B23B]/40 rounded-2xl p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-300">
            {dueCount > 0 ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
          </div>
          <div>
            <div className="text-sm font-extrabold text-[#F4D87B]">
              مركز إشعارات وتذكيرات الهاتف
            </div>
            <div className="text-[11px] text-slate-400">
              {entries.length} تذكير مسجّل • {dueCount} مستحق الآن
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void requestSystemNotificationPermission()}
            className="min-h-[38px] px-2.5 rounded-lg bg-slate-800 border border-slate-600 text-[10.5px] font-bold text-slate-200"
          >
            {getOsNotificationPermissionState() === 'granted' ? 'الإشعارات مفعّلة ✓' : 'تفعيل إشعارات الهاتف'}
          </button>
          <button
            type="button"
            onClick={() => {
              void requestSystemNotificationPermission().then(() => {
                dispatchSystemBarNotification(
                  '📞 تجربة إشعار مكالمة — AMH',
                  'تم التحقق بنجاح: ستظهر تذكيرات المكالمات والديون هنا في شريط إشعارات الهاتف مع صوت واهتزاز.',
                  {
                    kind: 'reminder',
                    tag: `amh-test-call-${Date.now()}`,
                    reminderKind: 'call',
                    requireInteraction: true,
                    vibrate: [200, 100, 200],
                  }
                );
              });
            }}
            className="min-h-[38px] px-2.5 rounded-lg bg-[#D9B23B]/20 border border-[#D9B23B]/45 text-[10.5px] font-bold text-[#F4D87B]"
          >
            تجربة إشعار
          </button>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="text-center text-xs text-slate-400 py-4 bg-[#161b22] rounded-xl border border-slate-800">
          لا توجد تذكيرات مكالمات أو واتساب مخصصة حالياً — أضف تذكيراً من داخل بطاقة أي عميل.
        </div>
      ) : (
        <div className="space-y-2 max-h-[340px] overflow-y-auto">
          {entries.map(({ party, reminder, isDueNow }) => (
            <div
              key={`${party.id}_${reminder.id}`}
              className={`rounded-xl border p-2.5 space-y-2 ${
                isDueNow
                  ? 'bg-amber-950/35 border-amber-400/60'
                  : 'bg-[#161b22] border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenParty(party)}
                  className="text-right min-w-0 flex-1"
                >
                  <div className="text-xs font-extrabold text-white truncate">
                    {reminder.kind === 'call' ? '📞' : '💬'} {party.name}
                  </div>
                  <div className="text-[10.5px] text-amber-200 font-mono-num mt-0.5">
                    {reminder.date} • {reminder.time} ({getReminderRepeatLabel(reminder.repeat, reminder.repeatDays)})
                  </div>
                  {reminder.note && (
                    <div className="text-[10.5px] text-slate-300 mt-0.5">{reminder.note}</div>
                  )}
                </button>
                {isDueNow && (
                  <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold shrink-0">
                    مستحق الآن
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {party.phone && (
                  <a
                    href={`tel:${party.phone}`}
                    className="min-h-[38px] px-3 rounded-lg bg-amber-400 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    <span>اتصال الآن</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onDirectWhatsAppReminder(party, reminder.includeAmount)}
                  className="min-h-[38px] px-3 rounded-lg bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>واتساب</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSnooze(party, reminder.id, 30)}
                  className="min-h-[38px] px-2.5 rounded-lg bg-slate-800 text-slate-200 text-[11px] font-bold"
                >
                  تأجيل 30د
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
