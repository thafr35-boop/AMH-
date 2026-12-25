import { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, ChevronDown, ChevronUp, FileDown, Plus, X } from 'lucide-react';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import {
  formatMoney,
  ImeiRecord,
  InstallmentContract,
  Party,
  todayISO,
  WorkspaceSettings,
} from '../../types/amh';
import { SearchableSelect } from '../SearchableSelect';
import { OperationTimeBadge } from '../OperationTimeBadge';
import { cleanPhoneForSave, getCountryPrefix, getDefaultPhonePrefix } from '../../lib/whatsapp';

interface Props {
  installments: InstallmentContract[];
  parties: Party[];
  imeis: ImeiRecord[];
  settings: WorkspaceSettings;
  onCreateContract: (input: {
    customerId?: string;
    customerName: string;
    customerPhone?: string;
    guarantorName?: string;
    guarantorPhone?: string;
    deviceName: string;
    imei?: string;
    totalPrice: number;
    downPayment: number;
    monthsCount: number;
    startDate?: string;
  }) => Promise<void>;
  onPayInstallment: (contract: InstallmentContract, index: number) => Promise<void>;
}

export function InstallmentsView({
  installments,
  parties,
  imeis,
  settings,
  onCreateContract,
  onPayInstallment,
}: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(installments[0]?.id || null);
  const [visibleContractsCount, setVisibleContractsCount] = useState(60);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payingKey, setPayingKey] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [imei, setImei] = useState('');
  const [totalPrice, setTotalPrice] = useState(1200);
  const [downPayment, setDownPayment] = useState(300);
  const [monthsCount, setMonthsCount] = useState(6);
  const [startDate, setStartDate] = useState(todayISO());

  const today = todayISO();

  const summary = useMemo(() => {
    const active = installments.filter((c) => c.status !== 'completed');
    const totalRemaining = active.reduce((s, c) => s + c.remainingTotal, 0);
    const totalCollected = installments.reduce((s, c) => s + c.paidTotal, 0);
    const overdueCount = active.filter((c) => c.nextDueDate && c.nextDueDate < today).length;
    return { activeCount: active.length, totalRemaining, totalCollected, overdueCount };
  }, [installments, today]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCustomer = customerName.trim();
    const cleanDevice = deviceName.trim();
    const parsedTotal = Number(totalPrice);
    const parsedDown = Number(downPayment);
    const parsedMonths = Number(monthsCount);
    if (!cleanCustomer) {
      setFormError('يرجى إدخال اسم العميل أولاً.');
      return;
    }
    if (!cleanDevice) {
      setFormError('يرجى إدخال اسم الجهاز ومواصفاته.');
      return;
    }
    if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) {
      setFormError('يرجى إدخال سعر إجمالي صحيح أكبر من صفر.');
      return;
    }
    if (!Number.isFinite(parsedDown) || parsedDown < 0) {
      setFormError('الدفعة المقدمة لا يمكن أن تكون قيمة سالبة.');
      return;
    }
    if (parsedDown >= parsedTotal) {
      setFormError('الدفعة المقدمة يجب أن تكون أقل من السعر الإجمالي لتوليد الأقساط.');
      return;
    }
    if (!Number.isInteger(parsedMonths) || parsedMonths < 1 || parsedMonths > 48) {
      setFormError('عدد الأشهر يجب أن يكون رقماً صحيحاً بين 1 و 48 شهراً.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await onCreateContract({
        customerId: customerId || undefined,
        customerName: cleanCustomer,
        customerPhone: cleanPhoneForSave(customerPhone, settings.whatsappCountryCode),
        guarantorName: guarantorName.trim(),
        guarantorPhone: cleanPhoneForSave(guarantorPhone, settings.whatsappCountryCode),
        deviceName: cleanDevice,
        imei: imei.trim(),
        totalPrice: parsedTotal,
        downPayment: parsedDown,
        monthsCount: parsedMonths,
        startDate,
      });
      setModalOpen(false);
      setCustomerId('');
      setCustomerName('');
      setCustomerPhone('');
      setGuarantorName('');
      setGuarantorPhone('');
      setDeviceName('');
      setImei('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ عقد التقسيط — يرجى المحاولة مرة أخرى.');
    } finally {
      setSaving(false);
    }
  };

  const handleCollectInstallment = async (contract: InstallmentContract, index: number) => {
    const key = `${contract.id}_${index}`;
    setPayingKey(key);
    setActionError(null);
    try {
      await onPayInstallment(contract, index);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تحصيل القسط — يرجى المحاولة مرة أخرى.');
    } finally {
      setPayingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {actionError && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-900 text-xs font-bold flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="p-1 rounded hover:bg-black/10">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            إدارة عقود التقسيط وجداول الدفعات
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            توليد جداول الأقساط الشهرية آلياً، متابعة الكفلاء والمتأخرات، وإصدار سندات القبض فور السداد
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await downloadTableReportPdf(
                {
                  title: 'تقرير عقود التقسيط والأقساط',
                  subtitle: `إجمالي العقود: ${installments.length}`,
                  filename: `عقود-التقسيط-${todayISO()}.pdf`,
                  orientation: 'landscape',
                  columns: [
                    { label: 'رقم العقد', width: 1.1, align: 'center', mono: true },
                    { label: 'العميل', width: 2.0, align: 'right', tone: 'bold' },
                    { label: 'الهاتف', width: 1.2, align: 'center', mono: true },
                    { label: 'الجهاز / البيان', width: 1.8, align: 'right' },
                    { label: 'الإجمالي', width: 1.1, align: 'left', mono: true },
                    { label: 'المتبقي', width: 1.1, align: 'left', mono: true, tone: 'debit' },
                    { label: 'الحالة', width: 0.9, align: 'center' },
                  ],
                  rows: installments.map((c) => [
                    c.contractNo,
                    c.customerName,
                    c.customerPhone || '—',
                    c.deviceName || '—',
                    formatMoney(c.totalPrice, settings.baseCurrency),
                    formatMoney(c.remainingTotal, settings.baseCurrency),
                    c.status === 'completed' ? 'مسدد' : 'نشط',
                  ]),
                },
                settings
              );
            }}
            className="px-3.5 py-2 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>تحميل PDF</span>
          </button>
          <button
            type="button"
            data-amh-write="true"
            onClick={() => {
              const prefix = getDefaultPhonePrefix(settings.whatsappCountryCode);
              setCustomerPhone(prefix);
              setGuarantorPhone(prefix);
              setModalOpen(true);
            }}
            className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>عقد تقسيط جديد</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">العقود النشطة / المتأخرة</div>
          <div className="font-mono-num text-xl font-bold text-slate-900 mt-1">
            {summary.activeCount}{' '}
            <span className="text-xs font-sans font-normal text-red-700">
              ({summary.overdueCount} متأخر)
            </span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الأقساط المحصّلة</div>
          <div className="font-mono-num text-xl font-bold text-emerald-700 mt-1" dir="ltr">
            {formatMoney(summary.totalCollected, settings.baseCurrency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">الذمم المتبقية للتحصيل</div>
          <div className="font-mono-num text-xl font-bold text-amber-700 mt-1" dir="ltr">
            {formatMoney(summary.totalRemaining, settings.baseCurrency)}
          </div>
        </div>
      </div>

      {/* Contracts Accordion List */}
      <div className="space-y-3">
        {installments.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
            لا توجد عقود تقسيط مسجلة حالياً.
          </div>
        ) : (
          installments.slice(0, visibleContractsCount).map((c) => {
            const isExpanded = expandedId === c.id;
            const isOverdue = c.status !== 'completed' && c.nextDueDate && c.nextDueDate < today;
            return (
              <div
                key={c.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : c.id)}
                  className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-right hover:bg-slate-50/70 transition-colors"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                      <span className="font-mono-num text-sky-700">{c.contractNo}</span>
                      <span>·</span>
                      <span>{c.customerName}</span>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-semibold">
                        المسجِّل: {c.recordedBy || 'المدير'}
                      </span>
                      <OperationTimeBadge createdAt={c.createdAt} updatedAt={c.updatedAt} />
                    </div>
                    <div className="text-xs text-slate-500">
                      {c.deviceName}
                      {c.imei ? ` · IMEI: ${c.imei}` : ''}
                      {c.guarantorName ? ` · الكفيل: ${c.guarantorName}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-6 text-xs">
                    <div>
                      <div className="text-slate-500">القسط الشهري</div>
                      <div className="font-mono-num font-semibold text-slate-900" dir="ltr">
                        {formatMoney(c.monthlyAmount, settings.baseCurrency)} × {c.monthsCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">المتبقي</div>
                      <div className="font-mono-num font-bold text-amber-700" dir="ltr">
                        {formatMoney(c.remainingTotal, settings.baseCurrency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">الحالة</div>
                      <div
                        className={`font-semibold ${
                          c.status === 'completed'
                            ? 'text-emerald-700'
                            : isOverdue
                            ? 'text-red-700'
                            : 'text-sky-700'
                        }`}
                      >
                        {c.status === 'completed'
                          ? 'مكتمل السداد'
                          : isOverdue
                          ? 'قسط متأخر'
                          : `استحقاق ${c.nextDueDate}`}
                      </div>
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-200 p-5 bg-slate-50/40">
                    <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <th className="py-2.5 px-4 text-right font-medium">القسط</th>
                            <th className="py-2.5 px-3 text-right font-medium">تاريخ الاستحقاق</th>
                            <th className="py-2.5 px-3 text-left font-medium">القيمة</th>
                            <th className="py-2.5 px-3 text-right font-medium">الحالة</th>
                            <th className="py-2.5 px-4 text-center font-medium">تحصيل</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {c.schedule.map((item) => {
                            const itemOverdue = item.status !== 'paid' && item.dueDate < today;
                            return (
                              <tr key={item.index}>
                                <td className="py-2.5 px-4 font-mono-num font-semibold text-slate-900">
                                  قسط #{item.index}
                                </td>
                                <td className="py-2.5 px-3 font-mono-num text-slate-700 flex items-center gap-1.5">
                                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                  <span>{item.dueDate}</span>
                                </td>
                                <td className="py-2.5 px-3 text-left font-mono-num font-semibold" dir="ltr">
                                  {formatMoney(item.amount, settings.baseCurrency)}
                                </td>
                                <td className="py-2.5 px-3">
                                  {item.status === 'paid' ? (
                                    <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>مسدد بتاريخ {item.paidDate}</span>
                                    </span>
                                  ) : itemOverdue ? (
                                    <span className="text-red-700 font-semibold">متأخر السداد</span>
                                  ) : (
                                    <span className="text-slate-500">بانتظار الاستحقاق</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-center">
                                  {item.status !== 'paid' ? (
                                    <button
                                      type="button"
                                      disabled={payingKey === `${c.id}_${item.index}`}
                                      onClick={() => void handleCollectInstallment(c, item.index)}
                                      className="px-3 py-1 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-md hover:bg-sky-800 disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {payingKey === `${c.id}_${item.index}`
                                        ? 'جارٍ التحصيل...'
                                        : 'تحصيل وإصدار سند قبض'}
                                    </button>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
        {installments.length > visibleContractsCount && (
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600 font-mono-num">
              معروض {Math.min(visibleContractsCount, installments.length)} من أصل {installments.length} عقد تقسيط
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setVisibleContractsCount((prev) => prev + 60)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
              >
                عرض +60 عقد إضافي
              </button>
              <button
                type="button"
                onClick={() => setVisibleContractsCount(installments.length)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
              >
                عرض الكل ({installments.length})
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create Installment Contract Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleCreate}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="font-display text-base font-bold text-slate-900">
                إنشاء عقد بيع بالتقسيط
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setModalOpen(false);
                }}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mx-5 mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold shrink-0">
                {formError}
              </div>
            )}

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs flex-1 overflow-y-auto">
              <div>
                <label className="block font-medium text-slate-700 mb-1">بحث واختيار العميل</label>
                <SearchableSelect
                  options={parties
                    .filter((p) => p.partyType !== 'supplier')
                    .map((p) => ({
                      value: p.id,
                      label: p.name,
                      subLabel: p.phone || p.email || undefined,
                      meta: p.partyType === 'both' ? 'عميل ومورد' : 'عميل',
                      keywords: `${p.name} ${p.phone || ''} ${p.email || ''}`,
                    }))}
                  value={customerId}
                  onChange={(nextId) => {
                    setCustomerId(nextId);
                    const p = parties.find((x) => x.id === nextId);
                    if (p) {
                      setCustomerName(p.name);
                      setCustomerPhone(
                        p.phone || getDefaultPhonePrefix(settings.whatsappCountryCode)
                      );
                    }
                  }}
                  emptyOptionLabel="إدخال عميل يدوياً"
                  searchPlaceholder="ابحث باسم العميل أو رقم الهاتف..."
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">اسم العميل *</label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  هاتف العميل ({getCountryPrefix(settings.whatsappCountryCode)} تلقائي)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">اسم الكفيل</label>
                <input
                  type="text"
                  value={guarantorName}
                  onChange={(e) => setGuarantorName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">اسم الجهاز *</label>
                <input
                  type="text"
                  required
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="iPhone 16 Pro Max 256GB"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  الرقم التسلسلي IMEI (بحث بالمخزون)
                </label>
                <SearchableSelect
                  options={imeis
                    .filter((x) => x.status === 'in_stock')
                    .map((x) => ({
                      value: x.imei,
                      label: `${x.imei} — ${x.productName}`,
                      subLabel: [x.brand, x.color, x.storage].filter(Boolean).join(' · ') || undefined,
                      keywords: `${x.imei} ${x.productName} ${x.brand || ''} ${x.color || ''}`,
                    }))}
                  value={imei}
                  onChange={(nextImei) => {
                    setImei(nextImei);
                    const rec = imeis.find((x) => x.imei === nextImei);
                    if (rec && !deviceName) setDeviceName(rec.productName);
                  }}
                  emptyOptionLabel="اختياري أو حدد من المخزون..."
                  searchPlaceholder="ابحث برقم IMEI أو اسم الجهاز..."
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">السعر الإجمالي بالتقسيط *</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={totalPrice}
                  onChange={(e) => setTotalPrice(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">الدفعة المقدمة</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={downPayment}
                  onChange={(e) => setDownPayment(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">عدد الأشهر (الأقساط)</label>
                <input
                  type="number"
                  min={1}
                  max={48}
                  value={monthsCount}
                  onChange={(e) => setMonthsCount(Math.min(48, Math.max(1, Number(e.target.value) || 1)))}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">تاريخ العقد</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                <span>القسط الشهري التلقائي:</span>
                <strong className="font-mono-num text-sm text-sky-700" dir="ltr">
                  {formatMoney(
                    Math.max(0, totalPrice - downPayment) / Math.max(1, monthsCount),
                    settings.baseCurrency
                  )}{' '}
                  / شهر
                </strong>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50"
              >
                {saving ? 'جارٍ إنشاء الجدول...' : 'اعتماد العقد وتوليد الأقساط'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
