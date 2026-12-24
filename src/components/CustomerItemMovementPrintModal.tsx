import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Printer, SlidersHorizontal, Users, X } from 'lucide-react';
import { clearBixolonDirectPrintMode } from '../lib/bixolonThermalPrinter';
import {
  ALL_CURRENCIES,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  Party,
  todayISO,
  WorkspaceSettings,
} from '../types/amh';

export interface CustomerSoldItemPrintRow {
  key: string;
  productId: string;
  productName: string;
  sku: string;
  partyId: string;
  partyKey: string;
  partyName: string;
  partyCategory: string;
  currency: CurrencyCode;
  saleQty: number;
  saleTotalNative: number;
  avgSalePriceNative: number;
  salePriceCount: number;
  returnQty: number;
  returnTotalNative: number;
  avgReturnPriceNative: number;
  returnPriceCount: number;
  netQty: number;
  netTotalNative: number;
  lastDate: string;
}

export interface MovementLedgerPrintRow {
  id: string;
  date: string;
  refNo: string;
  movementLabel: string;
  direction: 'in' | 'out';
  productName: string;
  partyName: string;
  currency: CurrencyCode;
  qty: number;
  qtyIn: number;
  qtyOut: number;
  unitPriceNative: number;
  totalNative: number;
}

interface Props {
  settings: WorkspaceSettings;
  parties: Party[];
  soldItems: CustomerSoldItemPrintRow[];
  ledgerRows: MovementLedgerPrintRow[];
  initialMode: 'customer_sold_items' | 'current_ledger';
  initialPartyId?: string;
  initialPartyName?: string;
  dateFrom?: string;
  dateTo?: string;
  activeFilterLabel: string;
  onClose: () => void;
}

