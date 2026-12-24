import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FileText,
  FileUp,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  analyzePdfOrTextAccountsSmart,
  formatFriendlyPdfFetchError,
  SmartAccountUpdateActionMode,
  SmartPdfAccountRow,
} from '../lib/smartPdfAccounts';
import { cleanPhoneForSave } from '../lib/whatsapp';
import { ContactPickerButton } from './ContactPickerButton';
import {
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  Party,
  PartyType,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  open: boolean;
  parties: Party[];
  settings: WorkspaceSettings;
  onClose: () => void;
  onCreateParty?: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onImportDone: (summary: { created: number; updated: number }) => void;
}

export function SmartPdfAccountsImportModal({
  open,
  parties,
  settings,
  onClose,
  onCreateParty,
  onUpdateParty,
  onImportDone,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const countryCode = settings.whatsappCountryCode || '967';

  const [inputTab, setInputTab] = useState<'pdf' | 'paste'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>('YER');
  const [globalMatchedActionMode, setGlobalMatchedActionMode] =
    useState<Exclude<SmartAccountUpdateActionMode, 'create_new'>>('update_opening');
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<'gemini_ai' | 'local_offline' | null>(null);
  const [rows, setRows] = useState<SmartPdfAccountRow[]>([]);

  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });

  const partyById = useMemo(() => {
    const map = new Map<string, Party>();
    parties.forEach((p) => map.set(p.id, p));
    return map;
  }, [parties]);

  const selectedRows = useMemo(
    () => rows.filter((r) => r.selected && String(r.name || '').trim()),
    [rows]
  );

  const totals = useMemo(() => {
    const debit: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const credit: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    let newCount = 0;
    let updateCount = 0;

    selectedRows.forEach((r) => {
      if (r.actionMode !== 'create_new' && r.matchedPartyId) updateCount++;
      else newCount++;

      if (r.yerBalance > 0) debit.YER += r.yerBalance;
      else if (r.yerBalance < 0) credit.YER += Math.abs(r.yerBalance);

      if (r.sarBalance > 0) debit.SAR += r.sarBalance;
      else if (r.sarBalance < 0) credit.SAR += Math.abs(r.sarBalance);

      if (r.usdBalance > 0) debit.USD += r.usdBalance;
      else if (r.usdBalance < 0) credit.USD += Math.abs(r.usdBalance);
    });

    return { debit, credit, newCount, updateCount };
  }, [selectedRows]);

  if (!open) return null;

  const applyGlobalMatchedAction = (
    nextMode: Exclude<SmartAccountUpdateActionMode, 'create_new'>
  ) => {
    setGlobalMatchedActionMode(nextMode);
    setRows((prev) =>
      prev.map((r) => (r.matchedPartyId ? { ...r, actionMode: nextMode } : r))
    );
  };

  const handleBindRowToParty = (rowId: string, partyId: string) => {
    if (!partyId) {
      updateRow(rowId, {
        matchedPartyId: null,
        matchedPartyName: null,
        actionMode: 'create_new',
      });
      return;
    }
    const found = partyById.get(partyId);
    if (!found) return;
    updateRow(rowId, {
      matchedPartyId: found.id,
      matchedPartyName: found.name,
      actionMode: globalMatchedActionMode,
      phone: found.phone || undefined,
    });
  };

  const handleAnalyze = async (preferOfflineLocal = false) => {
    if (inputTab === 'pdf' && !selectedFile) {
      setErrorMsg('يرجى اختيار ملف PDF أولاً.');
      return;
    }
    if (inputTab === 'paste' && !pastedText.trim()) {
      setErrorMsg('يرجى لصق كشف الحسابات والأرصدة أولاً.');
      return;
    }
    setErrorMsg(null);
    setAnalyzing(true);
    try {
      const result = await analyzePdfOrTextAccountsSmart({
        file: inputTab === 'pdf' ? selectedFile : null,
        pastedText: inputTab === 'paste' ? pastedText : undefined,
        defaultCurrency,
        existingParties: parties,
        preferOfflineLocal,
      });
      setRows(
        result.rows.map((r) =>
          r.matchedPartyId ? { ...r, actionMode: globalMatchedActionMode } : r
        )
      );
      setAiSummary(result.detectedSummary);
      setSourceMode(result.sourceMode);
      if (result.rows.length === 0) {
        setErrorMsg(
          'لم يتم العثور على صفوف حسابات واضحة في الملف. تأكد من أن الملف يحتوي على أسماء حسابات وأرصدة ثم أعد المحاولة.'
        );
      }
    } catch (err) {
      setErrorMsg(
        formatFriendlyPdfFetchError(err instanceof Error ? err.message : 'تعذر تحليل الملف.')
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const updateRow = (rowId: string, patch: Partial<SmartPdfAccountRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const addEmptyRow = () => {
    setRows((prev) => [
      ...prev,
      {
        rowId: `manual_${Date.now()}`,
        selected: true,
        name: '',
        partyType: 'customer',
        phone: '',
        category: 'عام',
        yerBalance: 0,
        sarBalance: 0,
        usdBalance: 0,
        notes: '',
        confidence: 'high',
        matchedPartyId: null,
        matchedPartyName: null,
        actionMode: 'create_new',
      },
    ]);
  };

  const flipSelectedSigns = () => {
    setRows((prev) =>
      prev.map((r) =>
        r.selected
          ? {
              ...r,
              yerBalance: r.yerBalance !== 0 ? -r.yerBalance : 0,
              sarBalance: r.sarBalance !== 0 ? -r.sarBalance : 0,
              usdBalance: r.usdBalance !== 0 ? -r.usdBalance : 0,
            }
          : r
      )
    );
  };

  const handleConfirmImport = async () => {
    if (selectedRows.length === 0 || importing) return;
    setImporting(true);
    setErrorMsg(null);
    setImportProgress({ done: 0, total: selectedRows.length });

    const baseCur = settings.baseCurrency || 'YER';
    const rates = getEffectiveRates(settings);
    const toBaseTotal = (ob: Record<CurrencyCode, number>) =>
      Number(
        (
          ob.YER * (baseCur === 'YER' ? 1 : rates.YER || 1) +
          ob.SAR * (baseCur === 'SAR' ? 1 : rates.SAR || 1) +
          ob.USD * (baseCur === 'USD' ? 1 : rates.USD || 1)
        ).toFixed(2)
      );

    let created = 0;
    let updated = 0;

    try {
      for (let i = 0; i < selectedRows.length; i++) {
        const row = selectedRows[i];
        const pdfBalances: Record<CurrencyCode, number> = {
          YER: Number((Number(row.yerBalance) || 0).toFixed(2)),
          SAR: Number((Number(row.sarBalance) || 0).toFixed(2)),
          USD: Number((Number(row.usdBalance) || 0).toFixed(2)),
        };
        const pdfBase = toBaseTotal(pdfBalances);
        const cleanedPhone = (row.phone || '').trim()
          ? cleanPhoneForSave(row.phone.trim(), countryCode)
          : '';

        const matchedParty =
          row.actionMode !== 'create_new' && row.matchedPartyId
            ? partyById.get(row.matchedPartyId) || null
            : null;

        if (matchedParty) {
          const oldOpen: Record<CurrencyCode, number> = {
            YER: Number(matchedParty.openingBalances?.YER || 0),
            SAR: Number(matchedParty.openingBalances?.SAR || 0),
            USD: Number(matchedParty.openingBalances?.USD || 0),
          };
          const oldOpenBase = toBaseTotal(oldOpen);

          let nextOpeningBalances: Record<CurrencyCode, number> = pdfBalances;
          let nextBalance = matchedParty.balance || 0;

          if (row.actionMode === 'set_direct_balance') {
            // Set customer's current balance directly to the PDF balance
            nextOpeningBalances = pdfBalances;
            nextBalance = pdfBase;
          } else if (row.actionMode === 'add_to_balance') {
            // Add PDF amounts onto existing opening & current balance
            nextOpeningBalances = {
              YER: Number((oldOpen.YER + pdfBalances.YER).toFixed(2)),
              SAR: Number((oldOpen.SAR + pdfBalances.SAR).toFixed(2)),
              USD: Number((oldOpen.USD + pdfBalances.USD).toFixed(2)),
            };
            nextBalance = Number(((matchedParty.balance || 0) + pdfBase).toFixed(2));
          } else {
            // Default: 'update_opening' — replace openingBalances and adjust current balance by delta
            const deltaBase = pdfBase - oldOpenBase;
            nextOpeningBalances = pdfBalances;
            nextBalance = Number(((matchedParty.balance || 0) + deltaBase).toFixed(2));
          }

          await onUpdateParty(matchedParty.id, {
            phone: cleanedPhone || matchedParty.phone || '',
            category: row.category || matchedParty.category || 'عام',
            notes: row.notes || matchedParty.notes || '',
            openingBalances: nextOpeningBalances,
            balance: nextBalance,
          });
          updated++;
        } else if (onCreateParty) {
          const accountCode = row.partyType === 'supplier' ? '2101' : '1201';
          await onCreateParty({
            name: row.name.trim(),
            partyType: row.partyType,
            category: row.category || 'عام',
            phone: cleanedPhone,
            email: '',
            address: '',
            accountCode,
            priceTier: 'retail',
            creditLimit: 0,
            loyaltyPoints: 0,
            balance: pdfBase,
            openingBalances: pdfBalances,
            notes: row.notes
              ? `${row.notes} (استيراد ذكي من PDF)`
              : 'مستورد ذكياً برصيد افتتاحي من ملف PDF',
          });
          created++;
        }

        setImportProgress({ done: i + 1, total: selectedRows.length });
      }

      onImportDone({ created, updated });
      setRows([]);
      setSelectedFile(null);
      setPastedText('');
      setAiSummary(null);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ بعض الحسابات في قاعدة البيانات.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-1 sm:p-2.5"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-[98vw] 2xl:max-w-[1520px] max-h-[96dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold truncate">
                الاستيراد الذكي للحسابات والأرصدة الافتتاحية من ملف PDF
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                يقرأ كشوفات الذمم وموازين المراجعة بالذكاء الاصطناعي ويفصل العملات (يمني · سعودي · دولار) تلقائياً بدون خلط
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Upload / Paste Input Zone */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setInputTab('pdf')}
                  className={`px-3 py-1.5 rounded-md inline-flex items-center gap-1.5 ${
                    inputTab === 'pdf'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>رفع ملف PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputTab('paste')}
                  className={`px-3 py-1.5 rounded-md inline-flex items-center gap-1.5 ${
                    inputTab === 'paste'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>لصق نص / جدول أرصدة</span>
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <label className="text-slate-600 font-semibold whitespace-nowrap">
                  العملة الافتراضية إن لم تُذكر بالملف:
                </label>
                <select
                  value={defaultCurrency}
                  onChange={(e) => setDefaultCurrency(e.target.value as CurrencyCode)}
                  className="px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="YER">ريال يمني (YER)</option>
                  <option value="SAR">ريال سعودي (SAR)</option>
                  <option value="USD">دولار أمريكي (USD)</option>
                </select>
              </div>
            </div>

            {inputTab === 'pdf' ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-sky-300 bg-white hover:bg-sky-50/50 rounded-xl p-5 text-center cursor-pointer transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf,.txt,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    setErrorMsg(null);
                  }}
                />
                <Upload className="w-8 h-8 text-sky-600 mx-auto mb-2" />
                {selectedFile ? (
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-slate-900">{selectedFile.name}</div>
                    <div className="text-[11px] text-emerald-700 font-semibold">
                      {(selectedFile.size / 1024).toFixed(1)} كيلوبايت · جاهز للتحليل الذكي (يدعم PDF النصي والمصوّر Scan)
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="text-xs sm:text-sm font-bold text-slate-800">
                      اضغط هنا لاختيار ملف PDF لكشف الحسابات أو الأرصدة الافتتاحية
                    </div>
                    <div className="text-[11px] text-slate-500">
                      يدعم كشوفات الذمم، موازين المراجعة، تقارير الأنظمة المحاسبية الأخرى (حتى الملفات المصورة أو ذات الحروف المعكوسة)
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <textarea
                rows={4}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder={`مثال:\nأحمد علي الشرعبي - 777123456 - عليه 150,000 ريال يمني و 500 سعودي\nشركة النور التجارية - 771000222 - لها 300 دولار`}
                className="w-full p-3 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <ContactPickerButton
                  multiple
                  countryCode={countryCode}
                  parties={parties}
                  label="اختيار جهة اتصال / رقم من الهاتف"
                  onSelect={(picked) => {
                    if (picked.length === 0) return;
                    const added: SmartPdfAccountRow[] = picked.map((c, i) => ({
                      rowId: `contact_${Date.now()}_${i}`,
                      selected: true,
                      name: c.name || c.phone,
                      partyType: 'customer',
                      phone: c.phone,
                      category: 'عام',
                      yerBalance: 0,
                      sarBalance: 0,
                      usdBalance: 0,
                      notes: 'من جهات اتصال الهاتف',
                      confidence: 'high',
                      matchedPartyId: null,
                      matchedPartyName: null,
                      actionMode: 'create_new',
                    }));
                    setRows((prev) => [...prev, ...added]);
                    setErrorMsg(null);
                  }}
                />
                <div className="text-[11px] text-slate-500">
                  الموجب (+) = <strong className="text-red-700">مدين / عليه</strong> · السالب (-) ={' '}
                  <strong className="text-emerald-700">دائن / له</strong>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAnalyze(true)}
                  disabled={analyzing || importing}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>استخراج محلي (بدون نت)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAnalyze(false)}
                  disabled={analyzing || importing}
                  className="px-4 py-2 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-xl inline-flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                >
                  {analyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري التحليل الذكي للملف...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-amber-300" />
                      <span>تحليل ذكي واستخراج الحسابات</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-xs text-red-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* AI Detection Summary + Unmixed Totals */}
          {rows.length > 0 && (
            <div className="space-y-3">
              {aiSummary && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{aiSummary}</span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-emerald-300 text-emerald-800">
                    {sourceMode === 'gemini_ai' ? 'تحليل ذكي AI' : 'تحليل محلي'}
                  </span>
                </div>
              )}

              {/* Unmixed Currency Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => (
                  <div
                    key={cur}
                    className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex items-center justify-between text-xs"
                  >
                    <span className="font-bold text-slate-700">{cur}</span>
                    <div className="text-left font-mono-num space-y-0.5">
                      <div className="text-red-700 font-bold" dir="ltr">
                        عليه: {formatMoney(totals.debit[cur], cur)}
                      </div>
                      {totals.credit[cur] > 0 && (
                        <div className="text-emerald-700 font-semibold text-[11px]" dir="ltr">
                          له: {formatMoney(totals.credit[cur], cur)}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Global Balance Update Mode Selector for Existing Customers */}
              <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="font-bold text-amber-950 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>طريقة تحديث الرصيد الافتتاحي أو رصيد العملاء الحاليين من ملف PDF:</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyGlobalMatchedAction('update_opening')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      globalMatchedActionMode === 'update_opening'
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    1) تحديث الرصيد الافتتاحي للعميل
                  </button>
                  <button
                    type="button"
                    onClick={() => applyGlobalMatchedAction('set_direct_balance')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      globalMatchedActionMode === 'set_direct_balance'
                        ? 'bg-sky-700 text-white border-sky-800'
                        : 'bg-white text-slate-700 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    2) تحديث رصيد العميل مباشرةً (مطابقة مع PDF)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyGlobalMatchedAction('add_to_balance')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      globalMatchedActionMode === 'add_to_balance'
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    3) جمع وإضافة المبلغ إلى رصيد العميل
                  </button>
                </div>
              </div>

              {/* Bulk Table Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.map((r) => ({ ...r, selected: true })))}
                    className="px-2.5 py-1 font-bold bg-slate-900 text-white rounded-lg"
                  >
                    تحديد الكل ({rows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.map((r) => ({ ...r, selected: false })))}
                    className="px-2.5 py-1 font-semibold bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200"
                  >
                    إلغاء التحديد
                  </button>
                  <button
                    type="button"
                    onClick={flipSelectedSigns}
                    className="px-2.5 py-1 font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded-lg hover:bg-amber-100 inline-flex items-center gap-1"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>عكس (عليه ↔ له) للمحددين</span>
                  </button>
                  <button
                    type="button"
                    onClick={addEmptyRow}
                    className="px-2.5 py-1 font-semibold bg-sky-50 text-sky-900 border border-sky-200 rounded-lg hover:bg-sky-100 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>إضافة سطر</span>
                  </button>
                  <ContactPickerButton
                    compact
                    multiple
                    countryCode={countryCode}
                    parties={parties}
                    label="إضافة من جهات اتصال الهاتف"
                    onSelect={(picked) => {
                      if (picked.length === 0) return;
                      const added: SmartPdfAccountRow[] = picked.map((c, i) => ({
                        rowId: `contact_${Date.now()}_${i}`,
                        selected: true,
                        name: c.name || c.phone,
                        partyType: 'customer',
                        phone: c.phone,
                        category: 'عام',
                        yerBalance: 0,
                        sarBalance: 0,
                        usdBalance: 0,
                        notes: 'من جهات اتصال الهاتف',
                        confidence: 'high',
                        matchedPartyId: null,
                        matchedPartyName: null,
                        actionMode: 'create_new',
                      }));
                      setRows((prev) => [...prev, ...added]);
                    }}
                  />
                </div>

                <div className="font-semibold text-slate-600">
                  جديد: <strong className="text-sky-700">{totals.newCount}</strong> · تحديث رصيد
                  عميل موجود: <strong className="text-amber-700">{totals.updateCount}</strong>
                </div>
              </div>

              {/* Mobile Wide Cards View (< md) */}
              <div className="md:hidden space-y-2.5">
                {rows.map((r) => (
                  <div
                    key={r.rowId}
                    className={`border rounded-xl p-3 space-y-2.5 ${
                      r.selected ? 'bg-white border-slate-300' : 'bg-slate-50 border-slate-200 opacity-60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-900">
                        <input
                          type="checkbox"
                          checked={r.selected}
                          onChange={(e) => updateRow(r.rowId, { selected: e.target.checked })}
                          className="w-4 h-4 accent-sky-700"
                        />
                        <span>استيراد الحساب</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        {r.matchedPartyId ? (
                          <select
                            value={r.actionMode}
                            onChange={(e) =>
                              updateRow(r.rowId, {
                                actionMode: e.target.value as SmartAccountUpdateActionMode,
                              })
                            }
                            className="px-2 py-1 text-[11px] font-bold bg-amber-50 border border-amber-300 text-amber-950 rounded-lg"
                          >
                            <option value="update_opening">
                              تحديث الرصيد الافتتاحي: {r.matchedPartyName}
                            </option>
                            <option value="set_direct_balance">
                              تحديث رصيد العميل مباشرةً: {r.matchedPartyName}
                            </option>
                            <option value="add_to_balance">
                              إضافة وجمع للرصيد: {r.matchedPartyName}
                            </option>
                            <option value="create_new">إنشاء كحساب جديد</option>
                          </select>
                        ) : (
                          <span className="px-2 py-0.5 text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200 rounded-md">
                            جديد +
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeRow(r.rowId)}
                          className="p-1 text-slate-400 hover:text-red-600"
                          title="حذف السطر"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-8">
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                          اسم الحساب / العميل
                        </label>
                        <input
                          type="text"
                          value={r.name}
                          onChange={(e) => updateRow(r.rowId, { name: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div className="col-span-4">
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                          النوع
                        </label>
                        <select
                          value={r.partyType}
                          onChange={(e) =>
                            updateRow(r.rowId, { partyType: e.target.value as PartyType })
                          }
                          className="w-full px-2 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                        >
                          <option value="customer">عميل</option>
                          <option value="supplier">مورد</option>
                          <option value="both">عميل ومورد</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                        ربط بعميل موجود لتحديث رصيده (أو اتركه كحساب جديد)
                      </label>
                      <select
                        value={r.matchedPartyId || ''}
                        onChange={(e) => handleBindRowToParty(r.rowId, e.target.value)}
                        className="w-full px-2 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                      >
                        <option value="">+ إنشاء كحساب عميل / مورد جديد</option>
                        {parties.map((p) => (
                          <option key={p.id} value={p.id}>
                            ربط بـ: {p.name} ({p.phone || 'بدون هاتف'})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                        رقم الهاتف (أو اختر من جهات الاتصال)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          dir="ltr"
                          value={r.phone}
                          onChange={(e) => updateRow(r.rowId, { phone: e.target.value })}
                          placeholder="77xxxxxxx"
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg text-left"
                        />
                        <ContactPickerButton
                          compact
                          countryCode={countryCode}
                          parties={parties}
                          label="من الهاتف"
                          onSelect={(picked) => {
                            const first = picked[0];
                            if (!first) return;
                            updateRow(r.rowId, {
                              phone: first.phone || r.phone,
                              name: r.name.trim() ? r.name : first.name,
                            });
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                          ر.ي (YER)
                        </label>
                        <input
                          type="number"
                          step="any"
                          dir="ltr"
                          value={r.yerBalance || ''}
                          onChange={(e) =>
                            updateRow(r.rowId, { yerBalance: Number(e.target.value) || 0 })
                          }
                          placeholder="0"
                          className={`w-full px-2 py-1.5 text-xs font-mono-num font-bold border border-slate-300 rounded-lg text-left ${
                            r.yerBalance > 0
                              ? 'text-red-700 bg-red-50/40'
                              : r.yerBalance < 0
                              ? 'text-emerald-700 bg-emerald-50/40'
                              : 'text-slate-600'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                          ر.س (SAR)
                        </label>
                        <input
                          type="number"
                          step="any"
                          dir="ltr"
                          value={r.sarBalance || ''}
                          onChange={(e) =>
                            updateRow(r.rowId, { sarBalance: Number(e.target.value) || 0 })
                          }
                          placeholder="0"
                          className={`w-full px-2 py-1.5 text-xs font-mono-num font-bold border border-slate-300 rounded-lg text-left ${
                            r.sarBalance > 0
                              ? 'text-red-700 bg-red-50/40'
                              : r.sarBalance < 0
                              ? 'text-emerald-700 bg-emerald-50/40'
                              : 'text-slate-600'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                          $ (USD)
                        </label>
                        <input
                          type="number"
                          step="any"
                          dir="ltr"
                          value={r.usdBalance || ''}
                          onChange={(e) =>
                            updateRow(r.rowId, { usdBalance: Number(e.target.value) || 0 })
                          }
                          placeholder="0"
                          className={`w-full px-2 py-1.5 text-xs font-mono-num font-bold border border-slate-300 rounded-lg text-left ${
                            r.usdBalance > 0
                              ? 'text-red-700 bg-red-50/40'
                              : r.usdBalance < 0
                              ? 'text-emerald-700 bg-emerald-50/40'
                              : 'text-slate-600'
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Wide Editable Review Table (>= md) */}
              <div className="hidden md:block border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs text-right min-w-[980px]">
                  <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="p-2 w-8 text-center">✓</th>
                      <th className="p-2">اسم الحساب / العميل</th>
                      <th className="p-2 w-24">النوع</th>
                      <th className="p-2 w-52">الهاتف / جهات الاتصال</th>
                      <th className="p-2 w-28">ر.ي (YER)</th>
                      <th className="p-2 w-28">ر.س (SAR)</th>
                      <th className="p-2 w-24">$ (USD)</th>
                      <th className="p-2 w-52">تحديث الرصيد / الربط بالعميل</th>
                      <th className="p-2 w-9"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {rows.map((r) => (
                      <tr
                        key={r.rowId}
                        className={r.selected ? 'bg-white' : 'bg-slate-50 opacity-55'}
                      >
                        <td className="p-2 text-center">
                          <input
                            type="checkbox"
                            checked={r.selected}
                            onChange={(e) => updateRow(r.rowId, { selected: e.target.checked })}
                            className="w-4 h-4 accent-sky-700"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={r.name}
                            onChange={(e) => updateRow(r.rowId, { name: e.target.value })}
                            className="w-full px-2 py-1 text-xs font-bold border border-slate-200 rounded-lg focus:outline-none focus:border-sky-500"
                          />
                          {r.notes && (
                            <div className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[220px]">
                              {r.notes}
                            </div>
                          )}
                        </td>
                        <td className="p-1.5">
                          <select
                            value={r.partyType}
                            onChange={(e) =>
                              updateRow(r.rowId, { partyType: e.target.value as PartyType })
                            }
                            className="w-full px-1.5 py-1 text-[11px] font-semibold bg-slate-50 border border-slate-200 rounded-lg"
                          >
                            <option value="customer">عميل</option>
                            <option value="supplier">مورد</option>
                            <option value="both">عميل ومورد</option>
                          </select>
                        </td>
                        <td className="p-1.5">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              dir="ltr"
                              value={r.phone}
                              onChange={(e) => updateRow(r.rowId, { phone: e.target.value })}
                              placeholder="77xxxxxxx"
                              className="flex-1 min-w-0 px-2 py-1 text-xs font-mono-num border border-slate-200 rounded-lg text-left"
                            />
                            <ContactPickerButton
                              compact
                              countryCode={countryCode}
                              parties={parties}
                              label="جهات الاتصال"
                              onSelect={(picked) => {
                                const first = picked[0];
                                if (!first) return;
                                updateRow(r.rowId, {
                                  phone: first.phone || r.phone,
                                  name: r.name.trim() ? r.name : first.name,
                                });
                              }}
                            />
                          </div>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="any"
                            dir="ltr"
                            value={r.yerBalance || ''}
                            onChange={(e) =>
                              updateRow(r.rowId, { yerBalance: Number(e.target.value) || 0 })
                            }
                            placeholder="0"
                            className={`w-full px-2 py-1 text-xs font-mono-num font-bold border border-slate-200 rounded-lg text-left ${
                              r.yerBalance > 0
                                ? 'text-red-700 bg-red-50/40'
                                : r.yerBalance < 0
                                ? 'text-emerald-700 bg-emerald-50/40'
                                : 'text-slate-600'
                            }`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="any"
                            dir="ltr"
                            value={r.sarBalance || ''}
                            onChange={(e) =>
                              updateRow(r.rowId, { sarBalance: Number(e.target.value) || 0 })
                            }
                            placeholder="0"
                            className={`w-full px-2 py-1 text-xs font-mono-num font-bold border border-slate-200 rounded-lg text-left ${
                              r.sarBalance > 0
                                ? 'text-red-700 bg-red-50/40'
                                : r.sarBalance < 0
                                ? 'text-emerald-700 bg-emerald-50/40'
                                : 'text-slate-600'
                            }`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="any"
                            dir="ltr"
                            value={r.usdBalance || ''}
                            onChange={(e) =>
                              updateRow(r.rowId, { usdBalance: Number(e.target.value) || 0 })
                            }
                            placeholder="0"
                            className={`w-full px-2 py-1 text-xs font-mono-num font-bold border border-slate-200 rounded-lg text-left ${
                              r.usdBalance > 0
                                ? 'text-red-700 bg-red-50/40'
                                : r.usdBalance < 0
                                ? 'text-emerald-700 bg-emerald-50/40'
                                : 'text-slate-600'
                            }`}
                          />
                        </td>
                        <td className="p-1.5 space-y-1">
                          <select
                            value={r.matchedPartyId || ''}
                            onChange={(e) => handleBindRowToParty(r.rowId, e.target.value)}
                            className={`w-full px-1.5 py-1 text-[11px] font-bold border rounded-lg ${
                              r.matchedPartyId
                                ? 'bg-amber-50 border-amber-300 text-amber-950'
                                : 'bg-sky-50 border-sky-200 text-sky-900'
                            }`}
                          >
                            <option value="">+ إنشاء كحساب جديد</option>
                            {parties.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          {r.matchedPartyId && (
                            <select
                              value={r.actionMode}
                              onChange={(e) =>
                                updateRow(r.rowId, {
                                  actionMode: e.target.value as SmartAccountUpdateActionMode,
                                })
                              }
                              className="w-full px-1.5 py-0.5 text-[10px] font-semibold bg-white border border-amber-300 text-amber-900 rounded"
                            >
                              <option value="update_opening">تحديث الرصيد الافتتاحي</option>
                              <option value="set_direct_balance">تحديث رصيد العميل مباشرةً</option>
                              <option value="add_to_balance">إضافة وجمع للرصيد الحالي</option>
                              <option value="create_new">إنشاء حساب منفصل</option>
                            </select>
                          )}
                        </td>
                        <td className="p-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => removeRow(r.rowId)}
                            className="p-1 text-slate-400 hover:text-red-600"
                            title="حذف السطر"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-100"
          >
            إغلاق
          </button>

          <button
            type="button"
            onClick={handleConfirmImport}
            disabled={selectedRows.length === 0 || importing || analyzing}
            className="px-5 py-2.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center gap-2 shadow-sm disabled:opacity-50"
          >
            {importing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  جاري الحفظ ({importProgress.done} / {importProgress.total})...
                </span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>
                  حفظ وتحديث الأرصدة المحددة ({selectedRows.length})
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
