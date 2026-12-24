import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Clock,
  MessageSquare,
  Pause,
  Play,
  Send,
  Smartphone,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearAllSystemNotifications,
  dismissSystemNotification,
  getOsNotificationPermissionState,
  markAllNotificationsRead,
  markNotificationRead,
  requestSystemNotificationPermission,
  subscribeSystemNotifications,
  type SystemBarNotificationItem,
} from '../lib/systemNotifications';
import { AUTOTEXT_SIM_LABELS } from '../lib/autoTextEngine';
import { isPhoneDevice } from '../lib/appMode';
import type { GlobalAutoTextSchedulerController } from '../hooks/useGlobalAutoTextScheduler';
import type { NavSection } from '../types/amh';

interface Props {
  dueDebtorsCount: number;
  allDebtorsCount: number;
  overdueInstallmentsCount?: number;
  lowStockCount?: number;
  readyRepairsCount?: number;
  scheduler?: GlobalAutoTextSchedulerController;
  onNavigate?: (nav: NavSection) => void;
  onOpenDueReminders?: () => void;
  onSendReminderAllNow?: () => void;
}

export function NotificationBarWidget({
  dueDebtorsCount,
  allDebtorsCount,
  overdueInstallmentsCount = 0,
  lowStockCount = 0,
  readyRepairsCount = 0,
  scheduler,
  onNavigate,
  onOpenDueReminders,
  onSendReminderAllNow,
}: Props) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'reminders'>('all');
  const [items, setItems] = useState<SystemBarNotificationItem[]>([]);
  const [permState, setPermState] = useState(() => getOsNotificationPermissionState());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return subscribeSystemNotifications(setItems);
  }, []);

  useEffect(() => {
    if (!open) return;
    setPermState(getOsNotificationPermissionState());
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const unreadCount = useMemo(() => items.filter((i) => !i.read).length, [items]);
  const showSmsWidgets = isPhoneDevice();
  const activeRunnersCount =
    (scheduler?.activeRunner ? 1 : 0) +
    (showSmsWidgets && scheduler?.activeSmsRunner ? 1 : 0) +
    (scheduler?.pendingConfirmTask ? 1 : 0) +
    (showSmsWidgets && scheduler?.pendingSmsQueue?.length ? 1 : 0);

  const badgeCount = unreadCount + (scheduler?.pendingConfirmTask ? 1 : 0);

  const visibleItems = useMemo(() => {
    if (tab === 'reminders') {
      return items.filter((i) => i.kind === 'reminder');
    }
    return items;
  }, [items, tab]);

  const handleToggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        markAllNotificationsRead();
      }
      return next;
    });
  };

  const handleItemAction = (item: SystemBarNotificationItem) => {
    markNotificationRead(item.id);
    setOpen(false);
    if (item.actionKind === 'open_due_reminders' && onOpenDueReminders) {
      onOpenDueReminders();
      return;
    }
    if (item.navTarget && onNavigate) {
      onNavigate(item.navTarget);
      return;
    }
    if (item.actionKind === 'open_collections' && onNavigate) {
      onNavigate('collections');
    } else if (item.actionKind === 'open_installments' && onNavigate) {
      onNavigate('installments');
    } else if (item.actionKind === 'open_inventory' && onNavigate) {
      onNavigate('inventory');
    } else if (item.actionKind === 'open_maintenance' && onNavigate) {
      onNavigate('maintenance');
    }
  };

  const hasAnyReminderAlert =
    dueDebtorsCount > 0 ||
    overdueInstallmentsCount > 0 ||
    lowStockCount > 0 ||
    readyRepairsCount > 0 ||
    activeRunnersCount > 0;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggleOpen}
        aria-label="شريط الإشعارات والتذكيرات"
        title="شريط الإشعارات والتذكيرات"
        className={`relative h-9 px-2.5 text-[11px] font-bold border rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 touch-manipulation amh-header-btn ${
          badgeCount > 0 || dueDebtorsCount > 0
            ? 'border-[#D9B23B]/65 amh-gold-ink'
            : ''
        }`}
      >
        {badgeCount > 0 || hasAnyReminderAlert ? (
          <BellRing className="w-4 h-4 amh-gold-ink shrink-0" />
        ) : (
          <Bell className="w-4 h-4 amh-gold-ink shrink-0" />
        )}
        <span className="hidden md:inline">الإشعارات</span>
        {(badgeCount > 0 || dueDebtorsCount > 0) && (
          <span className="min-w-[17px] h-[16px] px-1 rounded-md bg-rose-600 text-white font-mono-num text-[9.5px] font-extrabold inline-flex items-center justify-center leading-none">
            {badgeCount > 0 ? badgeCount : dueDebtorsCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="amh-popover-enter amh-card absolute left-0 top-full mt-2 w-[350px] max-w-[94vw] rounded-2xl border shadow-2xl z-50 text-xs text-right overflow-hidden"
          dir="rtl"
        >
          {/* Header */}
          <div className="px-3.5 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="w-4 h-4 text-[#F0CF65] shrink-0" />
              <span className="font-display font-bold text-sm truncate">
                شريط الإشعارات والتذكيرات
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearAllSystemNotifications()}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                  title="مسح سجل الإشعارات"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* OS Notification Bar Permission Banner (if not yet granted) */}
          {permState === 'default' && (
            <div className="px-3.5 py-2 bg-sky-50 border-b border-sky-200 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-sky-950">
                فعّل إشعارات شريط الهاتف لتصلك كل التذكيرات في الأعلى
              </span>
              <button
                type="button"
                onClick={async () => {
                  const res = await requestSystemNotificationPermission();
                  setPermState(res);
                }}
                className="px-2.5 py-1 text-[11px] font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-lg shrink-0"
              >
                تفعيل الآن
              </button>
            </div>
          )}

          {/* Quick Live Reminders Summary Strip */}
          <div className="px-3.5 py-2.5 bg-amber-50/70 border-b border-amber-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-extrabold text-amber-950">
                ملخص التذكيرات الشاملة:
              </span>
              {onSendReminderAllNow && allDebtorsCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onSendReminderAllNow();
                  }}
                  className="px-2 py-1 text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-1"
                >
                  <BellRing className="w-3 h-3" />
                  <span>تذكير بالكل الآن</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {dueDebtorsCount > 0 && onOpenDueReminders && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenDueReminders();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                >
                  ديون مستحقة ({dueDebtorsCount})
                </button>
              )}
              {allDebtorsCount > 0 && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate('collections');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-bold"
                >
                  كل المدينين ({allDebtorsCount})
                </button>
              )}
              {overdueInstallmentsCount > 0 && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate('installments');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-900 font-bold"
                >
                  أقساط متأخرة ({overdueInstallmentsCount})
                </button>
              )}
              {lowStockCount > 0 && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate('inventory');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold"
                >
                  نواقص مخزون ({lowStockCount})
                </button>
              )}
              {readyRepairsCount > 0 && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate('maintenance');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 font-bold"
                >
                  صيانة نشطة ({readyRepairsCount})
                </button>
              )}
            </div>
          </div>

          {/* Active AutoText Runners / Pending Confirmation / SIM SMS Queue (moved here instead of floating over screen) */}
          {scheduler && (scheduler.pendingConfirmTask || scheduler.activeRunner || scheduler.activeSmsRunner || scheduler.pendingSmsQueue.length > 0) && (
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 space-y-2">
              {scheduler.pendingConfirmTask && (
                <div className="p-2.5 rounded-xl bg-amber-100 border border-amber-300 space-y-2">
                  <div className="font-bold text-amber-950 text-[11px]">
                    حان موعد المهمة ({scheduler.pendingConfirmTask.channel === 'sms' ? 'SMS' : 'واتساب'}): «{scheduler.pendingConfirmTask.title}»
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => scheduler.handleConfirmPendingTask('run')}
                      className="px-2.5 py-1 text-[11px] font-bold bg-emerald-600 text-white rounded-lg inline-flex items-center gap-1"
                    >
                      <Send className="w-3 h-3" /> إرسال الآن ({scheduler.pendingConfirmTask.recipients.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => scheduler.handleConfirmPendingTask('snooze15')}
                      className="px-2 py-1 text-[11px] font-bold bg-white border border-amber-400 text-amber-900 rounded-lg inline-flex items-center gap-1"
                    >
                      <Clock className="w-3 h-3" /> تأجيل 15د
                    </button>
                    <button
                      type="button"
                      onClick={() => scheduler.handleConfirmPendingTask('skip')}
                      className="px-2 py-1 text-[11px] font-bold bg-slate-200 text-slate-700 rounded-lg"
                    >
                      تخطي
                    </button>
                  </div>
                </div>
              )}

              {scheduler.activeRunner && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 font-bold text-emerald-950 text-[11px]">
                    <span className="truncate">واتساب: {scheduler.activeRunner.taskTitle}</span>
                    <span className="font-mono-num">
                      {scheduler.activeRunner.index + 1}/{scheduler.activeRunner.recipients.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        scheduler.handleRunnerControl(
                          scheduler.activeRunner?.paused ? 'resume' : 'pause'
                        )
                      }
                      className="px-2 py-1 text-[10px] font-bold bg-emerald-600 text-white rounded inline-flex items-center gap-1"
                    >
                      {scheduler.activeRunner.paused ? (
                        <>
                          <Play className="w-3 h-3" /> استئناف
                        </>
                      ) : (
                        <>
                          <Pause className="w-3 h-3" /> إيقاف مؤقت
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => scheduler.handleRunnerControl('stop')}
                      className="px-2 py-1 text-[10px] font-bold bg-rose-600 text-white rounded inline-flex items-center gap-1"
                    >
                      <Square className="w-3 h-3" /> إنهاء
                    </button>
                  </div>
                </div>
              )}

              {showSmsWidgets && scheduler.activeSmsRunner && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 font-bold text-sky-950 text-[11px]">
                    <span className="truncate inline-flex items-center gap-1">
                      <Smartphone className="w-3.5 h-3.5 text-sky-700" />
                      SMS ({AUTOTEXT_SIM_LABELS[scheduler.activeSmsRunner.simSlot]}):{' '}
                      {scheduler.activeSmsRunner.taskTitle}
                    </span>
                    <span className="font-mono-num">
                      {scheduler.activeSmsRunner.index + 1}/
                      {scheduler.activeSmsRunner.recipients.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        scheduler.handleSmsRunnerControl(
                          scheduler.activeSmsRunner?.paused ? 'resume' : 'pause'
                        )
                      }
                      className="px-2 py-1 text-[10px] font-bold bg-sky-700 text-white rounded inline-flex items-center gap-1"
                    >
                      {scheduler.activeSmsRunner.paused ? (
                        <>
                          <Play className="w-3 h-3" /> استئناف
                        </>
                      ) : (
                        <>
                          <Pause className="w-3 h-3" /> إيقاف مؤقت
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => scheduler.handleSmsRunnerControl('stop')}
                      className="px-2 py-1 text-[10px] font-bold bg-rose-600 text-white rounded inline-flex items-center gap-1"
                    >
                      <Square className="w-3 h-3" /> إنهاء
                    </button>
                  </div>
                </div>
              )}

              {showSmsWidgets && scheduler.pendingSmsQueue.length > 0 && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-sky-950">
                    <span>رسائل SMS جاهزة ({scheduler.pendingSmsQueue.length})</span>
                    <button
                      type="button"
                      onClick={scheduler.clearSmsQueue}
                      className="text-[10px] text-slate-500 hover:text-slate-900"
                    >
                      مسح
                    </button>
                  </div>
                  <div className="max-h-32 overflow-y-auto space-y-1">
                    {scheduler.pendingSmsQueue.slice(0, 5).map((smsItem) => (
                      <div
                        key={smsItem.id}
                        className="flex items-center justify-between gap-2 bg-white border border-sky-200 rounded-lg px-2 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate text-[11px]">
                            {smsItem.recipientName}
                          </div>
                          <div className="text-[10px] font-mono-num text-slate-500" dir="ltr">
                            {smsItem.phone}
                          </div>
                        </div>
                        <a
                          href={smsItem.smsUrl}
                          onClick={() => void scheduler.handleMarkSmsQueueItemSent(smsItem)}
                          className="px-2 py-1 text-[10px] font-bold bg-sky-700 text-white rounded inline-flex items-center gap-1 shrink-0"
                        >
                          <MessageSquare className="w-3 h-3" /> إرسال
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Filter Tabs */}
          <div className="px-3 py-1.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setTab('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  tab === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                الكل ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('reminders')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  tab === 'reminders'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                التذكيرات ({items.filter((i) => i.kind === 'reminder').length})
              </button>
            </div>
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => markAllNotificationsRead()}
                className="text-[10px] font-semibold text-sky-700 hover:underline inline-flex items-center gap-1"
              >
                <CheckCheck className="w-3 h-3" />
                <span>قراءة الكل</span>
              </button>
            )}
          </div>

          {/* Notification Items List */}
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 bg-white">
            {visibleItems.length === 0 ? (
              <div className="py-8 px-4 text-center text-slate-400 text-xs">
                لا توجد إشعارات جديدة حالياً — ستظهر كل التذكيرات والتنبيهات هنا وفي شريط إشعارات الهاتف.
              </div>
            ) : (
              visibleItems.map((item) => {
                const isClickable =
                  Boolean(item.navTarget) ||
                  (item.actionKind && item.actionKind !== 'none');
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (isClickable) handleItemAction(item);
                    }}
                    className={`px-3.5 py-2.5 flex items-start justify-between gap-2 transition-colors ${
                      isClickable ? 'cursor-pointer hover:bg-slate-50' : ''
                    } ${!item.read ? 'bg-amber-50/40' : ''}`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 text-[11.5px] truncate">
                          {item.title}
                        </span>
                        <span className="text-[10px] font-mono-num text-slate-400 shrink-0">
                          {item.createdAt}
                        </span>
                      </div>
                      {item.body && (
                        <p className="text-[11px] text-slate-600 leading-relaxed break-words">
                          {item.body}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissSystemNotification(item.id);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-700 shrink-0"
                      aria-label="حذف الإشعار"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