export function CustomerItemMovementPrintModal({
  settings,
  parties,
  soldItems,
  ledgerRows,
  initialMode,
  initialPartyId,
  initialPartyName,
  dateFrom,
  dateTo,
  activeFilterLabel,
  onClose,
}: Props) {
  const [printMode, setPrintMode] = useState<'customer_sold_items' | 'current_ledger'>(initialMode);
  const [selectedPartyFilter, setSelectedPartyFilter] = useState<string>(
    initialPartyId ? `id:${initialPartyId}` : initialPartyName ? `name:${initialPartyName}` : 'ALL'
  );
  const [includeNetFinancials, setIncludeNetFinancials] = useState(true);
  const [groupByCustomer, setGroupByCustomer] = useState(true);
  const [hideZeroNetQty, setHideZeroNetQty] = useState(false);

  useEffect(() => {
    document.body.classList.add('amh-modal-print');
    return () => {
      if (document.querySelectorAll('.amh-print-portal').length <= 1) {
        document.body.classList.remove('amh-modal-print');
      }
    };
  }, []);

  // Build customer choices dynamically from available sold items & known customers
  const customerChoices = useMemo(() => {
    const map = new Map<string, { value: string; label: string; category: string }>();
    for (const r of soldItems) {
      const value = r.partyId ? `id:${r.partyId}` : `name:${r.partyName}`;
      if (!map.has(value)) {
        map.set(value, {
          value,
          label: r.partyName,
          category: r.partyCategory,
        });
      }
    }
    if (initialPartyId && !map.has(`id:${initialPartyId}`)) {
      const p = parties.find((x) => x.id === initialPartyId);
      if (p) {
        map.set(`id:${p.id}`, {
          value: `id:${p.id}`,
          label: p.name,
          category: p.category || 'عام',
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'ar'));
  }, [soldItems, parties, initialPartyId]);

  const matchesSelectedParty = (partyId: string, partyName: string) => {
    if (selectedPartyFilter === 'ALL') return true;
    if (selectedPartyFilter.startsWith('id:')) {
      const targetId = selectedPartyFilter.slice(3);
      const targetParty = parties.find((p) => p.id === targetId);
      if (partyId === targetId) return true;
      if (targetParty && partyName.trim().toLowerCase() === targetParty.name.trim().toLowerCase()) {
        return true;
      }
      return false;
    }
    if (selectedPartyFilter.startsWith('name:')) {
      const targetName = selectedPartyFilter.slice(5).trim().toLowerCase();
      return partyName.trim().toLowerCase() === targetName;
    }
    return true;
  };

  const filteredSoldRows = useMemo(() => {
    return soldItems.filter((r) => {
      if (!matchesSelectedParty(r.partyId, r.partyName)) return false;
      if (hideZeroNetQty && Math.abs(r.netQty) < 0.001) return false;
      return true;
    });
  }, [soldItems, selectedPartyFilter, hideZeroNetQty, parties]);

  const filteredLedgerRows = useMemo(() => {
    return ledgerRows.filter((r) => matchesSelectedParty('', r.partyName));
  }, [ledgerRows, selectedPartyFilter, parties]);

  const selectedPartyLabel = useMemo(() => {
    if (selectedPartyFilter === 'ALL') return 'جميع العملاء';
    const found = customerChoices.find((c) => c.value === selectedPartyFilter);
    if (found) return found.label;
    if (initialPartyName) return initialPartyName;
    return 'عميل محدد';
  }, [selectedPartyFilter, customerChoices, initialPartyName]);

  const soldGroups = useMemo(() => {
    if (!groupByCustomer || selectedPartyFilter !== 'ALL') {
      return [
        {
          partyName: selectedPartyLabel,
          rows: filteredSoldRows,
        },
      ];
    }
    const map = new Map<string, CustomerSoldItemPrintRow[]>();
    for (const r of filteredSoldRows) {
      const list = map.get(r.partyName) || [];
      list.push(r);
      map.set(r.partyName, list);
    }
    return Array.from(map.entries())
      .map(([partyName, rows]) => ({ partyName, rows }))
      .sort((a, b) => a.partyName.localeCompare(b.partyName, 'ar'));
  }, [filteredSoldRows, groupByCustomer, selectedPartyFilter, selectedPartyLabel]);

  const soldTotals = useMemo(() => {
    let totalSaleQty = 0;
    let totalReturnQty = 0;
    let totalNetQty = 0;
    const byCurrency: Record<
      CurrencyCode,
      { saleTotal: number; returnTotal: number; netTotal: number }
    > = {
      USD: { saleTotal: 0, returnTotal: 0, netTotal: 0 },
      YER: { saleTotal: 0, returnTotal: 0, netTotal: 0 },
      SAR: { saleTotal: 0, returnTotal: 0, netTotal: 0 },
    };
    for (const r of filteredSoldRows) {
      totalSaleQty += r.saleQty;
      totalReturnQty += r.returnQty;
      totalNetQty += r.netQty;
      byCurrency[r.currency].saleTotal = Number(
        (byCurrency[r.currency].saleTotal + r.saleTotalNative).toFixed(2)
      );
      byCurrency[r.currency].returnTotal = Number(
        (byCurrency[r.currency].returnTotal + r.returnTotalNative).toFixed(2)
      );
      byCurrency[r.currency].netTotal = Number(
        (byCurrency[r.currency].netTotal + r.netTotalNative).toFixed(2)
      );
    }
    return {
      totalSaleQty: Number(totalSaleQty.toFixed(2)),
      totalReturnQty: Number(totalReturnQty.toFixed(2)),
      totalNetQty: Number(totalNetQty.toFixed(2)),
      byCurrency,
    };
  }, [filteredSoldRows]);

  const ledgerTotals = useMemo(() => {
    let totalQtyIn = 0;
    let totalQtyOut = 0;
    const byCur: Record<CurrencyCode, number> = { USD: 0, YER: 0, SAR: 0 };
    for (const r of filteredLedgerRows) {
      totalQtyIn += r.qtyIn;
      totalQtyOut += r.qtyOut;
      byCur[r.currency] = Number(
        (byCur[r.currency] + (r.direction === 'out' ? r.totalNative : -r.totalNative)).toFixed(2)
      );
    }
    return {
      totalQtyIn: Number(totalQtyIn.toFixed(2)),
      totalQtyOut: Number(totalQtyOut.toFixed(2)),
      netQty: Number((totalQtyIn - totalQtyOut).toFixed(2)),
      byCur,
    };
  }, [filteredLedgerRows]);

  const handlePrint = () => {
    clearBixolonDirectPrintMode();
    window.focus();
    window.print();
  };

  return createPortal(
    <div
      className="amh-print-portal fixed inset-0 z-[9995] bg-slate-950/75 backdrop-blur-xs flex flex-col"
      dir="rtl"
      role="dialog"
      aria-modal="true"
    >
      {/* Top Toolbar + Print Options (Hidden when printing) */}
      <div className="no-print bg-[#111214] text-white border-b border-[#D9B23B]/40 px-4 py-3 space-y-2.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#D9B23B]/15 border border-[#D9B23B]/40 flex items-center justify-center text-[#F4D87B]">
              <Printer className="w-4 h-4" />
            </div>
            <div>
              <div className="font-display text-sm font-bold text-[#F4D87B]">
                خيارات ومعاينة طباعة حركة الأصناف
              </div>
              <div className="text-[11px] text-slate-400">
                تقرير مخصص بدون إظهار التكلفة أو الأرباح — جاهز للطباعة A4
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 text-xs font-extrabold rounded-lg bg-gradient-to-b from-[#EED06B] to-[#C89E26] text-[#111214] hover:from-[#F6DF87] hover:to-[#D9B036] inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة الآن (A4)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              title="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Interactive Print Options Bar */}
        <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-3 pt-2 border-t border-white/10 text-xs">
          <div className="flex items-center gap-1 p-1 bg-white/5 rounded-lg border border-white/10">
            <button
              type="button"
              onClick={() => setPrintMode('customer_sold_items')}
              className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                printMode === 'customer_sold_items'
                  ? 'bg-[#D9B23B] text-[#111214]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              حركة أصناف العميل (بيع ومرتجع وصافي العدد)
            </button>
            <button
              type="button"
              onClick={() => setPrintMode('current_ledger')}
              className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                printMode === 'current_ledger'
                  ? 'bg-[#D9B23B] text-[#111214]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              كشف الحركة التفصيلي (بدون أرباح)
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#F4D87B]" />
            <select
              value={selectedPartyFilter}
              onChange={(e) => setSelectedPartyFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-[#1C1F25] border border-white/15 text-white text-xs font-semibold"
            >
              <option value="ALL">جميع العملاء ({customerChoices.length})</option>
              {customerChoices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          {printMode === 'customer_sold_items' && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-200">
                <input
                  type="checkbox"
                  checked={includeNetFinancials}
                  onChange={(e) => setIncludeNetFinancials(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#D9B23B] rounded"
                />
                <span>إظهار الصافي المالي</span>
              </label>

              {selectedPartyFilter === 'ALL' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-200">
                  <input
                    type="checkbox"
                    checked={groupByCustomer}
                    onChange={(e) => setGroupByCustomer(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#D9B23B] rounded"
                  />
                  <span>تقسيم جدول لكل عميل</span>
                </label>
              )}

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-200">
                <input
                  type="checkbox"
                  checked={hideZeroNetQty}
                  onChange={(e) => setHideZeroNetQty(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#D9B23B] rounded"
                />
                <span>إخفاء ما صافي عدده (0)</span>
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable A4 Paper Body */}
      <div className="print-scroll-body flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="bg-white max-w-4xl mx-auto rounded-xl border border-slate-300 p-6 sm:p-8 text-slate-900 space-y-5">
          {/* Crystal Print Paper Header */}
          <div className="border-2 border-slate-900 p-1">
            <div className="border border-slate-400 p-4">
              <div className="h-1.5 w-full bg-slate-900 mb-3" />
              <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-slate-900 pb-3">
                <div>
                  <div className="font-display text-xl font-extrabold text-slate-950">
                    {settings.companyName}
                  </div>
                  {settings.companyAddress && (
                    <div className="text-xs text-slate-700 mt-0.5">{settings.companyAddress}</div>
                  )}
                  {settings.companyPhone && (
                    <div className="text-xs font-mono-num text-slate-700" dir="ltr">
                      {settings.companyPhone}
                    </div>
                  )}
                </div>

                <div className="text-center">
                  <div className="font-display text-base font-extrabold px-4 py-1.5 bg-slate-900 text-white rounded">
                    {printMode === 'customer_sold_items'
                      ? 'كشف حركة الأصناف المباعة والمرتجعة للعميل'
                      : 'كشف حركة الأصناف التفصيلي'}
                  </div>
                  <div className="text-xs font-mono-num text-slate-700 mt-1.5 font-bold">
                    تاريخ الطباعة: {todayISO()} · الفترة: {dateFrom || 'البداية'} ←{' '}
                    {dateTo || todayISO()}
                  </div>
                </div>

                {settings.companyLogo ? (
                  <img
                    src={settings.companyLogo}
                    alt={settings.companyName}
                    className="h-14 w-auto object-contain"
                  />
                ) : (
                  <div className="text-left text-xs font-bold text-slate-700 font-mono-num">
                    AMH ERP
                  </div>
                )}
              </div>

              <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                  <span className="text-slate-500">العميل: </span>
                  <strong className="text-slate-900">{selectedPartyLabel}</strong>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                  <span className="text-slate-500">عدد السجلات: </span>
                  <strong className="font-mono-num text-slate-900">
                    {printMode === 'customer_sold_items'
                      ? filteredSoldRows.length
                      : filteredLedgerRows.length}
                  </strong>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 col-span-2">
                  <span className="text-slate-500">نطاق الفلتر: </span>
                  <span className="font-semibold text-slate-800">{activeFilterLabel}</span>
                </div>
              </div>
            </div>
          </div>

          {/* PRINT MODE 1: Customer Sold & Returned Items */}
          {printMode === 'customer_sold_items' && (
            <div className="space-y-5">
              {filteredSoldRows.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 border border-slate-200 rounded-lg">
                  لا توجد أصناف مباعة أو مرتجعة مطابقة للتحديد الحالي.
                </div>
              ) : (
                soldGroups.map((grp) => {
                  const grpSaleQty = grp.rows.reduce((s, r) => s + r.saleQty, 0);
                  const grpReturnQty = grp.rows.reduce((s, r) => s + r.returnQty, 0);
                  const grpNetQty = grp.rows.reduce((s, r) => s + r.netQty, 0);
                  return (
                    <div
                      key={grp.partyName}
                      className="border border-slate-300 rounded-lg overflow-hidden print-avoid-break"
                    >
                      {soldGroups.length > 1 && (
                        <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-300 flex items-center justify-between text-xs font-bold text-slate-900">
                          <span>العميل: {grp.partyName}</span>
                          <span className="font-mono-num text-slate-700">
                            {grp.rows.length} صنف · صافي العدد: {grpNetQty}
                          </span>
                        </div>
                      )}
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-900 text-white border-b border-slate-400">
                            <th className="py-2 px-2 text-center w-9 border-l border-slate-700">#</th>
                            <th className="py-2 px-3 text-right border-l border-slate-700">
                              اسم الصنف
                            </th>
                            {!groupByCustomer && selectedPartyFilter === 'ALL' && (
                              <th className="py-2 px-2.5 text-right border-l border-slate-700">
                                العميل
                              </th>
                            )}
                            <th className="py-2 px-2.5 text-center border-l border-slate-700">
                              العملة
                            </th>
                            <th className="py-2 px-2.5 text-left border-l border-slate-700">
                              سعر البيع
                            </th>
                            <th className="py-2 px-2.5 text-center border-l border-slate-700">
                              العدد (بيع)
                            </th>
                            <th className="py-2 px-2.5 text-left border-l border-slate-700">
                              سعر المرتجع
                            </th>
                            <th className="py-2 px-2.5 text-center border-l border-slate-700">
                              العدد (مرتجع)
                            </th>
                            <th className="py-2 px-2.5 text-center border-l border-slate-700">
                              صافي العدد
                            </th>
                            {includeNetFinancials && (
                              <th className="py-2 px-3 text-left">صافي القيمة</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {grp.rows.map((r, idx) => (
                            <tr key={r.key} className={idx % 2 === 1 ? 'bg-slate-50/70' : ''}>
                              <td className="py-2 px-2 text-center font-mono-num text-slate-500 border-l border-slate-200">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-900 border-l border-slate-200">
                                <div>{r.productName}</div>
                                {r.sku && (
                                  <div className="text-[10px] font-mono-num text-slate-500">
                                    {r.sku}
                                  </div>
                                )}
                              </td>
                              {!groupByCustomer && selectedPartyFilter === 'ALL' && (
                                <td className="py-2 px-2.5 text-slate-800 border-l border-slate-200">
                                  {r.partyName}
                                </td>
                              )}
                              <td className="py-2 px-2.5 text-center font-mono-num font-bold border-l border-slate-200">
                                {r.currency}
                              </td>
                              <td
                                className="py-2 px-2.5 text-left font-mono-num font-semibold text-slate-900 border-l border-slate-200"
                                dir="ltr"
                              >
                                {r.saleQty > 0 ? (
                                  <div>
                                    <span>{formatMoney(r.avgSalePriceNative, r.currency)}</span>
                                    {r.salePriceCount > 1 && (
                                      <span className="text-[10px] text-slate-500 mr-1">
                                        (متوسط)
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono-num font-bold text-slate-900 border-l border-slate-200">
                                {r.saleQty > 0 ? r.saleQty : '0'}
                              </td>
                              <td
                                className="py-2 px-2.5 text-left font-mono-num text-amber-800 border-l border-slate-200"
                                dir="ltr"
                              >
                                {r.returnQty > 0 ? (
                                  <div>
                                    <span>{formatMoney(r.avgReturnPriceNative, r.currency)}</span>
                                    {r.returnPriceCount > 1 && (
                                      <span className="text-[10px] text-slate-500 mr-1">
                                        (متوسط)
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono-num font-bold text-amber-800 border-l border-slate-200">
                                {r.returnQty > 0 ? r.returnQty : '0'}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono-num font-extrabold text-slate-950 border-l border-slate-200">
                                {r.netQty}
                              </td>
                              {includeNetFinancials && (
                                <td
                                  className="py-2 px-3 text-left font-mono-num font-bold text-slate-900"
                                  dir="ltr"
                                >
                                  {formatMoney(r.netTotalNative, r.currency)}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-100 font-extrabold text-slate-900 border-t-2 border-slate-400">
                            <td
                              colSpan={!groupByCustomer && selectedPartyFilter === 'ALL' ? 5 : 4}
                              className="py-2.5 px-3"
                            >
                              {soldGroups.length > 1 ? `إجمالي (${grp.partyName})` : 'الإجمالي العام'}
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-mono-num">
                              {Number(grpSaleQty.toFixed(2))}
                            </td>
                            <td className="py-2.5 px-2.5" />
                            <td className="py-2.5 px-2.5 text-center font-mono-num text-amber-900">
                              {Number(grpReturnQty.toFixed(2))}
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-mono-num text-slate-950">
                              {Number(grpNetQty.toFixed(2))}
                            </td>
                            {includeNetFinancials && (
                              <td className="py-2.5 px-3 text-left font-mono-num" dir="ltr">
                                {ALL_CURRENCIES.filter((c) =>
                                  grp.rows.some((x) => x.currency === c)
                                )
                                  .map((c) =>
                                    formatMoney(
                                      grp.rows
                                        .filter((x) => x.currency === c)
                                        .reduce((s, x) => s + x.netTotalNative, 0),
                                      c
                                    )
                                  )
                                  .join(' | ') || '—'}
                              </td>
                            )}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  );
                })
              )}

              {/* Grand Multi-Currency Totals Strip for Customer Sold Items */}
              {filteredSoldRows.length > 0 && (
                <div className="border-2 border-slate-900 rounded-lg p-3.5 bg-slate-50 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-600 font-semibold">إجمالي الكميات</div>
                    <div className="font-mono-num font-extrabold text-slate-950 mt-0.5">
                      بيع: {soldTotals.totalSaleQty} · مرتجع: {soldTotals.totalReturnQty}
                    </div>
                    <div className="font-mono-num font-extrabold text-slate-950">
                      صافي العدد: {soldTotals.totalNetQty} قطعة
                    </div>
                  </div>
                  {ALL_CURRENCIES.map((cur) => {
                    const b = soldTotals.byCurrency[cur];
                    if (b.saleTotal === 0 && b.returnTotal === 0 && b.netTotal === 0) return null;
                    return (
                      <div key={cur} className="border-r border-slate-300 pr-3">
                        <div className="text-[11px] font-bold text-slate-700">
                          {CURRENCY_NAMES[cur]} ({cur})
                        </div>
                        <div className="font-mono-num text-[11px] text-slate-600 mt-0.5" dir="ltr">
                          بيع: {formatMoney(b.saleTotal, cur)} · مرتجع:{' '}
                          {formatMoney(b.returnTotal, cur)}
                        </div>
                        <div className="font-mono-num font-extrabold text-slate-950 mt-0.5" dir="ltr">
                          الصافي: {formatMoney(b.netTotal, cur)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* PRINT MODE 2: Detailed Chronological Movement Ledger (NO PROFITS) */}
          {printMode === 'current_ledger' && (
            <div className="space-y-4">
              {filteredLedgerRows.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 border border-slate-200 rounded-lg">
                  لا توجد حركات مطابقة للفلاتر الحالية.
                </div>
              ) : (
                <div className="border border-slate-300 rounded-lg overflow-hidden">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-900 text-white border-b border-slate-400">
                        <th className="py-2 px-2.5 text-right border-l border-slate-700">التاريخ</th>
                        <th className="py-2 px-2.5 text-right border-l border-slate-700">المرجع</th>
                        <th className="py-2 px-2.5 text-right border-l border-slate-700">النوع</th>
                        <th className="py-2 px-2.5 text-right border-l border-slate-700">الصنف</th>
                        <th className="py-2 px-2.5 text-right border-l border-slate-700">الطرف</th>
                        <th className="py-2 px-2 text-center border-l border-slate-700">العملة</th>
                        <th className="py-2 px-2 text-center border-l border-slate-700">العدد</th>
                        <th className="py-2 px-2.5 text-left border-l border-slate-700">
                          سعر الوحدة
                        </th>
                        <th className="py-2 px-2.5 text-left">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredLedgerRows.map((r, idx) => (
                        <tr key={r.id} className={idx % 2 === 1 ? 'bg-slate-50/70' : ''}>
                          <td className="py-1.5 px-2.5 font-mono-num whitespace-nowrap border-l border-slate-200">
                            {r.date}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono-num font-semibold border-l border-slate-200">
                            {r.refNo}
                          </td>
                          <td className="py-1.5 px-2.5 border-l border-slate-200">
                            {r.movementLabel}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold border-l border-slate-200">
                            {r.productName}
                          </td>
                          <td className="py-1.5 px-2.5 border-l border-slate-200">{r.partyName}</td>
                          <td className="py-1.5 px-2 text-center font-mono-num font-bold border-l border-slate-200">
                            {r.currency}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono-num font-bold border-l border-slate-200">
                            {r.direction === 'in' ? `+${r.qty}` : `-${r.qty}`}
                          </td>
                          <td className="py-1.5 px-2.5 text-left font-mono-num border-l border-slate-200" dir="ltr">
                            {formatMoney(r.unitPriceNative, r.currency)}
                          </td>
                          <td className="py-1.5 px-2.5 text-left font-mono-num font-bold" dir="ltr">
                            {formatMoney(r.totalNative, r.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-extrabold border-t-2 border-slate-400">
                        <td colSpan={6} className="py-2.5 px-3">
                          الإجمالي ({filteredLedgerRows.length} حركة · وارد +{ledgerTotals.totalQtyIn}{' '}
                          · صادر -{ledgerTotals.totalQtyOut})
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono-num">
                          صافي: {ledgerTotals.netQty > 0 ? `+${ledgerTotals.netQty}` : ledgerTotals.netQty}
                        </td>
                        <td className="py-2.5 px-2.5" />
                        <td className="py-2.5 px-2.5 text-left font-mono-num" dir="ltr">
                          {ALL_CURRENCIES.filter((c) => Math.abs(ledgerTotals.byCur[c]) > 0.001)
                            .map((c) => formatMoney(ledgerTotals.byCur[c], c))
                            .join(' | ') || '—'}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Print Signatures */}
          <div className="grid grid-cols-3 gap-6 pt-6 mt-4 border-t-2 border-slate-900 text-center text-xs text-slate-800">
            <div>
              <div className="font-bold">إعداد المحاسب</div>
              <div className="mt-6 border-t border-slate-400 pt-1">التوقيع</div>
            </div>
            <div>
              <div className="font-bold">المراجعة والتدقيق</div>
              <div className="mt-6 border-t border-slate-400 pt-1">التوقيع</div>
            </div>
            <div>
              <div className="font-bold">توقيع العميل / المستلم</div>
              <div className="mt-6 border-t border-slate-400 pt-1">الاسم والتوقيع</div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom quick status bar on screen */}
      <div className="no-print bg-[#111214] border-t border-white/10 px-4 py-2 text-[11px] text-slate-300 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#F4D87B]" />
          <span>يتم إخفاء أسعار التكلفة والأرباح تلقائياً في نسخة الطباعة</span>
        </span>
        <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
          <Check className="w-3.5 h-3.5" />
          <span>جاهز لطباعة A4</span>
        </span>
      </div>
    </div>,
    document.body
  );
}
