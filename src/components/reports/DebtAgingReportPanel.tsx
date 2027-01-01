import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Clock, Download, MessageCircle, Search } from 'lucide-react';
import { openInstalledWhatsAppApp } from '../../lib/whatsapp';
import {
  ALL_CURRENCIES,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  Invoice,
  Party,
  todayISO,
  WorkspaceSettings,
} from '../../types/amh';

export interface AgingRow {
  partyId: string;
  partyName: string;
  partyPhone: string;
  currency: CurrencyCode;
  b0_7: number;
  b8_30: number;
  b31_60: number;
  b60Plus: number;
  total: number;
  oldestDays: number;
  invoiceCount: number;
}

export function computeDebtAgingRows(
  parties: Party[],
  invoices: Invoice[],
  referenceDateIso: string,
  currencyFilter: 'ALL' | CurrencyCode = 'ALL'
): AgingRow[] {
  const refMs = Date.parse(`${referenceDateIso}T00:00:00Z`) || Date.now();
  const partyById = new Map<string, Party>();
  for (const p of parties) {
    if (p && (p as { isDeleted?: boolean }).isDeleted !== true) partyById.set(p.id, p);
  }

  const map = new Map<string, AgingRow>();

  for (const inv of invoices) {
    if (!inv || inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) continue;
    if (inv.invoiceType !== 'sale') continue;
    const remaining = Number(inv.remainingAmount) || Math.max(0, (Number(inv.total) || 0) - (Number(inv.paidAmount) || 0));
    if (remaining <= 0.01) continue;
    const cur: CurrencyCode = inv.currency || 'YER';
    if (currencyFilter !== 'ALL' && cur !== currencyFilter) continue;

    const pId = inv.partyId || `name:${(inv.partyName || '').trim()}`;
    const party = inv.partyId ? partyById.get(inv.partyId) : undefined;
    const invMs = Date.parse(`${inv.date || referenceDateIso}T00:00:00Z`);
    const days = Number.isFinite(invMs) ? Math.max(0, Math.floor((refMs - invMs) / 86_400_000)) : 0;

    const key = `${pId}::${cur}`;
    const existing = map.get(key) || {
      partyId: pId,
      partyName: party?.name || inv.partyName || 'عميل غير محدد',
      partyPhone: party?.phone || inv.partyPhone || '',
      currency: cur,
      b0_7: 0,
      b8_30: 0,
      b31_60: 0,
      b60Plus: 0,
      total: 0,
      oldestDays: 0,
      invoiceCount: 0,
    };

    if (days <= 7) existing.b0_7 = Number((existing.b0_7 + remaining).toFixed(2));
    else if (days <= 30) existing.b8_30 = Number((existing.b8_30 + remaining).toFixed(2));
    else if (days <= 60) existing.b31_60 = Number((existing.b31_60 + remaining).toFixed(2));
    else existing.b60Plus = Number((existing.b60Plus + remaining).toFixed(2));

    existing.total = Number((existing.total + remaining).toFixed(2));
    existing.oldestDays = Math.max(existing.oldestDays, days);
    existing.invoiceCount += 1;
    map.set(key, existing);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.currency !== b.currency) return a.currency.localeCompare(b.currency);
    return b.b60Plus - a.b60Plus || b.total - a.total;
  });
}

interface Props {
  parties: Party[];
  invoices: Invoice[];
  settings: WorkspaceSettings;
}

