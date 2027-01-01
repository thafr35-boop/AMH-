import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  FolderArchive,
  Loader2,
  MessageCircle,
  Receipt,
  RefreshCw,
  Send,
  Settings2,
  Trash2,
  Wrench,
  BookOpen,
  CalendarClock,
  AlertCircle,
} from 'lucide-react';
import { DailyReportController } from '../../hooks/useDailyReportScheduler';
import { isPhoneDevice } from '../../lib/appMode';
import { OperationTimeBadge } from '../OperationTimeBadge';
import {
  DEFAULT_DAILY_REPORT_WHATSAPP,
  extractDailyReportData,
} from '../../lib/dailyReportPdf';
import {
  BackgroundWaStatus,
  connectBackgroundWa,
  fetchBackgroundWaStatus,
  subscribeBackgroundWaStatus,
} from '../../lib/whatsappBackgroundClient';
import {
  addDaysISO,
  CASHBOX_LABELS,
  CURRENCY_NAMES,
  formatMoney,
  InstallmentContract,
  INVOICE_TYPE_LABELS,
  Invoice,
  PAYMENT_METHOD_LABELS,
  REPAIR_CARD_TYPE_LABELS,
  REPAIR_STATUS_LABELS,
  RepairCard,
  todayISO,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../../types/amh';

interface Props {
  dateISO: string;
  onDateChange: (nextDate: string) => void;
  invoices: Invoice[];
  repairs: RepairCard[];
  vouchers: Voucher[];
  installments: InstallmentContract[];
  settings: WorkspaceSettings;
  controller: DailyReportController;
  onOpenInvoice?: (inv: Invoice) => void;
  onOpenRepair?: (rep: RepairCard) => void;
  onOpenVoucher?: (voucher: Voucher) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DailyComprehensiveReportPanel({
  dateISO,
  onDateChange,
  invoices,
  repairs,
  vouchers,
  installments,
  settings,
  controller,
  onOpenInvoice,
  onOpenRepair,
  onOpenVoucher,
}: Props) {
  const [waStatus, setWaStatus] = useState<BackgroundWaStatus | null>(null);
  const [reconnectingWa, setReconnectingWa] = useState(false);
  const [showAutoConfig, setShowAutoConfig] = useState(true);

  useEffect(() => {
    const unsub = subscribeBackgroundWaStatus((st) => setWaStatus(st));
    void fetchBackgroundWaStatus();
    return unsub;
  }, []);

  const report = useMemo(
    () =>
      extractDailyReportData(dateISO, {
        invoices,
        repairs,
        vouchers,
        installments,
        settings,
      }),
    [dateISO, invoices, repairs, vouchers, installments, settings]
  );

  const baseCur = settings.baseCurrency || 'YER';
  const targetPhone = controller.prefs.targetPhone || DEFAULT_DAILY_REPORT_WHATSAPP;
  const alreadySentForDate = Boolean(controller.prefs.lastSentDates[report.dateISO]);

  return (
    <div className="space-y-5 amh-report-scope amh-executive-reports">
      {/* Top Action & Date Navigation Card */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-xl font-extrabold text-slate-900">
                التقرير اليومي الشامل المفصّل (PDF + إرسال واتساب)
              </h2>
              <span className="px-2.5 py-0.5 text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200 rounded-md font-mono-num">
                {report.arabicWeekday ? `يوم ${report.arabicWeekday} — ` : ''}
                {report.dateISO}
              </span>
              {report.hijriDate && (
                <span className="text-[11px] text-slate-500 font-medium">
                  ({report.hijriDate})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              يجمع كل حركة يومية بتفصيلها الكامل (كل فاتورة وأصنافها، كل بطاقة صيانة وقطعها، كل سند وسطور قيده) مع كتابة تاريخ اليوم في ملف PDF وحفظه على الجهاز وإرساله إلى واتسابك{' '}
              <span className="font-mono-num font-bold text-emerald-700" dir="ltr">
                {targetPhone}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={controller.running}
              onClick={() =>
                void controller.runReportForDate(report.dateISO, {
                  downloadToDevice: true,
                  sendToWhatsApp: false,
                })
              }
              className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-lg flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              {controller.running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>حفظ PDF على الجهاز</span>
            </button>

            <button
              type="button"
              disabled={controller.running}
              onClick={() =>
                void controller.runReportForDate(report.dateISO, {
                  downloadToDevice: true,
                  sendToWhatsApp: true,
                  allowInteractiveFallback: true,
                })
              }
              className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shadow-xs"
            >
              {controller.running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>حفظ PDF + إرسال لواتساب ({targetPhone})</span>
            </button>
          </div>
        </div>

        {/* Date Picker & Quick Day Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-4 h-4 text-sky-700" />
            <label className="text-xs font-semibold text-slate-700">تاريخ التقرير:</label>
            <button
              type="button"
              onClick={() => onDateChange(addDaysISO(dateISO, -1))}
              className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              title="اليوم السابق"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={dateISO}
              onChange={(e) => onDateChange(e.target.value || todayISO())}
              className="px-3 py-1.5 text-xs font-mono-num font-bold bg-white border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              onClick={() => onDateChange(addDaysISO(dateISO, 1))}
              className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              title="اليوم التالي"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onDateChange(todayISO())}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border ${
                dateISO === todayISO()
                  ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => onDateChange(addDaysISO(todayISO(), -1))}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border ${
                dateISO === addDaysISO(todayISO(), -1)
                  ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              أمس
            </button>
          </div>

          <div className="flex items-center gap-2">
            {alreadySentForDate && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-3.5 h-3.5" />
                تم الإرسال للواتساب لهذا اليوم
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowAutoConfig((p) => !p)}
              className="px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg flex items-center gap-1.5"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>إعدادات الإرسال اليومي التلقائي</span>
            </button>
          </div>
        </div>

        {/* Status Feedback Banner */}
        {controller.statusBanner && (
          <div
            className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
              controller.statusBanner.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : controller.statusBanner.kind === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
            }`}
          >
            <div className="flex items-center gap-2 font-medium">
              {controller.statusBanner.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{controller.statusBanner.text}</span>
            </div>
            <div className="flex items-center gap-2">
              {controller.statusBanner.whatsappUrl && (
                <a
                  href={controller.statusBanner.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-md inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>فتح واتساب وإرسال الملخص</span>
                </a>
              )}
              <button
                type="button"
                onClick={controller.clearBanner}
                className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md text-slate-700"
              >
                إغلاق
              </button>
            </div>
          </div>
        )}

        {/* Automatic Daily Schedule Configuration Panel */}
        {showAutoConfig && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-emerald-700" />
                <span className="text-xs font-bold text-slate-900">
                  الجدولة اليومية التلقائية (حفظ PDF على الجهاز + إرسال تلقائي لواتساب)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2 py-0.5 text-[11px] font-bold rounded-md border ${
                    waStatus?.connected
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {waStatus?.connected
                    ? `واتساب بالخلفية متصل (${waStatus.connectedPhone || 'جاهز للإرسال الصامت'})`
                    : 'واتساب بالخلفية غير متصل حالياً'}
                </span>
                {!waStatus?.connected && (
                  <button
                    type="button"
                    disabled={reconnectingWa}
                    onClick={async () => {
                      setReconnectingWa(true);
                      try {
                        await connectBackgroundWa({ reset: false });
                        await fetchBackgroundWaStatus();
                      } finally {
                        setReconnectingWa(false);
                      }
                    }}
                    className="px-2.5 py-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3 h-3 ${reconnectingWa ? 'animate-spin' : ''}`} />
                    <span>{reconnectingWa ? 'جارٍ إعادة الربط...' : 'إعادة الربط واتساب الآن'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  رقم واتساب استلام التقرير اليومي
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={controller.prefs.targetPhone}
                  onChange={(e) => controller.updatePrefs({ targetPhone: e.target.value })}
                  placeholder="+967771418679"
                  className="w-full px-3 py-1.5 font-mono-num font-bold bg-white border border-slate-300 rounded-lg text-left"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    وقت الإرسال التلقائي{' '}
                    <span className="text-[10px] text-amber-700 font-bold">
                      ({isPhoneDevice() ? 'التعديل من الهاتف' : 'تعديل الوقت عبر الهاتف فقط'})
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!isPhoneDevice()}
                    onClick={() => {
                      if (isPhoneDevice()) controller.updatePrefs({ scheduleTime: '23:59' });
                    }}
                    className={`px-1.5 py-0.5 text-[10px] font-bold rounded border disabled:opacity-50 disabled:cursor-not-allowed ${
                      controller.prefs.scheduleTime === '23:59'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    }`}
                    title={
                      isPhoneDevice()
                        ? 'تعيين إلى الساعة 24 (23:59 آخر دقيقة في اليوم)'
                        : 'تعديل وقت الجدولة متاح عبر الهاتف فقط'
                    }
                  >
                    23:59 (آخر دقيقة)
                  </button>
                </div>
                <input
                  type="time"
                  dir="ltr"
                  disabled={!isPhoneDevice()}
                  value={controller.prefs.scheduleTime}
                  onChange={(e) => {
                    if (isPhoneDevice()) {
                      controller.updatePrefs({ scheduleTime: e.target.value || '23:59' });
                    }
                  }}
                  title={
                    isPhoneDevice()
                      ? 'تعديل وقت الإرسال التلقائي'
                      : 'تعديل الوقت متاح عبر الهاتف فقط (يُرسل تلقائياً من الكمبيوتر)'
                  }
                  className="w-full px-3 py-1.5 font-mono-num font-bold bg-white border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                />
              </div>

              <label className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={controller.prefs.enabled}
                  onChange={(e) => controller.updatePrefs({ enabled: e.target.checked })}
                  className="w-4 h-4 accent-emerald-600"
                />
                <div>
                  <div className="font-bold text-slate-800">تفعيل التقرير التلقائي يومياً</div>
                  <div className="text-[10px] text-slate-500">يحفظ ويرسل PDF تلقائياً كل يوم</div>
                </div>
              </label>

              <label className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={controller.prefs.autoDownloadFile}
                  onChange={(e) =>
                    controller.updatePrefs({ autoDownloadFile: e.target.checked })
                  }
                  className="w-4 h-4 accent-sky-600"
                />
                <div>
                  <div className="font-bold text-slate-800">تنزيل PDF على الجهاز تلقائياً</div>
                  <div className="text-[10px] text-slate-500">حفظ فوري في التنزيلات + الأرشيف</div>
                </div>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border-2 border-sky-200 rounded-xl p-4 sm:p-5 shadow-xs">
          <div className="text-sm font-bold text-slate-600 flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-sky-600" />
            <span>فواتير اليوم وأصنافها</span>
          </div>
          <div className="font-mono-num text-2xl sm:text-3xl font-extrabold text-sky-900 mt-1.5">
            {report.invoices.length} <span className="text-sm font-bold text-slate-500">فاتورة</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            إجمالي الأصناف المفصّلة: <strong className="font-mono-num">{report.totalInvoiceItemsCount}</strong>
          </div>
        </div>

        <div className="bg-white border-2 border-violet-200 rounded-xl p-4 sm:p-5 shadow-xs">
          <div className="text-sm font-bold text-slate-600 flex items-center gap-1.5">
            <Wrench className="w-4 h-4 text-violet-600" />
            <span>ورشة الصيانة اليوم</span>
          </div>
          <div className="font-mono-num text-2xl sm:text-3xl font-extrabold text-violet-900 mt-1.5">
            {report.repairs.length} <span className="text-sm font-bold text-slate-500">بطاقة</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">استلام / تحديث / تسليم</div>
        </div>

        <div className="bg-white border-2 border-emerald-200 rounded-xl p-4 sm:p-5 shadow-xs">
          <div className="text-sm font-bold text-slate-600 flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-emerald-600" />
            <span>الأسناد والقيود اليوم</span>
          </div>
          <div className="font-mono-num text-2xl sm:text-3xl font-extrabold text-emerald-900 mt-1.5">
            {report.vouchers.length} <span className="text-sm font-bold text-slate-500">سند</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            سطور القيود: <strong className="font-mono-num">{report.totalVoucherLinesCount}</strong>
          </div>
        </div>

        <div className="bg-white border-2 border-amber-200 rounded-xl p-4 sm:p-5 shadow-xs">
          <div className="text-sm font-bold text-slate-600 flex items-center gap-1.5">
            <CalendarClock className="w-4 h-4 text-amber-600" />
            <span>حركات التقسيط</span>
          </div>
          <div className="font-mono-num text-2xl sm:text-3xl font-extrabold text-amber-900 mt-1.5">
            {report.installmentEvents.length} <span className="text-sm font-bold text-slate-500">حركة</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            المجموع الكلي: <strong className="font-mono-num">{report.totalMovementsCount}</strong> حركة
          </div>
        </div>
      </div>

      {/* Multi-Currency Financial & Cashboxes Summary */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between text-sm">
          <span className="font-display font-extrabold">
            ملخص الحركة المالية والصناديق بتاريخ {report.dateISO} (بكل عملة على حدة بدون خلط)
          </span>
          <span className="font-mono-num text-slate-300 font-bold">{report.arabicWeekday}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-3 text-right font-bold">العملة</th>
                <th className="py-2.5 px-3 text-left font-bold">صافي المبيعات</th>
                <th className="py-2.5 px-3 text-left font-bold">صافي المشتريات</th>
                <th className="py-2.5 px-3 text-left font-bold">المقبوضات</th>
                <th className="py-2.5 px-3 text-left font-bold">المدفوعات</th>
                <th className="py-2.5 px-3 text-left font-bold">الصندوق</th>
                <th className="py-2.5 px-3 text-left font-bold">البنوك والمحافظ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.currencySummaries.map((cs) => (
                <tr key={cs.currency}>
                  <td className="py-2.5 px-3 font-bold text-slate-900">
                    {CURRENCY_NAMES[cs.currency]}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono-num font-bold text-emerald-700" dir="ltr">
                    {formatMoney(cs.salesTotal - cs.salesReturnTotal, cs.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono-num font-bold text-rose-700" dir="ltr">
                    {formatMoney(cs.purchasesTotal - cs.purchasesReturnTotal, cs.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-emerald-700" dir="ltr">
                    {formatMoney(cs.receiptsTotal, cs.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-rose-700" dir="ltr">
                    {formatMoney(cs.paymentsTotal, cs.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono-num font-bold text-slate-900" dir="ltr">
                    {formatMoney(cs.netCashMain, cs.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-left font-mono-num font-bold text-sky-700" dir="ltr">
                    {formatMoney(cs.netCashBank, cs.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 1: Detailed Invoices & Every Line Item */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] flex items-center justify-between text-sm">
          <span className="font-display font-bold">
            أولاً: الفواتير وتفصيل كل فاتورة وأصنافها ({report.invoices.length} فاتورة)
          </span>
          <span className="font-mono-num text-sky-100">{report.dateISO}</span>
        </div>

        {report.invoices.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            لا توجد فواتير مسجلة بتاريخ {report.dateISO}.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {report.invoices.map((inv) => (
              <div key={inv.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-bold text-sky-950">
                      {INVOICE_TYPE_LABELS[inv.invoiceType]} ·{' '}
                      <span className="font-mono-num">{inv.invoiceNo}</span> · الطرف:{' '}
                      <span>{inv.partyName}</span>
                      {inv.partyPhone && (
                        <span className="font-mono-num text-slate-500 mr-1" dir="ltr">
                          ({inv.partyPhone})
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>الدفع: {PAYMENT_METHOD_LABELS[inv.paymentMethod]}</span>
                      <span>المستودع: {WAREHOUSE_LABELS[inv.warehouse]}</span>
                      {inv.cashbox && <span>الصندوق: {CASHBOX_LABELS[inv.cashbox]}</span>}
                      <span>العملة: {inv.currency}</span>
                      {inv.recordedBy && <span>المسجّل: {inv.recordedBy}</span>}
                      <OperationTimeBadge
                        createdAt={inv.createdAt}
                        updatedAt={inv.updatedAt}
                        referenceDate={inv.date}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {onOpenInvoice && (
                      <button
                        type="button"
                        onClick={() => onOpenInvoice(inv)}
                        className="no-print px-2.5 py-1 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <FileText className="w-3 h-3" />
                        <span>فتح الفاتورة</span>
                      </button>
                    )}
                    <div className="text-left font-mono-num" dir="ltr">
                      <div className="text-sm font-extrabold text-slate-900">
                        {formatMoney(inv.total, inv.currency)}
                      </div>
                      <div className="text-[11px]">
                        <span className="text-emerald-700">
                          مدفوع: {formatMoney(inv.paidAmount, inv.currency)}
                        </span>
                        {' · '}
                        <span className={inv.remainingAmount > 0 ? 'text-rose-700 font-bold' : 'text-slate-500'}>
                          متبقي: {formatMoney(inv.remainingAmount, inv.currency)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border border-slate-200">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                        <th className="py-1.5 px-2.5 text-center w-10">#</th>
                        <th className="py-1.5 px-2.5 text-right">اسم الصنف</th>
                        <th className="py-1.5 px-2.5 text-center">الرمز / IMEI</th>
                        <th className="py-1.5 px-2.5 text-center">الكمية</th>
                        <th className="py-1.5 px-2.5 text-left">سعر الوحدة</th>
                        <th className="py-1.5 px-2.5 text-left">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {inv.items.map((it, idx) => (
                        <tr key={`${inv.id}_it_${idx}`}>
                          <td className="py-1.5 px-2.5 text-center font-mono-num text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900">{it.name}</td>
                          <td className="py-1.5 px-2.5 text-center font-mono-num text-slate-600">
                            {it.imei || it.sku || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-center font-mono-num font-bold">
                            {it.qty}
                          </td>
                          <td className="py-1.5 px-2.5 text-left font-mono-num" dir="ltr">
                            {formatMoney(it.unitPrice, inv.currency)}
                          </td>
                          <td className="py-1.5 px-2.5 text-left font-mono-num font-bold text-slate-900" dir="ltr">
                            {formatMoney(it.total, inv.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(inv.discount || inv.tax || inv.notes) && (
                  <div className="text-[11px] bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5 text-amber-900 flex flex-wrap gap-x-4 gap-y-1">
                    {inv.discount ? (
                      <span>خصم: {formatMoney(inv.discount, inv.currency)}</span>
                    ) : null}
                    {inv.tax ? <span>ضريبة: {formatMoney(inv.tax, inv.currency)}</span> : null}
                    {inv.notes ? <span>ملاحظات: {inv.notes}</span> : null}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 2: Maintenance / Repairs & Full Parts Breakdown */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 bg-violet-800 text-white flex items-center justify-between text-sm">
          <span className="font-display font-bold">
            ثانياً: ورشة الصيانة وتفصيل الأجهزة والأعطال وقطع الغيار ({report.repairs.length} حركة)
          </span>
          <span className="font-mono-num text-violet-100">{report.dateISO}</span>
        </div>

        {report.repairs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            لا توجد حركات صيانة مسجلة بتاريخ {report.dateISO}.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {report.repairs.map(({ card: r, activityLabel }) => (
              <div key={r.id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2 bg-violet-50 border border-violet-200 rounded-lg px-3 py-2">
                  <div className="space-y-0.5">
                    <div className="font-bold text-violet-950 flex flex-wrap items-center gap-2">
                      <span>
                        {REPAIR_CARD_TYPE_LABELS[r.cardType]} ·{' '}
                        <span className="font-mono-num">{r.ticketNo}</span>
                      </span>
                      <span className="px-2 py-0.5 text-[10px] font-bold bg-violet-700 text-white rounded">
                        {activityLabel}
                      </span>
                      <span className="px-2 py-0.5 text-[10px] font-bold bg-white border border-violet-300 text-violet-900 rounded">
                        {REPAIR_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="text-slate-700">
                      العميل: <strong>{r.customerName}</strong>
                      {r.customerPhone && (
                        <span className="font-mono-num text-slate-500 mr-1" dir="ltr">
                          ({r.customerPhone})
                        </span>
                      )}
                      {' · '}الجهاز:{' '}
                      <strong>{[r.deviceBrand, r.deviceModel].filter(Boolean).join(' ')}</strong>
                      {r.imei && <span className="font-mono-num text-slate-500 mr-1">IMEI: {r.imei}</span>}
                      {r.technicianName && <span> · الفني: {r.technicianName}</span>}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      <span>العطل: {r.reportedFault}</span>
                      {r.technicalDiagnosis && <span> · التشخيص: {r.technicalDiagnosis}</span>}
                      {r.notes && <span> · ملاحظات: {r.notes}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {onOpenRepair && (
                      <button
                        type="button"
                        onClick={() => onOpenRepair(r)}
                        className="no-print px-2.5 py-1 text-[11px] font-semibold bg-violet-700 hover:bg-violet-800 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Wrench className="w-3 h-3" />
                        <span>فتح البطاقة</span>
                      </button>
                    )}
                    <div className="text-left font-mono-num" dir="ltr">
                      <div className="font-extrabold text-slate-900">
                        {formatMoney(r.totalCost, r.currency || baseCur)}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        أجور: {formatMoney(r.laborCost || 0, r.currency || baseCur)} · قطع:{' '}
                        {formatMoney(r.partsCost || 0, r.currency || baseCur)}
                      </div>
                      <div className="text-[11px]">
                        <span className="text-emerald-700">
                          مدفوع: {formatMoney(r.advancePaid, r.currency || baseCur)}
                        </span>
                        {' · '}
                        <span className={r.remainingAmount > 0 ? 'text-rose-700 font-bold' : 'text-slate-500'}>
                          متبقي: {formatMoney(r.remainingAmount, r.currency || baseCur)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {r.partsUsed && r.partsUsed.length > 0 && (
                  <div className="pr-3 border-r-2 border-violet-300 space-y-1">
                    <div className="text-[11px] font-bold text-violet-900">قطع الغيار المستخدمة:</div>
                    {r.partsUsed.map((part, pIdx) => (
                      <div
                        key={`${r.id}_part_${pIdx}`}
                        className="flex items-center justify-between text-[11px] bg-slate-50 px-2.5 py-1 rounded border border-slate-200"
                      >
                        <span>
                          {part.name} — الكمية: <strong className="font-mono-num">{part.qty}</strong> ×{' '}
                          <span className="font-mono-num">{formatMoney(part.price, r.currency || baseCur)}</span>
                        </span>
                        <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                          {formatMoney(part.qty * part.price, r.currency || baseCur)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 3: Vouchers & Full Accounting Lines */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 bg-emerald-800 text-white flex items-center justify-between text-sm">
          <span className="font-display font-bold">
            ثالثاً: الأسناد والقيود وتفصيل كل سند وسطره المحاسبي ({report.vouchers.length} سند)
          </span>
          <span className="font-mono-num text-emerald-100">{report.dateISO}</span>
        </div>

        {report.vouchers.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            لا توجد أسناد أو قيود مسجلة بتاريخ {report.dateISO}.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {report.vouchers.map((v) => (
              <div key={v.id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  <div>
                    <div className="font-bold text-emerald-950">
                      {VOUCHER_TYPE_LABELS[v.voucherType]} ·{' '}
                      <span className="font-mono-num">{v.voucherNo}</span>
                      {v.partyName && <span> · الطرف: {v.partyName}</span>}
                      {v.sourceRef && (
                        <span className="font-mono-num text-slate-500 mr-1">
                          [مرجع: {v.sourceRef}]
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>
                        الصندوق: {CASHBOX_LABELS[v.cashbox]} · البيان: {v.description}
                        {v.recordedBy && <span> · المسجّل: {v.recordedBy}</span>}
                      </span>
                      <OperationTimeBadge
                        createdAt={v.createdAt}
                        updatedAt={v.updatedAt}
                        referenceDate={v.date}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {onOpenVoucher && (
                      <button
                        type="button"
                        onClick={() => onOpenVoucher(v)}
                        className="no-print px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Receipt className="w-3 h-3" />
                        <span>فتح السند</span>
                      </button>
                    )}
                    <div className="font-mono-num text-sm font-extrabold text-emerald-900" dir="ltr">
                      {formatMoney(v.totalAmount, v.currency || baseCur)}
                    </div>
                  </div>
                </div>

                {v.lines && v.lines.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border border-slate-200">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                          <th className="py-1.5 px-2.5 text-center w-24">رمز الحساب</th>
                          <th className="py-1.5 px-2.5 text-right">اسم الحساب</th>
                          <th className="py-1.5 px-2.5 text-right">البيان التفصيلي</th>
                          <th className="py-1.5 px-2.5 text-left">مدين</th>
                          <th className="py-1.5 px-2.5 text-left">دائن</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {v.lines.map((ln, idx) => (
                          <tr key={`${v.id}_ln_${idx}`}>
                            <td className="py-1.5 px-2.5 text-center font-mono-num text-slate-600">
                              {ln.accountCode}
                            </td>
                            <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                              {ln.accountName}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-600">
                              {ln.memo || v.description}
                            </td>
                            <td className="py-1.5 px-2.5 text-left font-mono-num font-bold text-sky-700" dir="ltr">
                              {ln.debit > 0 ? formatMoney(ln.debit, v.currency || baseCur) : '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-left font-mono-num font-bold text-emerald-700" dir="ltr">
                              {ln.credit > 0 ? formatMoney(ln.credit, v.currency || baseCur) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 4: Installment Events (if any) */}
      {report.installmentEvents.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3.5 bg-amber-700 text-white flex items-center justify-between text-sm">
            <span className="font-display font-bold">
              رابعاً: حركات التقسيط وتحصيل الأقساط ({report.installmentEvents.length})
            </span>
            <span className="font-mono-num text-amber-100">{report.dateISO}</span>
          </div>
          <div className="divide-y divide-amber-100 text-xs">
            {report.installmentEvents.map((ev) => (
              <div key={ev.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">
                    {ev.kindLabel} ({ev.contractNo}) — {ev.customerName} — {ev.deviceName}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{ev.notes}</div>
                </div>
                <div className="font-mono-num font-bold text-emerald-700" dir="ltr">
                  {formatMoney(ev.amount, baseCur)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Local Device PDF Archive */}
      <div className="no-print bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderArchive className="w-4 h-4 text-sky-700" />
            <h3 className="font-display text-sm font-bold text-slate-900">
              أرشيف ملفات PDF اليومية المحفوظة على هذا الجهاز ({controller.savedReports.length})
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            يتم حفظ كل يوم بتاريخه لتتمكن من تحميله أو إعادة إرساله للواتساب في أي وقت
          </span>
        </div>

        {controller.savedReports.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            لم يتم حفظ أي ملف PDF يومي في الأرشيف بعد — اضغط «حفظ PDF + إرسال لواتساب» بالأعلى لحفظ أول تقرير يومي بتاريخ اليوم.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {controller.savedReports.map((rec) => (
              <div
                key={rec.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-slate-50"
              >
                <div className="space-y-0.5">
                  <div className="font-bold text-slate-900 flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-sky-800">{rec.dateISO}</span>
                    {rec.arabicWeekday && (
                      <span className="text-slate-600">({rec.arabicWeekday})</span>
                    )}
                    <span className="text-[11px] font-normal text-slate-500 font-mono-num">
                      {rec.filename} · {rec.pageCount} صفحة · {formatBytes(rec.sizeBytes)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span>{rec.invoicesCount} فاتورة</span>
                    <span>{rec.repairsCount} صيانة</span>
                    <span>{rec.vouchersCount} سند</span>
                    {rec.whatsappSentAt ? (
                      <span className="text-emerald-700 font-bold inline-flex items-center gap-1">
                        <MessageCircle className="w-3 h-3" />
                        أُرسل إلى {rec.whatsappPhone || targetPhone}
                      </span>
                    ) : (
                      <span className="text-amber-700">محفوظ محلياً فقط</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => controller.downloadArchiveItem(rec)}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={controller.running}
                    onClick={() => void controller.resendArchiveItemToWhatsApp(rec)}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>إرسال للواتساب</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void controller.deleteArchiveItem(rec.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                    title="حذف من أرشيف الجهاز"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
