import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Wallet,
  X,
} from 'lucide-react';
import {
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CURRENCY_NAMES,
  formatMoney,
  getCashboxAccountCode,
  todayISO,
  type Account,
  type CashboxType,
  type CurrencyCode,
  type Invoice,
  type Voucher,
  type WorkspaceSettings,
} from '../types/amh';
import {
  computeAccountMultiCurrencyBalances,
  computeAllAccountsMultiCurrencyMap,
} from '../lib/multiCurrencyStatement';
import { nearlyEqual, parseSafeAmount, roundMoney, safeSub } from '../lib/accountingMath';
import { isInvoiceActive, isRecordActive, isVoucherActive } from '../utils/balanceEngine';

interface ShiftCloseRecord {
  id: string;
  at: string;
  date: string;
  cashbox: CashboxType;
  staffName: string;
  note: string;
  lines: Array<{
    currency: CurrencyCode;
    book: number;
    actual: number;
    diff: number;
  }>;
}

const STORAGE_KEY = 'amh_shift_close_log_v1';

function loadShiftHistory(): ShiftCloseRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

export interface QuickCashboxCloseModalProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  invoices: Invoice[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
  staffName: string;
  onOpenFullReport?: () => void;
}

export function QuickCashboxCloseModal({
  open,
  onClose,
  accounts,
  invoices,
  vouchers,
  settings,
  staffName,
  onOpenFullReport,
}: QuickCashboxCloseModalProps) {
  const [cashbox, setCashbox] = useState<CashboxType>('main');
  const [counted, setCounted] = useState<Record<CurrencyCode, string>>({
    YER: '',
    SAR: '',
    USD: '',
  });
  const [note, setNote] = useState('');
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [history, setHistory] = useState<ShiftCloseRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    setSavedToast(null);
    setNote('');
    setHistory(loadShiftHistory());
  }, [open]);

  const bookBalances = useMemo(() => {
    const activeAccounts = accounts.filter(isRecordActive);
    const activeVouchers = vouchers.filter(isVoucherActive);
    const activeInvoices = invoices.filter(isInvoiceActive);
    const code = getCashboxAccountCode(cashbox);
    const acc = activeAccounts.find((a) => a.code === code);
    const allMap = computeAllAccountsMultiCurrencyMap(
      activeAccounts,
      activeVouchers,
      activeInvoices,
      settings
    );
    const res =
      allMap.get(code) ||
      computeAccountMultiCurrencyBalances(acc, activeVouchers, activeInvoices, settings, code);
    return {
      YER: roundMoney(res.YER?.closingBalance || 0, 0),
      SAR: roundMoney(res.SAR?.closingBalance || 0, 2),
      USD: roundMoney(res.USD?.closingBalance || 0, 2),
    };
  }, [cashbox, accounts, vouchers, invoices, settings]);

  useEffect(() => {
    if (!open) return;
    setCounted({
      YER: String(bookBalances.YER),
      SAR: String(bookBalances.SAR),
      USD: String(bookBalances.USD),
    });
  }, [open, cashbox, bookBalances.YER, bookBalances.SAR, bookBalances.USD]);

  const rows = useMemo(() => {
    const currencies: CurrencyCode[] = cashbox === 'main' ? ['YER'] : ALL_CURRENCIES;
    return currencies.map((cur) => {
      const decimals = cur === 'YER' ? 0 : 2;
      const book = roundMoney(bookBalances[cur], decimals);
      const actual = parseSafeAmount(counted[cur], decimals);
      const diff = safeSub(actual, book, decimals);
      const matched = nearlyEqual(diff, 0, cur === 'YER' ? 0.5 : 0.01);
      return { currency: cur, book, actual, diff, matched };
    });
  }, [cashbox, bookBalances, counted]);

  const allMatched = rows.every((r) => r.matched);

  const handleSaveClose = () => {
    const entry: ShiftCloseRecord = {
      id: `cls_${Date.now()}`,
      at: new Date().toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' }),
      date: todayISO(),
      cashbox,
      staffName: staffName || 'المدير',
      note: note.trim(),
      lines: rows.map((r) => ({
        currency: r.currency,
        book: r.book,
        actual: r.actual,
        diff: r.diff,
      })),
    };
    const next = [entry, ...loadShiftHistory()].slice(0, 12);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    setHistory(next);
    setSavedToast(
      allMatched
        ? `تم توثيق إقفال ${CASHBOX_LABELS[cashbox]} — مطابق تماماً ✓`
        : `تم توثيق جرد ${CASHBOX_LABELS[cashbox]} مع تسجيل فرق للمراجعة`
    );
    setNote('');
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/70 flex items-center justify-center p-4 amh-backdrop-fade"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#181A1E] border border-[#D9B23B]/45 rounded-2xl shadow-2xl overflow-hidden text-[#F8F9FA] amh-disclosure-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/40 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4 text-[#F4D87B]" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-extrabold text-[#F4D87B] truncate">
                إقفال الصندوق اليومي السريع
              </h3>
              <p className="text-[11px] text-slate-400">
                قارن النقد الفعلي بالرصيد الدفتري ووثّق الجرد بدقة
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75dvh] overflow-y-auto text-xs">
          <div className="flex items-center justify-between gap-2">
            <label className="font-bold text-slate-300 shrink-0">الصندوق:</label>
            <select
              value={cashbox}
              onChange={(e) => {
                setCashbox(e.target.value as CashboxType);
                setSavedToast(null);
              }}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#111214] border border-white/15 font-bold text-sm"
            >
              {ALL_CASHBOXES.map((cb) => (
                <option key={cb} value={cb}>
                  {CASHBOX_LABELS[cb]}
                </option>
              ))}
            </select>
          </div>

          <div className="border border-white/10 rounded-xl overflow-hidden divide-y divide-white/8">
            <div className="grid grid-cols-12 gap-2 px-3 py-2 bg-white/5 text-[10.5px] font-bold text-slate-400">
              <span className="col-span-3">العملة</span>
              <span className="col-span-3 text-center">الرصيد الدفتري</span>
              <span className="col-span-3 text-center">النقد الفعلي</span>
              <span className="col-span-3 text-left">الفرق</span>
            </div>
            {rows.map((r) => (
              <div key={r.currency} className="grid grid-cols-12 gap-2 px-3 py-2.5 items-center">
                <span className="col-span-3 font-bold text-slate-200">
                  {CURRENCY_NAMES[r.currency]}
                </span>
                <span
                  className="col-span-3 text-center font-mono-num font-bold text-slate-300"
                  dir="ltr"
                >
                  {formatMoney(r.book, r.currency)}
                </span>
                <div className="col-span-3">
                  <input
                    type="number"
                    step={r.currency === 'YER' ? '1' : '0.01'}
                    value={counted[r.currency]}
                    onChange={(e) => {
                      setCounted((prev) => ({ ...prev, [r.currency]: e.target.value }));
                      setSavedToast(null);
                    }}
                    dir="ltr"
                    className="w-full h-9 px-2 text-center font-mono-num font-extrabold rounded-lg bg-[#111214] border border-white/20 text-[#F4D87B]"
                  />
                </div>
                <span
                  className={`col-span-3 text-left font-mono-num font-extrabold whitespace-nowrap ${
                    r.matched
                      ? 'text-emerald-400'
                      : r.diff < 0
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }`}
                  dir="ltr"
                >
                  {r.matched
                    ? 'مطابق ✓'
                    : `${r.diff > 0 ? '+' : ''}${formatMoney(r.diff, r.currency)}`}
                </span>
              </div>
            ))}
          </div>

          <div
            className={`rounded-xl border px-3 py-2.5 flex items-center gap-2 font-bold ${
              allMatched
                ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                : 'bg-amber-500/12 border-amber-500/35 text-amber-200'
            }`}
          >
            {allMatched ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {allMatched
                ? 'الصندوق مطابق تماماً مع الدفاتر دون أي عجز أو زيادة.'
                : 'يوجد فرق بين النقد الفعلي والدفاتر — يُنصح بتوثيق الملاحظة ومراجعة آخر الحركات.'}
            </span>
          </div>

          <div>
            <label className="block font-bold text-slate-300 mb-1">ملاحظة الإقفال (اختياري)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثال: إقفال وردية المساء — تسليم للخزنة..."
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#111214] border border-white/15 text-sm"
            />
          </div>

          {savedToast && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-3 py-2 text-emerald-200 font-bold flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>{savedToast}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleSaveClose}
              className="flex-1 min-h-[42px] px-4 btn-gold rounded-xl font-extrabold inline-flex items-center justify-center gap-2"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>توثيق إقفال الصندوق الآن</span>
            </button>
            {onOpenFullReport && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullReport();
                }}
                className="min-h-[42px] px-3.5 rounded-xl bg-white/8 hover:bg-white/12 border border-white/15 text-slate-200 font-bold inline-flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#D9B23B]" />
                <span>تقرير المطابقة الكامل</span>
              </button>
            )}
          </div>

          {history.length > 0 && (
            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>آخر عمليات إقفال الصندوق الموثّقة</span>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {history.slice(0, 4).map((h) => {
                  const hasDiff = h.lines.some((l) => Math.abs(l.diff) > (l.currency === 'YER' ? 0.5 : 0.01));
                  return (
                    <div
                      key={h.id}
                      className="px-2.5 py-1.5 rounded-lg bg-white/4 border border-white/8 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-bold text-slate-200">{CASHBOX_LABELS[h.cashbox]}</span>
                        <span className="text-slate-400 mx-1.5">·</span>
                        <span className="font-mono-num text-slate-400">{h.date} {h.at}</span>
                        {h.note && <span className="text-slate-400 mr-1.5">({h.note})</span>}
                      </div>
                      <span
                        className={`font-bold shrink-0 ${
                          hasDiff ? 'text-amber-300' : 'text-emerald-400'
                        }`}
                      >
                        {hasDiff ? 'بفرق' : 'مطابق ✓'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