export function DebtAgingReportPanel({ parties, invoices, settings }: Props) {
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [bucketFilter, setBucketFilter] = useState<'all' | 'b0_7' | 'b8_30' | 'b31_60' | 'b60Plus'>('all');
  const [search, setSearch] = useState('');
  const refDate = todayISO();

  const allRows = useMemo(
    () => computeDebtAgingRows(parties, invoices, refDate, currencyFilter),
    [parties, invoices, refDate, currencyFilter]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((r) => {
      if (bucketFilter !== 'all' && r[bucketFilter] <= 0.01) return false;
      if (!q) return true;
      return r.partyName.toLowerCase().includes(q) || r.partyPhone.toLowerCase().includes(q);
    });
  }, [allRows, bucketFilter, search]);

  const totalsByCur = useMemo(() => {
    const map = new Map<CurrencyCode, { b0_7: number; b8_30: number; b31_60: number; b60Plus: number; total: number }>();
    for (const r of filteredRows) {
      const t = map.get(r.currency) || { b0_7: 0, b8_30: 0, b31_60: 0, b60Plus: 0, total: 0 };
      t.b0_7 = Number((t.b0_7 + r.b0_7).toFixed(2));
      t.b8_30 = Number((t.b8_30 + r.b8_30).toFixed(2));
      t.b31_60 = Number((t.b31_60 + r.b31_60).toFixed(2));
      t.b60Plus = Number((t.b60Plus + r.b60Plus).toFixed(2));
      t.total = Number((t.total + r.total).toFixed(2));
      map.set(r.currency, t);
    }
    return Array.from(map.entries());
  }, [filteredRows]);

  const handleExportExcel = () => {
    const sheetRows = filteredRows.map((r) => ({
      العميل: r.partyName,
      الهاتف: r.partyPhone,
      العملة: r.currency,
      '0-7 أيام': r.b0_7,
      '8-30 يوم': r.b8_30,
      '31-60 يوم': r.b31_60,
      'أكثر من 60 يوم': r.b60Plus,
      الإجمالي: r.total,
      'أقدم فاتورة (يوم)': r.oldestDays,
      'عدد الفواتير': r.invoiceCount,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'أعمار الديون');
    XLSX.writeFile(wb, `AMH_Debt_Aging_${refDate}.xlsx`);
  };

  const handleRemindCustomer = (r: AgingRow) => {
    const lines = [
      `السلام عليكم أستاذ *${r.partyName}*،`,
      `تحية طيبة من *${settings.companyName || 'AMH'}*.`,
      `نود تذكيركم بلطف بالرصيد المتبقي من الفواتير الآجلة:`,
      `• الإجمالي المتبقي (${CURRENCY_NAMES[r.currency]}): *${formatMoney(r.total, r.currency)}*`,
      r.b60Plus > 0 ? `• متأخر أكثر من 60 يوم: ${formatMoney(r.b60Plus, r.currency)}` : '',
      r.b31_60 > 0 ? `• من 31 إلى 60 يوم: ${formatMoney(r.b31_60, r.currency)}` : '',
      r.b8_30 > 0 ? `• من 8 إلى 30 يوم: ${formatMoney(r.b8_30, r.currency)}` : '',
      r.b0_7 > 0 ? `• خلال آخر 7 أيام: ${formatMoney(r.b0_7, r.currency)}` : '',
      `شاكرين لكم حسن تعاونكم معنا.`,
    ].filter(Boolean);
    // Sends directly to customer only — never to System Group
    openInstalledWhatsAppApp(r.partyPhone, lines.join('\n'), settings.whatsappCountryCode || '967');
  };

  return (
    <div className="space-y-5 amh-report-scope amh-executive-reports">
      <div className="no-print bg-white border border-teal-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 font-bold text-indigo-950 ml-2">
            <Clock className="w-4 h-4 text-teal-700" />
            <span>متابعة أعمار الديون</span>
          </div>
          <select
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-bold"
          >
            <option value="ALL">جميع العملات (معزولة)</option>
            {ALL_CURRENCIES.map((c) => (
              <option key={c} value={c}>{CURRENCY_NAMES[c]}</option>
            ))}
          </select>
          <select
            value={bucketFilter}
            onChange={(e) => setBucketFilter(e.target.value as typeof bucketFilter)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-semibold"
          >
            <option value="all">كل الفترات</option>
            <option value="b0_7">0–7 أيام</option>
            <option value="b8_30">8–30 يوم</option>
            <option value="b31_60">31–60 يوم</option>
            <option value="b60Plus">أكثر من 60 يوم</option>
          </select>
          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم العميل أو الهاتف..."
              className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
            />
          </div>
        </div>
        <button
          type="button"
          onClick={handleExportExcel}
          disabled={filteredRows.length === 0}
          className="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" />
          <span>تصدير Excel (.xlsx)</span>
        </button>
      </div>

      {/* Totals strip per currency */}
      {totalsByCur.map(([cur, t]) => (
        <div key={cur} className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-emerald-800">0–7 أيام ({cur})</div>
            <div className="font-mono-num font-extrabold text-sm text-emerald-950 mt-1" dir="ltr">{formatMoney(t.b0_7, cur)}</div>
          </div>
          <div className="bg-sky-50 border border-sky-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-sky-800">8–30 يوم ({cur})</div>
            <div className="font-mono-num font-extrabold text-sm text-sky-950 mt-1" dir="ltr">{formatMoney(t.b8_30, cur)}</div>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-amber-800">31–60 يوم ({cur})</div>
            <div className="font-mono-num font-extrabold text-sm text-amber-950 mt-1" dir="ltr">{formatMoney(t.b31_60, cur)}</div>
          </div>
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
            <div className="text-[11px] font-bold text-rose-800">أكثر من 60 يوم ({cur})</div>
            <div className="font-mono-num font-extrabold text-sm text-rose-950 mt-1" dir="ltr">{formatMoney(t.b60Plus, cur)}</div>
          </div>
          <div className="bg-indigo-950 text-white rounded-xl p-3 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-bold text-teal-300">إجمالي الذمم ({cur})</div>
            <div className="font-mono-num font-extrabold text-sm mt-1" dir="ltr">{formatMoney(t.total, cur)}</div>
          </div>
        </div>
      ))}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">لا توجد ذمم متأخرة مطابقة للفلاتر الحالية.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse min-w-[820px]">
              <thead>
                <tr>
                  <th className="py-2.5 px-3">العميل</th>
                  <th className="py-2.5 px-2 text-center">العملة</th>
                  <th className="py-2.5 px-2.5 text-left">0–7 أيام</th>
                  <th className="py-2.5 px-2.5 text-left">8–30 يوم</th>
                  <th className="py-2.5 px-2.5 text-left">31–60 يوم</th>
                  <th className="py-2.5 px-2.5 text-left">+60 يوم</th>
                  <th className="py-2.5 px-2.5 text-left">الإجمالي</th>
                  <th className="py-2.5 px-2 text-center">أقدم دين</th>
                  <th className="no-print py-2.5 px-2 text-center">تذكير العميل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((r) => (
                  <tr key={`${r.partyId}::${r.currency}`}>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900">{r.partyName}</div>
                      {r.partyPhone && <div className="text-[10px] font-mono-num text-slate-500" dir="ltr">{r.partyPhone}</div>}
                    </td>
                    <td className="py-2.5 px-2 text-center font-bold">{r.currency}</td>
                    <td className="py-2.5 px-2.5 text-left font-mono-num text-emerald-700" dir="ltr">{formatMoney(r.b0_7, r.currency)}</td>
                    <td className="py-2.5 px-2.5 text-left font-mono-num text-sky-700" dir="ltr">{formatMoney(r.b8_30, r.currency)}</td>
                    <td className="py-2.5 px-2.5 text-left font-mono-num text-amber-800" dir="ltr">{formatMoney(r.b31_60, r.currency)}</td>
                    <td className="py-2.5 px-2.5 text-left font-mono-num font-bold text-rose-700" dir="ltr">{formatMoney(r.b60Plus, r.currency)}</td>
                    <td className="py-2.5 px-2.5 text-left font-mono-num font-extrabold text-indigo-950" dir="ltr">{formatMoney(r.total, r.currency)}</td>
                    <td className="py-2.5 px-2 text-center font-mono-num">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.oldestDays > 60 ? 'bg-rose-100 text-rose-800' : r.oldestDays > 30 ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'
                      }`}>
                        {r.oldestDays} يوم
                      </span>
                    </td>
                    <td className="no-print py-2.5 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => handleRemindCustomer(r)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                        title="إرسال تذكير واتساب للعميل فقط"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>واتساب</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
