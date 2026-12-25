import { FormEvent, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Pencil,
  Percent,
  Plus,
  Printer,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  Account,
  AccountType,
  ALL_CURRENCIES,
  CurrencyCode,
  formatMoney,
  Invoice,
  ShareholderRecord,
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
  settings: WorkspaceSettings;
  netProfitBase: number;
  onSaveShareholders: (nextShareholders: ShareholderRecord[]) => Promise<void>;
  onCreateAccount?: (input: {
    code: string;
    name: string;
    parentCode?: string;
    type: AccountType;
    isGroup: boolean;
    balance: number;
  }) => Promise<Account | null | void>;
  onOpenAccountStatement?: (account: Account) => void;
}

function getNextEquityCode(accounts: Account[]): string {
  const numericCodes = accounts
    .filter((a) => a.type === 'equity' || a.code.startsWith('31'))
    .map((a) => parseInt(a.code.replace(/\D/g, ''), 10))
    .filter((n) => Number.isFinite(n) && n >= 3100 && n < 3999);
  const maxCode = numericCodes.length > 0 ? Math.max(...numericCodes) : 3101;
  return String(maxCode + 1);
}

export function ShareholdersPanel({
  accounts,
  vouchers,
  invoices,
  settings,
  netProfitBase,
  onSaveShareholders,
  onCreateAccount,
  onOpenAccountStatement,
}: Props) {
  const shareholders = useMemo(
    () => (Array.isArray(settings.shareholders) ? settings.shareholders : []),
    [settings.shareholders]
  );
  const exactAccountBaseMap = useMemo(() => {
    if (!vouchers || !invoices) return null;
    return computeAllAccountsBaseBalanceExactMap(
      accounts.filter(isRecordActive),
      vouchers.filter(isVoucherActive),
      invoices.filter(isInvoiceActive),
      settings
    );
  }, [accounts, vouchers, invoices, settings]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [sharePercentage, setSharePercentage] = useState<string>('0');
  const [capitalAmount, setCapitalAmount] = useState<string>('0');
  const [capitalCurrency, setCapitalCurrency] = useState<CurrencyCode>(
    settings.baseCurrency || 'YER'
  );
  const [notes, setNotes] = useState('');
  const [createEquityAccount, setCreateEquityAccount] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const totalAllocatedPct = useMemo(
    () =>
      Number(
        shareholders
          .reduce((s, sh) => s + Math.max(0, Number(sh.sharePercentage) || 0), 0)
          .toFixed(2)
      ),
    [shareholders]
  );

  const remainingPct = Math.max(0, Number((100 - totalAllocatedPct).toFixed(2)));

  const openAddModal = () => {
    setEditingId(null);
    setName('');
    setPhone('');
    setSharePercentage('0');
    setCapitalAmount('0');
    setCapitalCurrency(settings.baseCurrency || 'YER');
    setNotes('');
    setCreateEquityAccount(true);
    setModalOpen(true);
  };

  const openEditModal = (sh: ShareholderRecord) => {
    setEditingId(sh.id);
    setName(sh.name);
    setPhone(sh.phone || '');
    setSharePercentage(String(Number(sh.sharePercentage) || 0));
    setCapitalAmount(String(Number(sh.capitalAmount) || 0));
    setCapitalCurrency(sh.capitalCurrency || settings.baseCurrency || 'YER');
    setNotes(sh.notes || '');
    setCreateEquityAccount(false);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;

    // Explicitly allow 0% ("مثلاً صفر مساهمة") up to 100%
    const parsedPct = Math.min(100, Math.max(0, Number(sharePercentage) || 0));
    const parsedCapital = Math.max(0, Number(capitalAmount) || 0);

    setSaving(true);
    setFeedback(null);
    try {
      let linkedCode = editingId
        ? shareholders.find((s) => s.id === editingId)?.accountCode || ''
        : '';

      if (!editingId && createEquityAccount && onCreateAccount) {
        const nextCode = getNextEquityCode(accounts);
        const createdAcc = await onCreateAccount({
          code: nextCode,
          name: `المساهم: ${cleanName}`,
          parentCode: '31',
          type: 'equity',
          isGroup: false,
          balance: parsedCapital,
        });
        linkedCode = createdAcc && typeof createdAcc === 'object' && 'code' in createdAcc
          ? createdAcc.code
          : nextCode;
      }

      const record: ShareholderRecord = {
        id: editingId || `sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        phone: phone.trim(),
        sharePercentage: Number(parsedPct.toFixed(2)),
        capitalAmount: Number(parsedCapital.toFixed(2)),
        capitalCurrency,
        accountCode: linkedCode,
        notes: notes.trim(),
        createdAt:
          (editingId && shareholders.find((s) => s.id === editingId)?.createdAt) || todayISO(),
      };

      const nextList = editingId
        ? shareholders.map((s) => (s.id === editingId ? record : s))
        : [...shareholders, record];

      await onSaveShareholders(nextList);
      setModalOpen(false);
      setFeedback(
        editingId
          ? `تم تحديث بيانات المساهم «${cleanName}» بنسبة ${record.sharePercentage}%.`
          : `تمت إضافة المساهم «${cleanName}» بنسبة ${record.sharePercentage}% وحفظه سحابياً.`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (sh: ShareholderRecord) => {
    const nextList = shareholders.filter((s) => s.id !== sh.id);
    await onSaveShareholders(nextList);
    setFeedback(`تم حذف المساهم «${sh.name}» من قائمة المساهمين.`);
  };

  return (
    <div className="space-y-4">
      {/* Header & Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-700" />
            <span>المساهمون وحصص الشركاء</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            يمكنك إضافة أي مساهم (مثل «أبي» أو أي شريك) بأي نسبة من <strong>0% (صفر مساهمة)</strong>{' '}
            حتى <strong>100%</strong>، مع ربطه اختيارياً بحساب في دليل الحسابات لمتابعة مسحوباته ومشاركاته.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="px-4 py-2 text-xs font-bold bg-sky-700 text-white rounded-lg hover:bg-sky-800 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة مساهم جديد</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">عدد المساهمين المسجلين</div>
          <div className="font-mono-num text-xl font-bold text-slate-950 mt-1">
            {shareholders.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">مجموع نسب المساهمة الموزعة</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono-num text-xl font-bold ${
                totalAllocatedPct > 100 ? 'text-rose-700' : 'text-sky-800'
              }`}
            >
              {totalAllocatedPct}%
            </span>
            <span className="text-[11px] text-slate-500">
              {totalAllocatedPct <= 100
                ? `(المتبقي غير الموزع: ${remainingPct}%)`
                : 'تجاوز 100% — راجع النسب'}
            </span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">
            صافي الربح التقديري (للتوزيع حسب النسب)
          </div>
          <div
            className={`font-mono-num text-xl font-bold mt-1 ${
              netProfitBase >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
            dir="ltr"
          >
            {formatMoney(netProfitBase, settings.baseCurrency)}
          </div>
        </div>
      </div>

      {feedback && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded hover:bg-emerald-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Shareholders List */}
      {shareholders.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-800">لا يوجد مساهمون مسجلون بعد</div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            أضف أول مساهم (مثلاً باسم «أبي» وبنسبة 0% أو أي نسبة تختارها) ليتم حفظه سحابياً ومتابعة حسابه ومساهمته.
          </p>
          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2 text-xs font-bold bg-sky-700 text-white rounded-lg hover:bg-sky-800 inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مساهم الآن</span>
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-bold">اسم المساهم</th>
                  <th className="py-2.5 px-3 font-bold">نسبة المساهمة</th>
                  <th className="py-2.5 px-3 font-bold">مبلغ المساهمة / رأس المال</th>
                  <th className="py-2.5 px-3 font-bold">نصيبه من صافي الربح</th>
                  <th className="py-2.5 px-3 font-bold">حسابه في الدليل</th>
                  <th className="py-2.5 px-3 font-bold">ملاحظات</th>
                  <th className="py-2.5 px-3 font-bold text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shareholders.map((sh) => {
                  const pct = Math.max(0, Number(sh.sharePercentage) || 0);
                  const profitShare = Number(((netProfitBase * pct) / 100).toFixed(2));
                  const linkedAcc = sh.accountCode
                    ? accounts.find((a) => a.code === sh.accountCode)
                    : undefined;
                  return (
                    <tr key={sh.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900">{sh.name}</div>
                        {sh.phone && (
                          <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                            {sh.phone}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono-num font-bold ${
                            pct === 0
                              ? 'bg-slate-100 text-slate-700'
                              : 'bg-sky-50 text-sky-900 border border-sky-200'
                          }`}
                        >
                          <Percent className="w-3 h-3" />
                          {pct === 0 ? '0% (صفر مساهمة)' : `${pct}%`}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono-num font-semibold text-slate-900" dir="ltr">
                        {formatMoney(
                          Number(sh.capitalAmount) || 0,
                          sh.capitalCurrency || settings.baseCurrency
                        )}
                      </td>
                      <td
                        className={`py-3 px-3 font-mono-num font-bold ${
                          pct === 0
                            ? 'text-slate-400'
                            : profitShare >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                        dir="ltr"
                      >
                        {formatMoney(profitShare, settings.baseCurrency)}
                      </td>
                      <td className="py-3 px-3">
                        {linkedAcc ? (
                          <div className="inline-flex items-center gap-1.5 text-slate-700">
                            <Wallet className="w-3.5 h-3.5 text-sky-700" />
                            <span className="font-mono-num font-bold">{linkedAcc.code}</span>
                            <span className="text-[11px] text-slate-500">
                              (
                              {formatMoney(
                                fromCents(
                                  toCents(
                                    exactAccountBaseMap?.get(linkedAcc.code)?.expectedBaseBalance ??
                                      linkedAcc.balance
                                  )
                                ),
                                settings.baseCurrency
                              )}
                              )
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600 max-w-[200px] truncate">
                        {sh.notes || '—'}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {linkedAcc && onOpenAccountStatement && (
                            <button
                              type="button"
                              onClick={() => onOpenAccountStatement(linkedAcc)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
                              title="كشف حساب المساهم"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(sh)}
                            className="p-1.5 rounded-lg border border-slate-200 text-sky-700 hover:bg-sky-50"
                            title="تعديل المساهم"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(sh)}
                            className="p-1.5 rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50"
                            title="حذف المساهم"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Shareholder Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="font-display font-bold text-base text-slate-950">
                {editingId ? 'تعديل بيانات المساهم' : 'إضافة مساهم جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs flex-1 overflow-y-auto">
              <label className="block space-y-1">
                <span className="font-bold text-slate-700">اسم المساهم *</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: أبي — أو اسم الشريك / المساهم"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </label>

              <div className="space-y-1.5">
                <label className="block space-y-1">
                  <span className="font-bold text-slate-700">
                    نسبة المساهمة (%) — يقبل 0 (صفر مساهمة) حتى 100%
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    dir="ltr"
                    value={sharePercentage}
                    onChange={(e) => setSharePercentage(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-num font-bold focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[0, 10, 25, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSharePercentage(String(preset))}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                        Number(sharePercentage) === preset
                          ? 'bg-sky-700 text-white border-sky-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset === 0 ? '0% (صفر مساهمة)' : `${preset}%`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 space-y-1">
                  <span className="font-bold text-slate-700">مبلغ المساهمة (اختياري)</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    dir="ltr"
                    value={capitalAmount}
                    onChange={(e) => setCapitalAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-num font-semibold"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-bold text-slate-700">العملة</span>
                  <select
                    value={capitalCurrency}
                    onChange={(e) => setCapitalCurrency(e.target.value as CurrencyCode)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-bold"
                  >
                    {ALL_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-bold text-slate-700">رقم الهاتف (اختياري)</span>
                <input
                  type="text"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="77xxxxxxx"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-num"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-slate-700">ملاحظات</span>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: مساهمة رمزية / بدون نسبة أرباح"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>

              {!editingId && onCreateAccount && (
                <label className="flex items-center gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createEquityAccount}
                    onChange={(e) => setCreateEquityAccount(e.target.checked)}
                    className="w-4 h-4 accent-sky-700"
                  />
                  <span className="text-slate-700 font-semibold">
                    إنشاء حساب فرعي تلقائياً للمساهم في دليل الحسابات (حقوق الملكية)
                  </span>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving || !name.trim()}
                className="px-5 py-2 text-xs font-bold bg-sky-700 text-white rounded-lg hover:bg-sky-800 disabled:opacity-50"
              >
                {saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديل' : 'حفظ المساهم'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
