import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  History,
  MessageCircle,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { openInstalledWhatsAppApp } from '../lib/whatsapp';
import { printHtmlDocument } from '../lib/htmlPrint';
import {
  Account,
  ALL_CASHBOXES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  formatMoney,
  Invoice,
  ShiftCloseCashboxItem,
  ShiftCloseRecord,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import {
  computeAllAccountsBaseBalanceExactMap,
  fromCents,
  isInvoiceActive,
  isRecordActive,
  isVoucherActive,
  toCents,
} from '../utils/balanceEngine';

interface Props {
  accounts: Account[];
  vouchers?: Voucher[];
  invoices?: Invoice[];
  shiftCloses: ShiftCloseRecord[];
  settings: WorkspaceSettings;
  onCloseShift: (input: {
    date?: string;
    items: ShiftCloseCashboxItem[];
    notes?: string;
    postVarianceVoucher?: boolean;
  }) => Promise<ShiftCloseRecord | null>;
}

export function ShiftClosePanel({
  accounts,
  vouchers,
  invoices,
  shiftCloses,
  settings,
  onCloseShift,
}: Props) {
  const baseCurrency = settings.baseCurrency || 'YER';
  const [shiftDate, setShiftDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [postVarianceVoucher, setPostVarianceVoucher] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedShift, setSavedShift] = useState<ShiftCloseRecord | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const bookRows = useMemo(() => {
    const activeAccounts = accounts.filter(isRecordActive);
    const accMap = new Map(activeAccounts.map((a) => [a.code, a]));
    const exactBaseMap =
      vouchers && invoices
        ? computeAllAccountsBaseBalanceExactMap(
            activeAccounts,
            vouchers.filter(isVoucherActive),
            invoices.filter(isInvoiceActive),
            settings
          )
        : null;
    return ALL_CASHBOXES.map((cb) => {
      const code = CASHBOX_ACCOUNT_CODES[cb];
      const acc = accMap.get(code);
      const exactInfo = exactBaseMap?.get(code);
      return {
        cashbox: cb,
        accountCode: code,
        label: acc?.name || CASHBOX_LABELS[cb],
        bookBalance: fromCents(toCents(exactInfo ? exactInfo.expectedBaseBalance : acc?.balance ?? 0)),
      };
    });
  }, [accounts, vouchers, invoices, settings]);

  const [actualInputs, setActualInputs] = useState<Record<string, string>>({});

  const computedItems: ShiftCloseCashboxItem[] = useMemo(() => {
    return bookRows.map((row) => {
      const raw = actualInputs[row.cashbox];
      const actualBalance =
        raw !== undefined && raw.trim() !== ''
          ? fromCents(toCents(raw))
          : row.bookBalance;
      const variance = fromCents(toCents(actualBalance) - toCents(row.bookBalance));
      return {
        cashbox: row.cashbox,
        accountCode: row.accountCode,
        label: row.label,
        bookBalance: row.bookBalance,
        actualBalance,
        variance,
      };
    });
  }, [bookRows, actualInputs]);

  const totals = useMemo(() => {
    const bookCents = computedItems.reduce((s, i) => s + toCents(i.bookBalance), 0);
    const actualCents = computedItems.reduce((s, i) => s + toCents(i.actualBalance), 0);
    const varianceCents = actualCents - bookCents;
    const diffCount = computedItems.filter((i) => Math.abs(toCents(i.variance)) >= 1).length;
    return {
      totalBook: fromCents(bookCents),
      totalActual: fromCents(actualCents),
      totalVariance: fromCents(varianceCents),
      diffCount,
    };
  }, [computedItems]);

  const handleMatchAllToBook = () => {
    const next: Record<string, string> = {};
    for (const row of bookRows) {
      next[row.cashbox] = String(row.bookBalance);
    }
    setActualInputs(next);
  };

  const buildShiftWhatsAppText = (record: ShiftCloseRecord) => {
    const lines = [
      `*إقفال وردية #${record.shiftNo}* | ${record.date} | ${record.closedBy} | ${settings.companyName || 'AMH'}`,
      ...record.items
        .filter((it) => Math.abs(it.bookBalance) > 0 || Math.abs(it.actualBalance) > 0)
        .map((it) => {
          const vTag =
            Math.abs(it.variance) < 0.01
              ? '✅ مطابق'
              : it.variance > 0
              ? `+${formatMoney(it.variance, record.currency)}`
              : `-${formatMoney(Math.abs(it.variance), record.currency)}`;
          return `${it.label}: فعلي ${formatMoney(it.actualBalance, record.currency)} (${vTag})`;
        }),
      `دفتري: ${formatMoney(record.totalBook, record.currency)} | فعلي: ${formatMoney(record.totalActual, record.currency)} | فرق: *${
        Math.abs(record.totalVariance) < 0.01
          ? '0'
          : formatMoney(record.totalVariance, record.currency)
      }*`,
      record.varianceVoucherNo ? `سند تسوية: ${record.varianceVoucherNo}` : '',
      record.notes ? `ملاحظة: ${record.notes}` : '',
    ].filter(Boolean);
    return lines.join('\n');
  };

  const handleSendShiftWhatsApp = (record: ShiftCloseRecord) => {
    const targetPhone =
      settings.managerReminderPhone || settings.whatsappFallbackPhone || '+967771418679';
    openInstalledWhatsAppApp(
      targetPhone,
      buildShiftWhatsAppText(record),
      settings.whatsappCountryCode
    );
  };

  const handlePrintShift = (record: ShiftCloseRecord) => {
    const rowsHtml = record.items
      .map(
        (it) => `<tr>
        <td>${it.accountCode}</td>
        <td>${it.label}</td>
        <td>${formatMoney(it.bookBalance, record.currency)}</td>
        <td>${formatMoney(it.actualBalance, record.currency)}</td>
        <td style="font-weight:700;color:${
          Math.abs(it.variance) < 0.01 ? '#047857' : it.variance > 0 ? '#b45309' : '#be123c'
        }">${
          Math.abs(it.variance) < 0.01 ? 'مطابق' : formatMoney(it.variance, record.currency)
        }</td>
      </tr>`
      )
      .join('');
    printHtmlDocument(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
      <title>إقفال الوردية ${record.shiftNo}</title>
      <style>
        body{font-family:Tahoma,Arial,sans-serif;padding:24px;color:#0f172a;background:#fff}
        h2{margin:0 0 6px} .meta{color:#475569;font-size:13px;margin-bottom:16px}
        table{width:100%;border-collapse:collapse;font-size:13px;margin-top:12px}
        th,td{border:1px solid #cbd5e1;padding:8px;text-align:right}
        th{background:#f1f5f9}
        .totals{margin-top:16px;display:flex;gap:20px;font-size:14px;font-weight:700}
      </style></head><body>
      <h2>${settings.companyName || 'AMH للمحاسبة'} — محضر إقفال الوردية (${record.shiftNo})</h2>
      <div class="meta">التاريخ: ${record.date} | أُقفلت بواسطة: ${record.closedBy}${
        record.varianceVoucherNo ? ` | قيد التسوية: ${record.varianceVoucherNo}` : ''
      }</div>
      <table>
        <thead><tr><th>الرمز</th><th>الصندوق / المحفظة</th><th>الرصيد الدفتري</th><th>الجرد الفعلي</th><th>الفرق</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="totals">
        <div>الإجمالي الدفتري: ${formatMoney(record.totalBook, record.currency)}</div>
        <div>الإجمالي الفعلي: ${formatMoney(record.totalActual, record.currency)}</div>
        <div>صافي الفرق: ${formatMoney(record.totalVariance, record.currency)}</div>
      </div>
      ${record.notes ? `<p style="margin-top:12px;font-size:13px">ملاحظات: ${record.notes}</p>` : ''}
    </body></html>`);
  };

  const handleConfirmClose = async () => {
    setSaving(true);
    try {
      const res = await onCloseShift({
        date: shiftDate,
        items: computedItems,
        notes,
        postVarianceVoucher,
      });
      if (res) {
        setSavedShift(res);
        setNotes('');
        setActualInputs({});
        setConfirmOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الأرصدة الدفترية (الـ 9 صناديق)</div>
          <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
            {formatMoney(totals.totalBook, baseCurrency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xl font-bold text-sky-700 mt-1 tabular-nums">
            {formatMoney(totals.totalActual, baseCurrency)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">إجمالي الجرد الفعلي المُدخل</div>
        </div>
        <div
          className={`border rounded-xl p-4 ${
            Math.abs(totals.totalVariance) < 0.01
              ? 'bg-emerald-50 border-emerald-200'
              : totals.totalVariance > 0
              ? 'bg-amber-50 border-amber-200'
              : 'bg-rose-50 border-rose-200'
          }`}
        >
          <div className="text-xs text-slate-600">صافي الفرق (الفعلي − الدفتري)</div>
          <div
            className={`text-xl font-bold mt-1 tabular-nums ${
              Math.abs(totals.totalVariance) < 0.01
                ? 'text-emerald-700'
                : totals.totalVariance > 0
                ? 'text-amber-700'
                : 'text-rose-700'
            }`}
          >
            {Math.abs(totals.totalVariance) < 0.01
              ? 'مطابق تماماً (0)'
              : `${totals.totalVariance > 0 ? '+' : ''}${formatMoney(totals.totalVariance, baseCurrency)}`}
          </div>
        </div>
      </div>

      {/* Saved Confirmation Banner */}
      {savedShift && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-emerald-900 text-sm font-medium">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>
              تم اعتماد إقفال الوردية <strong>{savedShift.shiftNo}</strong> بنجاح
              {savedShift.varianceVoucherNo
                ? ` مع ترحيل قيد التسوية رقم ${savedShift.varianceVoucherNo}`
                : ' (بدون فروقات)'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handlePrintShift(savedShift)}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة المحضر
            </button>
            <button
              type="button"
              onClick={() => handleSendShiftWhatsApp(savedShift)}
              className="px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 inline-flex items-center gap-1.5"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              إرسال للمدير واتساب
            </button>
          </div>
        </div>
      )}

      {/* Cashboxes Reconciliation Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-sky-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                جرد الصناديق والمحافظ وإقفال الوردية اليومي
              </h3>
              <p className="text-xs text-slate-500">
                أدخل المبلغ الفعلي الموجود في كل صندوق أو محفظة لمطابقته مع الرصيد الدفتري
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={shiftDate}
              onChange={(e) => setShiftDate(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5"
            />
            <button
              type="button"
              onClick={handleMatchAllToBook}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              مطابقة الكل مع الدفتري
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                <th className="text-right py-2.5 px-3">الرمز</th>
                <th className="text-right py-2.5 px-3">الصندوق / المحفظة</th>
                <th className="text-right py-2.5 px-3">الرصيد الدفتري</th>
                <th className="text-right py-2.5 px-3">الرصيد الفعلي (الجرد)</th>
                <th className="text-right py-2.5 px-3">الفرق (عجز / زيادة)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {computedItems.map((item) => {
                const isExact = Math.abs(item.variance) < 0.01;
                return (
                  <tr key={item.cashbox} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                      {item.accountCode}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{item.label}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">
                      {formatMoney(item.bookBalance, baseCurrency)}
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        type="number"
                        step="any"
                        value={
                          actualInputs[item.cashbox] !== undefined
                            ? actualInputs[item.cashbox]
                            : String(item.bookBalance)
                        }
                        onChange={(e) =>
                          setActualInputs((prev) => ({
                            ...prev,
                            [item.cashbox]: e.target.value,
                          }))
                        }
                        className="w-40 text-sm font-mono border border-slate-300 rounded-lg px-2.5 py-1.5 focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs font-bold">
                      {isExact ? (
                        <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                          مطابق
                        </span>
                      ) : item.variance > 0 ? (
                        <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded">
                          زيادة +{formatMoney(item.variance, baseCurrency)}
                        </span>
                      ) : (
                        <span className="text-rose-700 bg-rose-50 px-2 py-0.5 rounded">
                          عجز {formatMoney(item.variance, baseCurrency)}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="p-4 border-t border-slate-200 bg-slate-50/60 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-2 flex-1 w-full">
            <input
              type="text"
              placeholder="ملاحظات الوردية (مثال: تسليم العهدة للمدير / سبب الفرق إن وجد)..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white"
            />
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={postVarianceVoucher}
                onChange={(e) => setPostVarianceVoucher(e.target.checked)}
                className="rounded border-slate-300 text-sky-600"
              />
              <span>
                ترحيل قيد تسوية محاسبي تلقائي للفروقات (حساب 5209 عجز صندوق / 4109 زيادة صندوق) وتعديل أرصدة الصناديق للرصيد الفعلي
              </span>
            </label>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => setConfirmOpen(true)}
            className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold rounded-xl shadow-sm disabled:opacity-60 shrink-0"
          >
            {saving ? 'جارٍ الإقفال...' : 'اعتماد وإقفال الوردية'}
          </button>
        </div>
      </div>

      {/* Shift History Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" />
          <h4 className="text-sm font-bold text-slate-900">
            سجل الورديات المُقفلة ({shiftCloses.length})
          </h4>
        </div>
        {shiftCloses.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            لا توجد ورديات مُقفلة مسجلة حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="text-right py-2.5 px-3">رقم الإقفال</th>
                  <th className="text-right py-2.5 px-3">التاريخ</th>
                  <th className="text-right py-2.5 px-3">بواسطة</th>
                  <th className="text-right py-2.5 px-3">الإجمالي الدفتري</th>
                  <th className="text-right py-2.5 px-3">الإجمالي الفعلي</th>
                  <th className="text-right py-2.5 px-3">الفرق</th>
                  <th className="text-right py-2.5 px-3">سند التسوية</th>
                  <th className="text-right py-2.5 px-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shiftCloses.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                      {rec.shiftNo}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{rec.date}</td>
                    <td className="py-2.5 px-3 text-slate-700">{rec.closedBy}</td>
                    <td className="py-2.5 px-3 font-mono">
                      {formatMoney(rec.totalBook, rec.currency)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-sky-700">
                      {formatMoney(rec.totalActual, rec.currency)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold">
                      {Math.abs(rec.totalVariance) < 0.01 ? (
                        <span className="text-emerald-700">مطابق</span>
                      ) : (
                        <span className={rec.totalVariance > 0 ? 'text-amber-700' : 'text-rose-700'}>
                          {rec.totalVariance > 0 ? '+' : ''}
                          {formatMoney(rec.totalVariance, rec.currency)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">
                      {rec.varianceVoucherNo || '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handlePrintShift(rec)}
                          className="p-1.5 text-slate-600 hover:text-sky-700 hover:bg-sky-50 rounded"
                          title="طباعة محضر الإقفال"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSendShiftWhatsApp(rec)}
                          className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded"
                          title="إرسال التقرير عبر واتساب"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-amber-100 text-amber-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">تأكيد إقفال الوردية</h3>
                <p className="text-xs text-slate-600 mt-1">
                  {totals.diffCount > 0
                    ? `يوجد فروقات في ${totals.diffCount} صندوق/محفظة بصافي فرق (${formatMoney(
                        totals.totalVariance,
                        baseCurrency
                      )}). ${
                        postVarianceVoucher
                          ? 'سيتم ترحيل قيد تسوية محاسبي وتعديل أرصدة الصناديق تلقائياً.'
                          : 'سيتم حفظ سجل الإقفال بدون ترحيل قيد تسوية.'
                      }`
                    : 'جميع الصناديق متطابقة تماماً مع الرصيد الدفتري. هل تريد اعتماد الإقفال وحفظه في السجل؟'}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmClose()}
                className="px-4 py-2 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-60"
              >
                {saving ? 'جارٍ الاعتماد...' : 'تأكيد الإقفال الآن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
