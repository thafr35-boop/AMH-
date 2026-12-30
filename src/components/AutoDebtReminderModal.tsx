import { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  Clock,
  MessageCircle,
  MessageSquare,
  Send,
  SkipForward,
  X,
} from 'lucide-react';
import {
  buildCustomerDebtReminderMessage,
  buildSmsUrl,
  openInstalledWhatsAppApp,
} from '../lib/whatsapp';
import {
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  sendBackgroundWaBatch,
  sendBackgroundWaMessage,
  subscribeBackgroundWaStatus,
  subscribeStrictBackgroundWaOnly,
  type BackgroundWaStatus,
} from '../lib/whatsappBackgroundClient';
import { requestSendConfirmation } from '../lib/preSendConfirmBus';
import { suppressBeforeUnloadTemporarily } from '../lib/navigationSafety';
import { BackgroundWhatsAppPanel } from './BackgroundWhatsAppPanel';
import { isPhoneDevice } from '../lib/appMode';
import { computePartyMultiCurrencyStatement } from '../lib/multiCurrencyStatement';
import {
  extractLocalDateKey,
  hasDailyWaDispatchedKey,
} from '../lib/autoTextEngine';
import { normalizeWhatsAppPhone } from '../lib/whatsapp';
import {
  addDaysISO,
  computeNextReminderDate,
  DEBT_CHANNEL_LABELS,
  DEBT_FREQUENCY_LABELS,
  formatMoney,
  Invoice,
  Party,
  realTodayISO,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  dueCustomers: Party[];
  parties?: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  onMarkDispatched: (party: Party) => Promise<void>;
  onSnoozeTomorrow: (party: Party) => Promise<void>;
  onOpenCollections?: () => void;
  onClose: () => void;
}

export function AutoDebtReminderModal({
  dueCustomers,
  parties,
  invoices,
  vouchers,
  settings,
  onMarkDispatched,
  onSnoozeTomorrow,
  onOpenCollections,
  onClose,
}: Props) {
  const [queueIds, setQueueIds] = useState<string[]>(() => dueCustomers.map((c) => c.id));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [sentCount, setSentCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [bgStatus, setBgStatus] = useState<BackgroundWaStatus>(() => getCachedBackgroundWaStatus());
  const [strictBgOnly, setStrictBgOnly] = useState<boolean>(() => getStrictBackgroundWaOnly());
  const [showInlineLinker, setShowInlineLinker] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeBackgroundWaStatus(setBgStatus);
    const unsubStrict = subscribeStrictBackgroundWaOnly(setStrictBgOnly);
    void fetchBackgroundWaStatus();
    return () => {
      unsub();
      unsubStrict();
    };
  }, []);

  const countryCode = settings.whatsappCountryCode || '967';
  const today = todayISO();

  const queueCustomers = useMemo(
    () =>
      queueIds
        .map((id) => dueCustomers.find((c) => c.id === id))
        .filter((c): c is Party => Boolean(c)),
    [queueIds, dueCustomers]
  );

  const activeCustomer = queueCustomers[currentIndex] || queueCustomers[0] || null;
  const todayReal = realTodayISO();

  const activeCurrencySummaries = useMemo(() => {
    if (!activeCustomer) return [];
    return computePartyMultiCurrencyStatement(activeCustomer, invoices || [], vouchers || [], settings, {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties: parties || dueCustomers,
    }).currencySummaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
  }, [activeCustomer, invoices, vouchers, settings, parties, dueCustomers]);

  const activeAlreadySentToday = useMemo(() => {
    if (!activeCustomer) return false;
    if (extractLocalDateKey(activeCustomer.lastReminderSentAt) === todayReal) return true;
    const normPhone = normalizeWhatsAppPhone(activeCustomer.phone || '', countryCode);
    return hasDailyWaDispatchedKey(todayReal, [
      `party:${activeCustomer.id}`,
      ...(normPhone ? [`phone:${normPhone}`] : []),
    ]);
  }, [activeCustomer, todayReal, countryCode]);

  const defaultMessage = useMemo(
    () =>
      activeCustomer
        ? buildCustomerDebtReminderMessage(activeCustomer, settings, undefined, {
            invoices,
            vouchers,
            parties: parties || dueCustomers,
          })
        : '',
    [activeCustomer, settings, invoices, vouchers, parties, dueCustomers]
  );

  const [draftMessage, setDraftMessage] = useState(defaultMessage);

  useEffect(() => {
    setDraftMessage(defaultMessage);
  }, [defaultMessage]);

  const advanceOrFinish = (removedId?: string) => {
    if (removedId) {
      setQueueIds((prev) => {
        const next = prev.filter((id) => id !== removedId);
        if (currentIndex >= next.length) {
          setCurrentIndex(Math.max(0, next.length - 1));
        }
        return next;
      });
    } else if (queueCustomers.length > 1) {
      setCurrentIndex((prev) => (prev + 1) % queueCustomers.length);
    }
  };

  const handleSendWhatsApp = async (customer: Party, allowManualFallback = false) => {
    if (isPhoneDevice()) {
      openInstalledWhatsAppApp(customer.phone || '', draftMessage, countryCode);
      setSentCount((n) => n + 1);
      advanceOrFinish(customer.id);
      return;
    }
    setBusy(true);
    setStatusNotice(null);
    try {
      let currentBg = getCachedBackgroundWaStatus();
      if (!currentBg.connected) {
        currentBg = await fetchBackgroundWaStatus();
      }
      if (currentBg.connected || currentBg.hasSavedSession) {
        const res = await sendBackgroundWaMessage(customer.phone || '', draftMessage, countryCode, {
          recipientLabel: customer.name,
          title: `هل تريد إرسال تذكير واتساب إلى ${customer.name}؟`,
        });
        if (res.cancelledByUser) {
          setStatusNotice(`تم إلغاء الإرسال إلى ${customer.name} بناءً على اختيارك.`);
          return;
        }
        if (!res.ok) {
          setStatusNotice(`تعذر الإرسال التلقائي إلى ${customer.name}: ${res.error || 'تحقق من الرقم'}`);
          return;
        }
        await onMarkDispatched(customer);
        setSentCount((n) => n + 1);
        setStatusNotice(`تم الإرسال تلقائياً بالخلفية إلى ${customer.name} بدون فتح واتساب ✓`);
        advanceOrFinish(customer.id);
        return;
      }

      if (!allowManualFallback && getStrictBackgroundWaOnly()) {
        setShowInlineLinker(true);
        setStatusNotice(
          'تم منع فتح تطبيق واتساب لأن وضع الإرسال الصامت بالخلفية مفعّل — اربط رقمك مرة واحدة هنا (برمز 8 أرقام أو QR) للإرسال بالخلفية بدون فتح واتساب.'
        );
        return;
      }

      const approvedManual = await requestSendConfirmation({
        channel: 'whatsapp',
        channelLabel: 'واتساب',
        title: `هل تريد إرسال تذكير واتساب إلى ${customer.name}؟`,
        recipientLabel: customer.name,
        recipientPhone: customer.phone || '',
        previewText: draftMessage,
        isAutomatic: false,
      });
      if (!approvedManual) {
        setStatusNotice(`تم إلغاء الإرسال إلى ${customer.name}.`);
        return;
      }

      openInstalledWhatsAppApp(customer.phone || '', draftMessage, countryCode);
      await onMarkDispatched(customer);
      setSentCount((n) => n + 1);
      advanceOrFinish(customer.id);
    } finally {
      setBusy(false);
    }
  };

  const handleSendAllSilently = async () => {
    if (queueCustomers.length === 0) return;
    const items = queueCustomers.map((c) => ({
      id: c.id,
      partyId: c.id,
      name: c.name,
      phone: c.phone || '',
      message: buildCustomerDebtReminderMessage(c, settings, undefined, {
        invoices,
        vouchers,
        parties: parties || dueCustomers,
      }),
    }));
    const approvedBatch = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'إرسال جماعي عبر واتساب',
      title: `هل تريد إرسال تذكيرات واتساب إلى (${queueCustomers.length}) عميل؟`,
      recipientLabel:
        queueCustomers.length === 1 ? queueCustomers[0].name : `${queueCustomers.length} عميل`,
      recipientPhone: queueCustomers.length === 1 ? queueCustomers[0].phone || '' : undefined,
      recipientCount: queueCustomers.length,
      recipientsPreview: queueCustomers
        .slice(0, 5)
        .map((c) => `${c.name}${c.phone ? ` (${c.phone})` : ''}`),
      previewText: items[0]?.message || draftMessage,
      isAutomatic: false,
    });
    if (!approvedBatch) {
      setStatusNotice('تم إلغاء الإرسال الجماعي بناءً على اختيارك.');
      return;
    }

    setBusy(true);
    setStatusNotice(`جارٍ الإرسال التلقائي بالخلفية لـ ${queueCustomers.length} عميل بدون فتح واتساب...`);
    try {
      const res = await sendBackgroundWaBatch(items, countryCode, 3, { skipConfirm: true });
      const sentIds = new Set<string>();
      for (const r of res.results || []) {
        if (r.ok && r.partyId) {
          sentIds.add(r.partyId);
          const p = queueCustomers.find((c) => c.id === r.partyId);
          if (p) {
            try {
              await onMarkDispatched(p);
            } catch {
              // continue
            }
          }
        }
      }
      if (sentIds.size > 0) {
        setSentCount((n) => n + sentIds.size);
        setQueueIds((prev) => prev.filter((id) => !sentIds.has(id)));
      }
      setStatusNotice(
        res.ok
          ? `تم الإرسال التلقائي بالخلفية بنجاح لـ ${res.sentCount} عميل (وفشل ${res.failedCount}) بدون فتح واتساب ✓`
          : res.error || 'تعذر الإرسال الجماعي بالخلفية.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSentSms = async (customer: Party) => {
    setBusy(true);
    try {
      await onMarkDispatched(customer);
      setSentCount((n) => n + 1);
      advanceOrFinish(customer.id);
    } finally {
      setBusy(false);
    }
  };

  const handleSnooze = async (customer: Party) => {
    setBusy(true);
    try {
      await onSnoozeTomorrow(customer);
      advanceOrFinish(customer.id);
    } finally {
      setBusy(false);
    }
  };

  if (!activeCustomer) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print">
        <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
            <Check className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              تم الانتهاء من تذكيرات العملاء المستحقة اليوم
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {sentCount > 0
                ? `تم إرسال وجدولة الموعد القادم لـ ${sentCount} عميل بنجاح.`
                : 'لا توجد رسائل تذكير متبقية في القائمة حالياً.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs font-semibold bg-sky-700 text-white rounded-lg hover:bg-sky-800"
          >
            إغلاق
          </button>
        </div>
      </div>
    );
  }

  const freq = activeCustomer.debtReminderFrequency || 'daily';
  const channel = activeCustomer.debtReminderChannel || 'whatsapp';
  const smsUrl = buildSmsUrl(activeCustomer.phone || '', draftMessage, countryCode);
  const nextScheduled = computeNextReminderDate(today, freq) || addDaysISO(today, 1);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto no-print">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-emerald-200 bg-emerald-50/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-slate-900">
                إرسال إشعارات التذكير النصية للعملاء
              </h3>
              <p className="text-[11px] text-emerald-900">
                العميل {currentIndex + 1} من {queueCustomers.length} متبقٍ
                {sentCount > 0 ? ` · تم إرسال ${sentCount}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-white/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* Customer Summary Box */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-display text-sm font-bold text-slate-900">
                {activeCustomer.name}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                <span className="font-mono-num" dir="ltr">
                  {activeCustomer.phone || 'بدون رقم هاتف'}
                </span>
                <span>·</span>
                <span>الجدول: {DEBT_FREQUENCY_LABELS[freq]}</span>
                <span>·</span>
                <span>القناة: {DEBT_CHANNEL_LABELS[channel]}</span>
              </div>
            </div>
            <div className="text-left">
              <div className="text-[10px] text-slate-500 flex items-center justify-end gap-1.5">
                <span>المبلغ المتبقي عليه</span>
                {activeAlreadySentToday && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                    أُرسل اليوم
                  </span>
                )}
              </div>
              {activeCurrencySummaries.length > 0 ? (
                <div className="flex flex-col items-end gap-0.5">
                  {activeCurrencySummaries.map((s) => (
                    <div
                      key={s.currency}
                      className={`font-display font-mono-num text-sm font-bold ${
                        s.closingBalance > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                      dir="ltr"
                    >
                      {formatMoney(Math.abs(s.closingBalance), s.currency)}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="font-display font-mono-num text-base font-bold text-slate-600" dir="ltr">
                  {formatMoney(activeCustomer.balance, settings.baseCurrency)}
                </div>
              )}
            </div>
          </div>

          {/* Editable Pre-filled Text-Only Message */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="font-semibold text-slate-800">
                نص رسالة التذكير (نصية فقط — بدون صور):
              </label>
              <span className="text-[10px] text-slate-500 font-mono-num" dir="ltr">
                القادم: {nextScheduled}
              </span>
            </div>
            <textarea
              rows={8}
              value={draftMessage}
              onChange={(e) => setDraftMessage(e.target.value)}
              className="w-full px-3 py-2.5 text-xs leading-relaxed bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {statusNotice && (
            <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
              {statusNotice}
            </div>
          )}

          {!bgStatus.connected && (
            <BackgroundWhatsAppPanel
              compact
              defaultExpanded={showInlineLinker || strictBgOnly}
              defaultPhone={settings.companyPhone || '+967771418679'}
              panelId="amh-reminder-modal-bg-wa-panel"
            />
          )}

          {/* Direct Action Buttons */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSendWhatsApp(activeCustomer, false)}
              className="flex-1 px-4 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <MessageCircle className="w-4 h-4" />
              <span>
                {bgStatus.connected
                  ? 'إرسال تلقائي بالخلفية (بدون فتح واتساب) والتالي'
                  : 'ربط وإرسال بالخلفية (بدون فتح واتساب)'}
              </span>
              <Send className="w-3.5 h-3.5" />
            </button>

            {!bgStatus.connected && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendWhatsApp(activeCustomer, true)}
                className="px-3.5 py-2.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                <span>فتح واتساب يدوياً</span>
              </button>
            )}

            {bgStatus.connected && queueCustomers.length > 1 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendAllSilently()}
                className="px-4 py-2.5 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>إرسال الكل بالخلفية ({queueCustomers.length})</span>
              </button>
            )}

            {isPhoneDevice() && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void requestSendConfirmation({
                    channel: 'sms',
                    channelLabel: 'رسالة نصية SMS',
                    title: `هل تريد إرسال رسالة SMS إلى ${activeCustomer.name}؟`,
                    recipientLabel: activeCustomer.name,
                    recipientPhone: activeCustomer.phone || '',
                    previewText: draftMessage,
                    isAutomatic: false,
                  }).then((approved) => {
                    if (!approved) return;
                    suppressBeforeUnloadTemporarily(3000);
                    window.location.href = smsUrl;
                    void handleSentSms(activeCustomer);
                  });
                }}
                className="px-4 py-2.5 text-xs font-semibold bg-slate-800 hover:bg-slate-900 text-white rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <MessageSquare className="w-4 h-4" />
                <span>إرسال SMS</span>
              </button>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSnooze(activeCustomer)}
              className="px-3 py-1.5 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Clock className="w-3.5 h-3.5 text-amber-600" />
              <span>تأجيل للغد</span>
            </button>
            {queueCustomers.length > 1 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => advanceOrFinish()}
                className="px-3 py-1.5 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>تخطي للتالي</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {onOpenCollections && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCollections();
                }}
                className="px-3 py-1.5 text-[11px] font-medium text-sky-700 hover:text-sky-900 underline whitespace-nowrap"
              >
                تعديل القالب والجدولة
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
