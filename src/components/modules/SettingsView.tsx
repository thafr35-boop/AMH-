import { useEffect, useState } from 'react';
import {
  Bot,
  Calendar,
  Check,
  Cloud,
  History,
  ImagePlus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { BackgroundWhatsAppPanel } from '../BackgroundWhatsAppPanel';
import { DailyBackupPanel } from '../DailyBackupPanel';
import { DevicePermissionsPanel } from '../DevicePermissionsPanel';
import { FirestoreQuotaCard } from '../FirestoreQuotaCard';
import type { DailyBackupController } from '../../hooks/useDailyBackup';
import { isPhoneDevice } from '../../lib/appMode';
import {
  AutoPrintOnSaveSettings,
  detectConnectedBixolonPrinter,
  downloadWindowsSilentPrintBridge,
  getSilentPrintTransportStatus,
  loadAutoPrintSettings,
  loadBixolonPreferences,
  pairBixolonPrinterInteractive,
  saveAutoPrintSettings,
  saveBixolonPreferences,
  sendSilentTestPrintToBridge,
  subscribeAutoPrintSettings,
  subscribeBixolonBridgeStatus,
  subscribeBixolonPreferences,
} from '../../lib/bixolonThermalPrinter';
import { SYNC_INTERVAL_OPTIONS } from '../../lib/syncEngine';
import {
  DEFAULT_WHATSAPP_INVOICE_TEMPLATE,
  DEFAULT_WHATSAPP_VOUCHER_TEMPLATE,
  isLegacyVerboseInvoiceTemplate,
  isLegacyVerboseVoucherTemplate,
} from '../../lib/whatsapp';
import {
  addDaysISO,
  ALL_CURRENCIES,
  CURRENCY_NAMES,
  CURRENCY_SYMBOLS,
  CurrencyCode,
  ExchangeRatesMap,
  getDefaultRatesForBase,
  getEffectiveRates,
  InvoiceTemplateStyle,
  loadPinnedTransactionDateState,
  realTodayISO,
  savePinnedTransactionDateState,
  subscribePinnedTransactionDate,
  todayISO,
  WorkspaceSettings,
} from '../../types/amh';

interface Props {
  settings: WorkspaceSettings;
  seeding: boolean;
  syncingNow?: boolean;
  dailyBackup?: DailyBackupController;
  onSyncNow?: () => Promise<void>;
  onSaveSettings: (patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>) => Promise<void>;
  onSeedDemo: () => Promise<void>;
  onOpenGroupBotModal?: () => void;
  onOpenTrashBin?: () => void;
  onOpenSelfAudit?: () => void;
  trashCount?: number;
  auditIssueCount?: number;
}

const ACCENT_PRESETS = ['#0369A1', '#0F172A', '#047857', '#4338CA', '#B45309'];

const INVOICE_WA_VARS = [
  ['{{companyName}}', 'اسم المتجر'],
  ['{{docType}}', 'نوع الفاتورة'],
  ['{{docNo}}', 'رقم الفاتورة'],
  ['{{date}}', 'التاريخ'],
  ['{{partyName}}', 'العميل'],
  ['{{paymentMethod}}', 'طريقة الدفع'],
  ['{{items}}', 'الأصناف'],
  ['{{total}}', 'الإجمالي'],
  ['{{paid}}', 'المدفوع'],
  ['{{remainingLine}}', 'المتبقي'],
  ['{{companyPhone}}', 'رقم التواصل'],
] as const;

const VOUCHER_WA_VARS = [
  ['{{companyName}}', 'اسم المتجر'],
  ['{{docType}}', 'نوع السند'],
  ['{{docNo}}', 'رقم السند'],
  ['{{date}}', 'التاريخ'],
  ['{{partyLine}}', 'الطرف'],
  ['{{cashbox}}', 'الصندوق'],
  ['{{amount}}', 'المبلغ'],
  ['{{description}}', 'البيان'],
  ['{{lines}}', 'تفاصيل القيد'],
  ['{{companyPhone}}', 'رقم التواصل'],
] as const;

export function SettingsView({
  settings,
  seeding,
  syncingNow = false,
  dailyBackup,
  onSyncNow,
  onSaveSettings,
  onSeedDemo,
  onOpenGroupBotModal,
  onOpenTrashBin,
  onOpenSelfAudit,
  trashCount = 0,
  auditIssueCount = 0,
}: Props) {
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [companyLogo, setCompanyLogo] = useState(settings.companyLogo || '');
  const [logoError, setLogoError] = useState('');
  const [companyPhone, setCompanyPhone] = useState(settings.companyPhone || '');
  const [companyEmail, setCompanyEmail] = useState(settings.companyEmail || '');
  const [companyAddress, setCompanyAddress] = useState(settings.companyAddress || '');
  const [taxNumber, setTaxNumber] = useState(settings.taxNumber || '');
  const [baseCurrency, setBaseCurrency] = useState<CurrencyCode>(settings.baseCurrency);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRatesMap>(() =>
    getEffectiveRates(settings)
  );
  const [taxRate, setTaxRate] = useState(settings.taxRate);
  const [separateMaintenanceCashbox, setSeparateMaintenanceCashbox] = useState(
    settings.separateMaintenanceCashbox
  );
  const [warrantyTerms, setWarrantyTerms] = useState(settings.warrantyTerms || '');

  // Customizable Invoice Template fields
  const [invoiceTemplate, setInvoiceTemplate] = useState<InvoiceTemplateStyle>(
    settings.invoiceTemplate || 'modern'
  );
  const [invoiceHeaderNote, setInvoiceHeaderNote] = useState(settings.invoiceHeaderNote || '');
  const [invoiceFooterNote, setInvoiceFooterNote] = useState(settings.invoiceFooterNote || '');
  const [invoiceAccentColor, setInvoiceAccentColor] = useState(
    settings.invoiceAccentColor || '#0369A1'
  );
  const [showTaxOnInvoice, setShowTaxOnInvoice] = useState(settings.showTaxOnInvoice ?? true);
  const [showImeiOnInvoice, setShowImeiOnInvoice] = useState(settings.showImeiOnInvoice ?? true);

  // Technicians Roster
  const [technicians, setTechnicians] = useState<string[]>(settings.technicians || []);
  const [newTech, setNewTech] = useState('');

  // WhatsApp Auto-Send Settings
  const [whatsappAutoSendInvoices, setWhatsappAutoSendInvoices] = useState(
    settings.whatsappAutoSendInvoices ?? true
  );
  const [whatsappAutoSendVouchers, setWhatsappAutoSendVouchers] = useState(
    settings.whatsappAutoSendVouchers ?? true
  );
  const [whatsappAutoSendRepairReady, setWhatsappAutoSendRepairReady] = useState(
    settings.whatsappAutoSendRepairReady ?? true
  );
  const [whatsappCountryCode, setWhatsappCountryCode] = useState(
    settings.whatsappCountryCode || '967'
  );
  const [whatsappFallbackPhone, setWhatsappFallbackPhone] = useState(
    settings.whatsappFallbackPhone || ''
  );
  const [whatsappInvoiceTemplate, setWhatsappInvoiceTemplate] = useState(
    settings.whatsappInvoiceTemplate && !isLegacyVerboseInvoiceTemplate(settings.whatsappInvoiceTemplate)
      ? settings.whatsappInvoiceTemplate
      : DEFAULT_WHATSAPP_INVOICE_TEMPLATE
  );
  const [whatsappVoucherTemplate, setWhatsappVoucherTemplate] = useState(
    settings.whatsappVoucherTemplate && !isLegacyVerboseVoucherTemplate(settings.whatsappVoucherTemplate)
      ? settings.whatsappVoucherTemplate
      : DEFAULT_WHATSAPP_VOUCHER_TEMPLATE
  );

  // Auto-Sync between Web, Windows EXE & Android APK
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(settings.autoSyncEnabled ?? true);
  const [autoSyncApk, setAutoSyncApk] = useState(settings.autoSyncApk ?? true);
  const [autoSyncExe, setAutoSyncExe] = useState(settings.autoSyncExe ?? true);
  const [autoSyncOfflineCache, setAutoSyncOfflineCache] = useState(
    settings.autoSyncOfflineCache ?? true
  );
  const [autoSyncIntervalSec, setAutoSyncIntervalSec] = useState<number>(
    Number(settings.autoSyncIntervalSec) || 0
  );

  // Data Protection, Daily WhatsApp Group Backup & Real-Time Supervisor Alerts
  const [autoBackupToWhatsAppGroup, setAutoBackupToWhatsAppGroup] = useState(
    settings.autoBackupToWhatsAppGroup ?? true
  );
  const [supervisorAlertsEnabled, setSupervisorAlertsEnabled] = useState(
    settings.supervisorAlertsEnabled ?? true
  );
  const [supervisorAlertMaxDiscountPct, setSupervisorAlertMaxDiscountPct] = useState<number>(
    typeof settings.supervisorAlertMaxDiscountPct === 'number'
      ? settings.supervisorAlertMaxDiscountPct
      : 5
  );
  const [supervisorAlertOnDelete, setSupervisorAlertOnDelete] = useState(
    settings.supervisorAlertOnDelete ?? true
  );
  const [supervisorAlertOnBelowCost, setSupervisorAlertOnBelowCost] = useState(
    settings.supervisorAlertOnBelowCost ?? true
  );
  const [supervisorAlertOnOpeningBalance, setSupervisorAlertOnOpeningBalance] = useState(
    settings.supervisorAlertOnOpeningBalance ?? true
  );
  const [supervisorAlertToGroup, setSupervisorAlertToGroup] = useState(
    settings.supervisorAlertToGroup ?? false
  );
  const [autoMirrorOperationsToGroup, setAutoMirrorOperationsToGroup] = useState(
    settings.autoMirrorOperationsToGroup ?? false
  );

  // Automatic Print-on-Save Settings (OFF by default unless explicitly enabled here)
  const [autoPrintPrefs, setAutoPrintPrefs] = useState<AutoPrintOnSaveSettings>(() =>
    loadAutoPrintSettings()
  );
  const [bixolonPrefs, setBixolonPrefs] = useState(() => loadBixolonPreferences());
  const [bixolonTransport, setBixolonTransport] = useState(() => getSilentPrintTransportStatus());
  const [bixolonTestStatus, setBixolonTestStatus] = useState<string | null>(null);

  useEffect(() => {
    const unsubPrint = subscribeAutoPrintSettings(setAutoPrintPrefs);
    const unsubBridge = subscribeBixolonBridgeStatus(setBixolonTransport);
    const unsubBixPrefs = subscribeBixolonPreferences(setBixolonPrefs);
    return () => {
      unsubPrint();
      unsubBridge();
      unsubBixPrefs();
    };
  }, []);

  const handleToggleAutoPrintPref = (patch: Partial<AutoPrintOnSaveSettings>) => {
    const updated = saveAutoPrintSettings(patch);
    setAutoPrintPrefs(updated);
  };

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [savingRates, setSavingRates] = useState(false);
  const [ratesSavedDate, setRatesSavedDate] = useState<string | null>(null);

  const [pinnedDateEnabled, setPinnedDateEnabled] = useState<boolean>(() =>
    settings.pinnedDateEnabled !== undefined
      ? Boolean(settings.pinnedDateEnabled)
      : loadPinnedTransactionDateState().enabled
  );
  const [pinnedDate, setPinnedDate] = useState<string>(() =>
    settings.pinnedDate && /^\d{4}-\d{2}-\d{2}$/.test(settings.pinnedDate)
      ? settings.pinnedDate
      : loadPinnedTransactionDateState().date || realTodayISO()
  );

  useEffect(() => {
    const unsubPinned = subscribePinnedTransactionDate((st) => {
      setPinnedDateEnabled(st.enabled);
      setPinnedDate(st.date);
    });
    return unsubPinned;
  }, []);

  const applyPinnedDateImmediately = (nextEnabled: boolean, nextDate: string) => {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(nextDate) ? nextDate : realTodayISO();
    setPinnedDateEnabled(nextEnabled);
    setPinnedDate(cleanDate);
    savePinnedTransactionDateState({ enabled: nextEnabled, date: cleanDate });
    void onSaveSettings({
      pinnedDateEnabled: nextEnabled,
      pinnedDate: cleanDate,
    });
  };

  useEffect(() => {
    setCompanyName(settings.companyName);
    setCompanyLogo(settings.companyLogo || '');
    setCompanyPhone(settings.companyPhone || '');
    setCompanyEmail(settings.companyEmail || '');
    setCompanyAddress(settings.companyAddress || '');
    setTaxNumber(settings.taxNumber || '');
    setBaseCurrency(settings.baseCurrency);
    setExchangeRates(getEffectiveRates(settings));
    setTaxRate(settings.taxRate);
    setSeparateMaintenanceCashbox(settings.separateMaintenanceCashbox);
    setWarrantyTerms(settings.warrantyTerms || '');
    setInvoiceTemplate(settings.invoiceTemplate || 'modern');
    setInvoiceHeaderNote(settings.invoiceHeaderNote || '');
    setInvoiceFooterNote(settings.invoiceFooterNote || '');
    setInvoiceAccentColor(settings.invoiceAccentColor || '#0369A1');
    setShowTaxOnInvoice(settings.showTaxOnInvoice ?? true);
    setShowImeiOnInvoice(settings.showImeiOnInvoice ?? true);
    setTechnicians(settings.technicians || []);
    setWhatsappAutoSendInvoices(settings.whatsappAutoSendInvoices ?? true);
    setWhatsappAutoSendVouchers(settings.whatsappAutoSendVouchers ?? true);
    setWhatsappAutoSendRepairReady(settings.whatsappAutoSendRepairReady ?? true);
    setWhatsappCountryCode(settings.whatsappCountryCode || '967');
    setWhatsappFallbackPhone(settings.whatsappFallbackPhone || '');
    setWhatsappInvoiceTemplate(
      settings.whatsappInvoiceTemplate && !isLegacyVerboseInvoiceTemplate(settings.whatsappInvoiceTemplate)
        ? settings.whatsappInvoiceTemplate
        : DEFAULT_WHATSAPP_INVOICE_TEMPLATE
    );
    setWhatsappVoucherTemplate(
      settings.whatsappVoucherTemplate && !isLegacyVerboseVoucherTemplate(settings.whatsappVoucherTemplate)
        ? settings.whatsappVoucherTemplate
        : DEFAULT_WHATSAPP_VOUCHER_TEMPLATE
    );
    setAutoSyncEnabled(settings.autoSyncEnabled ?? true);
    setAutoSyncApk(settings.autoSyncApk ?? true);
    setAutoSyncExe(settings.autoSyncExe ?? true);
    setAutoSyncOfflineCache(settings.autoSyncOfflineCache ?? true);
    setAutoSyncIntervalSec(Number(settings.autoSyncIntervalSec) || 0);
    setAutoBackupToWhatsAppGroup(settings.autoBackupToWhatsAppGroup ?? true);
    setSupervisorAlertsEnabled(settings.supervisorAlertsEnabled ?? true);
    setSupervisorAlertMaxDiscountPct(
      typeof settings.supervisorAlertMaxDiscountPct === 'number'
        ? settings.supervisorAlertMaxDiscountPct
        : 5
    );
    setSupervisorAlertOnDelete(settings.supervisorAlertOnDelete ?? true);
    setSupervisorAlertOnBelowCost(settings.supervisorAlertOnBelowCost ?? true);
    setSupervisorAlertOnOpeningBalance(settings.supervisorAlertOnOpeningBalance ?? true);
    setSupervisorAlertToGroup(settings.supervisorAlertToGroup ?? false);
    setAutoMirrorOperationsToGroup(settings.autoMirrorOperationsToGroup ?? false);
    if (typeof settings.pinnedDateEnabled === 'boolean') {
      setPinnedDateEnabled(settings.pinnedDateEnabled);
    }
    if (settings.pinnedDate && /^\d{4}-\d{2}-\d{2}$/.test(settings.pinnedDate)) {
      setPinnedDate(settings.pinnedDate);
    }
  }, [settings]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoError('');
    if (!file.type.startsWith('image/')) {
      setLogoError('يرجى اختيار ملف صورة صالح (PNG / JPG / WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let dataUrl = canvas.toDataURL('image/webp', 0.85);
        if (dataUrl.length > 140000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        }
        if (dataUrl.length > 145000) {
          setLogoError('حجم الصورة كبير جداً بعد الضغط، يرجى اختيار شعار أصغر.');
          return;
        }
        setCompanyLogo(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    setSaveError(null);
    try {
      await onSaveSettings({
        companyName,
        companyLogo,
        companyPhone,
        companyEmail,
        companyAddress,
        taxNumber,
        baseCurrency,
        exchangeRates,
        taxRate,
        separateMaintenanceCashbox,
        warrantyTerms,
        invoiceTemplate,
        invoiceHeaderNote,
        invoiceFooterNote,
        invoiceAccentColor,
        showTaxOnInvoice,
        showImeiOnInvoice,
        technicians,
        whatsappAutoSendInvoices,
        whatsappAutoSendVouchers,
        whatsappAutoSendRepairReady,
        whatsappCountryCode,
        whatsappFallbackPhone,
        whatsappInvoiceTemplate,
        whatsappVoucherTemplate,
        autoSyncEnabled,
        autoSyncApk,
        autoSyncExe,
        autoSyncOfflineCache,
        autoSyncIntervalSec,
        pinnedDateEnabled,
        pinnedDate,
        autoBackupToWhatsAppGroup,
        supervisorAlertsEnabled,
        supervisorAlertMaxDiscountPct: Math.max(0, Math.min(100, Number(supervisorAlertMaxDiscountPct) || 0)),
        supervisorAlertOnDelete,
        supervisorAlertOnBelowCost,
        supervisorAlertOnOpeningBalance,
        supervisorAlertToGroup,
        autoMirrorOperationsToGroup,
      });
      savePinnedTransactionDateState({ enabled: pinnedDateEnabled, date: pinnedDate });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات — يرجى المحاولة مرة أخرى.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRatesToday = async () => {
    setSavingRates(true);
    setRatesSavedDate(null);
    setSaveError(null);
    const effectiveToday = todayISO();
    try {
      await onSaveSettings({
        baseCurrency,
        exchangeRates,
        exchangeRatesUpdatedAt: effectiveToday,
      });
      setRatesSavedDate(effectiveToday);
      setTimeout(() => setRatesSavedDate(null), 3500);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'تعذر حفظ أسعار الصرف اليوم.');
    } finally {
      setSavingRates(false);
    }
  };

  return (
    <div className="space-y-6">
      {dailyBackup && <DailyBackupPanel backup={dailyBackup} />}
      <DevicePermissionsPanel />
      <form onSubmit={handleSave} className="space-y-5">
      <div className="amh-card border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            إعدادات النظام وقوالب الفواتير القابلة للتخصيص
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            تخصيص الشعار وبيانات المنشأة، الضريبة وتعدد العملات (ريال يمني / ريال سعودي / دولار)، قوالب الطباعة وواتساب، وفنيي ورشة الصيانة
          </p>
        </div>

        <div className="flex items-center gap-2">
          {saveError && (
            <span className="text-xs text-rose-600 font-bold">{saveError}</span>
          )}
          {savedNotice && (
            <span className="text-xs text-emerald-500 font-semibold inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              <span>تم حفظ الإعدادات</span>
            </span>
          )}
          <button
            type="submit"
            data-amh-write="true"
            disabled={saving}
            className="btn-gold px-5 py-2 text-xs font-bold rounded-xl disabled:opacity-50 whitespace-nowrap shadow-sm"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ جميع الإعدادات'}
          </button>
        </div>
      </div>

      {/* Pinned Transaction Date Card (تثبيت تاريخ العمليات لإدخال عمليات يوم محدد بالكامل) */}
      <div
        className={`border rounded-2xl p-5 space-y-4 transition-all ${
          pinnedDateEnabled
            ? 'amh-card-sub border-amber-500/50 shadow-sm'
            : 'amh-card'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                pinnedDateEnabled
                  ? 'bg-amber-600 text-white'
                  : 'bg-sky-50 text-sky-700 border border-sky-200'
              }`}
            >
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-base font-extrabold text-slate-900">
                  تثبيت تاريخ العمليات (إدخال جميع العمليات في تاريخ يوم محدد)
                </h2>
                <span
                  className={`px-2.5 py-0.5 text-[11px] font-bold rounded-md border ${
                    pinnedDateEnabled
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-slate-100 text-slate-600 border-slate-300'
                  }`}
                >
                  {pinnedDateEnabled
                    ? `📌 التاريخ مثبّت حالياً على: ${pinnedDate}`
                    : `التاريخ التلقائي مفعل (${realTodayISO()})`}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                عند تفعيل هذا الخيار وتحديد تاريخ معين، يتم تثبيت هذا التاريخ تلقائياً في جميع شاشات البرنامج (الفواتير، سندات القبض والصرف، التحويلات، تحصيل الديون، ورشة الصيانة، المصاريف اليومية، وإقفال الوردية) لتتمكن من إدخال عمليات ذلك اليوم بالكامل دون إعادة تغيير التاريخ في كل عملية.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl border-2 cursor-pointer select-none bg-white border-slate-300 hover:border-amber-500">
            <input
              type="checkbox"
              checked={pinnedDateEnabled}
              onChange={(e) => applyPinnedDateImmediately(e.target.checked, pinnedDate)}
              className="w-4 h-4 accent-amber-600"
            />
            <span className="text-xs font-extrabold text-slate-900">
              تفعيل تثبيت التاريخ لجميع العمليات
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-3 border-t border-slate-200/80 text-xs">
          <div className="md:col-span-4">
            <label className="block font-bold text-slate-800 mb-1">
              التاريخ المراد تثبيته لإدخال العمليات
            </label>
            <input
              type="date"
              value={pinnedDate}
              onChange={(e) => {
                const val = e.target.value || realTodayISO();
                applyPinnedDateImmediately(true, val);
              }}
              className="w-full px-3 py-2 font-mono-num font-bold text-sm bg-white border-2 border-slate-300 focus:border-amber-600 rounded-lg"
            />
          </div>

          <div className="md:col-span-8 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPinnedDateImmediately(true, addDaysISO(pinnedDate || realTodayISO(), -1))}
              className="px-3 py-2 font-bold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg"
            >
              اليوم السابق (-1)
            </button>
            <button
              type="button"
              onClick={() => applyPinnedDateImmediately(true, addDaysISO(pinnedDate || realTodayISO(), 1))}
              className="px-3 py-2 font-bold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg"
            >
              اليوم التالي (+1)
            </button>
            <button
              type="button"
              onClick={() => applyPinnedDateImmediately(true, addDaysISO(realTodayISO(), -1))}
              className="px-3 py-2 font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 rounded-lg"
            >
              تثبيت على تاريخ أمس ({addDaysISO(realTodayISO(), -1)})
            </button>
            <button
              type="button"
              onClick={() => applyPinnedDateImmediately(true, realTodayISO())}
              className="px-3 py-2 font-bold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 rounded-lg"
            >
              تثبيت على تاريخ اليوم ({realTodayISO()})
            </button>
            {pinnedDateEnabled && (
              <button
                type="button"
                onClick={() => applyPinnedDateImmediately(false, realTodayISO())}
                className="px-3.5 py-2 font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg"
              >
                إلغاء تثبيت التاريخ (العودة للتلقائي)
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Company & Accounting Preferences */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="font-display text-base font-bold text-slate-900 pb-3 border-b border-slate-200">
            بيانات المنشأة والمحاسبة
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Company Logo Uploader */}
            <div className="sm:col-span-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <BrandLogo
                  logoUrl={companyLogo}
                  companyName={companyName}
                  accentColor={invoiceAccentColor}
                  size="lg"
                />
                <div>
                  <div className="font-semibold text-slate-900">شعار المؤسسة / المتجر</div>
                  <div className="text-[11px] text-slate-500">
                    يظهر تلقائياً في القائمة الجانبية، الفواتير المطبوعة، وإيصالات الصيانة
                  </div>
                  {logoError && (
                    <div className="text-[11px] text-red-600 mt-0.5">{logoError}</div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap">
                  <ImagePlus className="w-3.5 h-3.5 text-sky-700" />
                  <span>{companyLogo ? 'تغيير الشعار' : 'رفع شعار'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                </label>
                {companyLogo && (
                  <button
                    type="button"
                    onClick={() => setCompanyLogo('')}
                    className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 whitespace-nowrap"
                  >
                    استعادة الافتراضي
                  </button>
                )}
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">اسم المؤسسة / المتجر</label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">رقم الهاتف والتواصل</label>
              <input
                type="text"
                dir="ltr"
                value={companyPhone}
                onChange={(e) => setCompanyPhone(e.target.value)}
                placeholder="+967771418679"
                className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">البريد الإلكتروني الرسمي</label>
              <input
                type="email"
                dir="ltr"
                value={companyEmail}
                onChange={(e) => setCompanyEmail(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">العنوان</label>
              <input
                type="text"
                value={companyAddress}
                onChange={(e) => setCompanyAddress(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">الرقم الضريبي (VAT ID)</label>
              <input
                type="text"
                dir="ltr"
                value={taxNumber}
                onChange={(e) => setTaxNumber(e.target.value)}
                className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">العملة الأساسية للدفاتر</label>
              <select
                value={baseCurrency}
                onChange={(e) => {
                  const nextBase = e.target.value as CurrencyCode;
                  setBaseCurrency(nextBase);
                  setExchangeRates(getDefaultRatesForBase(nextBase));
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              >
                {Object.entries(CURRENCY_NAMES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">نسبة الضريبة الافتراضية (%)</label>
              <input
                type="number"
                min={0}
                max={50}
                step="0.5"
                value={taxRate}
                onChange={(e) => setTaxRate(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-center gap-2 pt-5">
              <span className="px-3 py-1.5 text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg">
                صندوق ورشة الصيانة مرتبط تلقائياً بحساب الصندوق الافتراضي (الصندوق 1101)
              </span>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                شروط الكفالة على إيصال الصيانة
              </label>
              <textarea
                rows={2}
                value={warrantyTerms}
                onChange={(e) => setWarrantyTerms(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Multi-Currency Exchange Rates Table */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900">
                  تعدد العملات وأسعار الصرف المعتمدة
                </div>
                <div className="text-[11px] text-slate-500">
                  عند تحديث سعر الصرف يُحفظ تلقائياً بسريان من تاريخ اليوم ({todayISO()}) فصاعداً دون تعديل تسعيرة الأيام السابقة
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setExchangeRates(getDefaultRatesForBase(baseCurrency))}
                  className="px-2.5 py-1.5 text-[11px] font-medium bg-slate-50 border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>
                    {baseCurrency === 'YER'
                      ? 'المعتمدة (دولار 533 / سعودي 140)'
                      : 'الافتراضية'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={savingRates}
                  onClick={() => void handleSaveRatesToday()}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Calendar className="w-3 h-3" />
                  <span>
                    {savingRates ? 'جارٍ الحفظ...' : `تحديث وحفظ الصرف بتاريخ اليوم`}
                  </span>
                </button>
              </div>
            </div>

            <div className="px-3 py-2 bg-sky-50/70 border border-sky-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-sky-900 font-medium inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-sky-700" />
                <span>
                  آخر تاريخ سريان محفوظ للصرف:{' '}
                  <strong className="font-mono-num" dir="ltr">
                    {settings.exchangeRatesUpdatedAt || todayISO()}
                  </strong>
                </span>
              </span>
              {ratesSavedDate && (
                <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  <span>تم حفظ تسعيرة الصرف من تاريخ {ratesSavedDate}</span>
                </span>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3 text-right font-medium">العملة</th>
                    <th className="py-2 px-3 text-right font-medium">
                      سعر الصرف المباشر (كم يساوي 1 وحدة بالـ {CURRENCY_SYMBOLS[baseCurrency]})
                    </th>
                    <th className="py-2 px-3 text-left font-medium">ملخص التسعيرة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ALL_CURRENCIES.map((code) => {
                    const isBase = code === baseCurrency;
                    const rate = isBase ? 1 : exchangeRates[code] ?? '';
                    const numericRate = isBase ? 1 : Number(exchangeRates[code]) || 0;
                    return (
                      <tr key={code} className={isBase ? 'bg-sky-50/40' : ''}>
                        <td className="py-2 px-3">
                          <span className="font-medium text-slate-900">{CURRENCY_NAMES[code]}</span>
                          {isBase && (
                            <span className="mr-1.5 text-[10px] text-sky-700 font-semibold">
                              (العملة الأساسية)
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-num font-semibold text-slate-700" dir="ltr">
                              1 {code} =
                            </span>
                            <input
                              type="number"
                              min={0.0001}
                              step="any"
                              disabled={isBase}
                              placeholder={code === 'USD' ? '533' : code === 'SAR' ? '140' : '1'}
                              value={rate}
                              onChange={(e) => {
                                const rawStr = e.target.value;
                                if (rawStr === '') {
                                  setExchangeRates((prev) => ({
                                    ...prev,
                                    [code]: '' as unknown as number,
                                  }));
                                  return;
                                }
                                const val = Number(rawStr);
                                if (Number.isFinite(val) && val >= 0) {
                                  setExchangeRates((prev) => ({
                                    ...prev,
                                    [code]: val,
                                  }));
                                }
                              }}
                              onBlur={() => {
                                if (!isBase) {
                                  const val = Number(exchangeRates[code]);
                                  if (!Number.isFinite(val) || val <= 0) {
                                    const def = getDefaultRatesForBase(baseCurrency)[code] || 1;
                                    setExchangeRates((prev) => ({ ...prev, [code]: def }));
                                  }
                                }
                              }}
                              className="w-28 px-2.5 py-1 font-mono-num font-bold text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60 disabled:bg-slate-100 disabled:text-slate-500"
                              dir="ltr"
                            />
                            <span className="font-semibold text-slate-700">
                              {CURRENCY_SYMBOLS[baseCurrency]}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-left font-mono-num font-semibold text-sky-800" dir="ltr">
                          1 {code} = {numericRate > 0 ? numericRate : '—'} {baseCurrency}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Dated Exchange Rate History */}
            {(settings.exchangeRateHistory || []).length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-slate-500" />
                    <span>سجل أسعار الصرف المحفوظة حسب تاريخ التحديث</span>
                  </span>
                  <span className="text-[10px] font-normal text-slate-500">
                    {(settings.exchangeRateHistory || []).length} تسعيرة محفوظة
                  </span>
                </div>
                <div className="overflow-x-auto max-h-44 overflow-y-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-slate-50/60 border-b border-slate-100 text-slate-500">
                        <th className="py-1.5 px-3 text-right font-medium">تاريخ السريان</th>
                        <th className="py-1.5 px-2 text-right font-medium">الأساسية</th>
                        <th className="py-1.5 px-2 text-left font-medium">YER</th>
                        <th className="py-1.5 px-2 text-left font-medium">SAR</th>
                        <th className="py-1.5 px-3 text-left font-medium">USD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {[...(settings.exchangeRateHistory || [])]
                        .sort((a, b) => b.date.localeCompare(a.date))
                        .map((entry, idx) => (
                          <tr key={`${entry.date}-${entry.baseCurrency}-${idx}`}>
                            <td className="py-1.5 px-3 font-mono-num font-semibold text-slate-800" dir="ltr">
                              {entry.date}
                            </td>
                            <td className="py-1.5 px-2 font-mono-num text-sky-700 font-medium">
                              {entry.baseCurrency}
                            </td>
                            <td className="py-1.5 px-2 text-left font-mono-num text-slate-700" dir="ltr">
                              {entry.rates?.YER ?? '—'}
                            </td>
                            <td className="py-1.5 px-2 text-left font-mono-num text-slate-700" dir="ltr">
                              {entry.rates?.SAR ?? '—'}
                            </td>
                            <td className="py-1.5 px-3 text-left font-mono-num text-slate-700" dir="ltr">
                              {entry.rates?.USD ?? '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Technicians Roster */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="font-semibold text-slate-900">فنيو ورشة الصيانة</div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newTech}
                onChange={(e) => setNewTech(e.target.value)}
                placeholder="اسم فني جديد (مثال: م. عمر يوسف)"
                className="flex-1 px-3 py-2 border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newTech.trim()) return;
                  setTechnicians((prev) => [...prev, newTech.trim()]);
                  setNewTech('');
                }}
                className="px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة</span>
              </button>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {technicians.map((t, idx) => (
                <div key={`${t}-${idx}`} className="px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-800">{t}</span>
                  <button
                    type="button"
                    onClick={() => setTechnicians((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Seed / Load Sample Data Utility */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-slate-900">بيانات تجريبية جاهزة</div>
              <div className="text-slate-500">
                إضافة نموذج كامل (شجرة حسابات، هواتف، IMEI، صيانة، وتقسيط)
              </div>
            </div>
            <button
              type="button"
              data-amh-write="true"
              onClick={onSeedDemo}
              disabled={seeding}
              className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              {seeding ? 'جارٍ التوليد...' : 'توليد بيانات تجريبية'}
            </button>
          </div>
        </div>

        {/* Customizable Invoice Template Studio */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="font-display text-base font-bold text-slate-900 pb-3 border-b border-slate-200">
            تخصيص قالب الفاتورة الآلية
          </h2>

          <div className="space-y-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1.5">القالب الافتراضي</label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['crystal', 'قالب كريستال الرسمي A4', 'إطار محاسبي، جدول مرقم، تفقيط وتواقيع'],
                    ['modern', 'القالب العصري', 'ترويسة ملونة واضحة A4'],
                    ['classic', 'القالب الكلاسيكي', 'تصميم رسمي بسيط A4'],
                    ['thermal', 'حراري 80mm', 'إيصال نقاط البيع السريع'],
                  ] as const
                ).map(([key, title, desc]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setInvoiceTemplate(key)}
                    className={`p-3 text-right border rounded-lg transition-colors ${
                      invoiceTemplate === key
                        ? 'border-sky-600 bg-sky-50/70'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold text-slate-900">{title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1.5">لون تمييز الفاتورة</label>
              <div className="flex items-center gap-2">
                {ACCENT_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setInvoiceAccentColor(hex)}
                    className={`w-7 h-7 rounded-md border-2 transition-transform ${
                      invoiceAccentColor === hex ? 'border-slate-900 scale-105' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`اللون ${hex}`}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">عبارة الترويسة العلوية</label>
              <input
                type="text"
                value={invoiceHeaderNote}
                onChange={(e) => setInvoiceHeaderNote(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                تذييل الفاتورة وسياسة الاستبدال
              </label>
              <textarea
                rows={2}
                value={invoiceFooterNote}
                onChange={(e) => setInvoiceFooterNote(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap gap-5 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showTaxOnInvoice}
                  onChange={(e) => setShowTaxOnInvoice(e.target.checked)}
                  className="w-4 h-4 accent-sky-700"
                />
                <span className="text-slate-700 font-medium">إظهار بند الضريبة في الفاتورة</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showImeiOnInvoice}
                  onChange={(e) => setShowImeiOnInvoice(e.target.checked)}
                  className="w-4 h-4 accent-sky-700"
                />
                <span className="text-slate-700 font-medium">إظهار أرقام IMEI تحت كل جهاز</span>
              </label>
            </div>
          </div>

          {/* Live Mini Template Preview */}
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500">معاينة حية للقالب المختار</div>
            <div
              className={`border border-slate-200 rounded-lg p-4 bg-slate-50/40 ${
                invoiceTemplate === 'thermal' ? 'max-w-[260px] mx-auto' : ''
              }`}
            >
              <div
                className="pb-2.5 mb-2.5 border-b-2 flex items-start justify-between gap-2"
                style={{
                  borderColor: invoiceTemplate === 'modern' ? invoiceAccentColor : '#334155',
                }}
              >
                <div className="flex items-center gap-2">
                  <BrandLogo
                    logoUrl={companyLogo}
                    companyName={companyName}
                    accentColor={invoiceAccentColor}
                    size="sm"
                  />
                  <div>
                    <div
                      className="font-display font-bold text-sm"
                      style={{
                        color: invoiceTemplate === 'modern' ? invoiceAccentColor : '#0f172a',
                      }}
                    >
                      {companyName || 'AMH للمحاسبة'}
                    </div>
                    <div className="text-[10px] text-slate-500">{invoiceHeaderNote}</div>
                  </div>
                </div>
                <div className="text-left font-mono-num text-[10px] text-slate-600 shrink-0">
                  <div>INV-2026-1001</div>
                  <div>{taxNumber ? `VAT: ${taxNumber}` : ''}</div>
                </div>
              </div>
              <div className="text-[11px] space-y-1">
                <div className="flex justify-between">
                  <span className="font-medium text-slate-800">iPhone 16 Pro Max 256GB</span>
                  <span className="font-mono-num font-semibold" dir="ltr">
                    1,299.00
                  </span>
                </div>
                {showImeiOnInvoice && (
                  <div className="text-[10px] font-mono-num text-slate-500" dir="ltr">
                    IMEI: 358492091234561
                  </div>
                )}
                {showTaxOnInvoice && (
                  <div className="flex justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-200">
                    <span>الضريبة ({taxRate}%)</span>
                    <span className="font-mono-num" dir="ltr">
                      {(1299 * (taxRate / 100)).toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
              {invoiceFooterNote && (
                <div className="mt-2.5 pt-2 border-t border-dashed border-slate-300 text-[10px] text-slate-500">
                  {invoiceFooterNote}
                </div>
              )}
            </div>
          </div>
          {/* Automatic Print-on-Save Settings (Disabled by default, controllable from Settings) */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <Printer className="w-4 h-4 text-sky-700" />
                  <span>إعدادات الطباعة التلقائية فور الحفظ (الفواتير، السندات، وكروت الصيانة)</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  الطباعة التلقائية فور الحفظ متوقفة افتراضياً؛ يمكنك تفعيلها أو إيقافها في أي وقت حسب رغبتك
                </div>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  autoPrintPrefs.autoPrintInvoicesOnSave ||
                  autoPrintPrefs.autoPrintVouchersOnSave ||
                  autoPrintPrefs.autoPrintRepairsOnSave
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    : 'bg-slate-100 text-slate-700 border border-slate-300'
                }`}
              >
                {autoPrintPrefs.autoPrintInvoicesOnSave ||
                autoPrintPrefs.autoPrintVouchersOnSave ||
                autoPrintPrefs.autoPrintRepairsOnSave
                  ? 'مفعّلة حسب اختيارك'
                  : 'متوقفة افتراضياً'}
              </span>
            </div>

            <div className="space-y-2 p-3 bg-sky-50/50 border border-sky-200/80 rounded-lg">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={autoPrintPrefs.autoPrintInvoicesOnSave}
                    onChange={(e) =>
                      handleToggleAutoPrintPref({ autoPrintInvoicesOnSave: e.target.checked })
                    }
                    className="w-4 h-4 accent-sky-700"
                  />
                  <span className="text-slate-800 font-medium">
                    طباعة الفواتير تلقائياً فور الضغط على «حفظ وترحيل»
                  </span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                  {autoPrintPrefs.autoPrintInvoicesOnSave ? 'مفعّل' : 'متوقف'}
                </span>
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={autoPrintPrefs.autoPrintVouchersOnSave}
                    onChange={(e) =>
                      handleToggleAutoPrintPref({ autoPrintVouchersOnSave: e.target.checked })
                    }
                    className="w-4 h-4 accent-sky-700"
                  />
                  <span className="text-slate-800 font-medium">
                    طباعة السندات (قبض / دفع / قيد) تلقائياً فور الحفظ
                  </span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                  {autoPrintPrefs.autoPrintVouchersOnSave ? 'مفعّل' : 'متوقف'}
                </span>
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={autoPrintPrefs.autoPrintRepairsOnSave}
                    onChange={(e) =>
                      handleToggleAutoPrintPref({ autoPrintRepairsOnSave: e.target.checked })
                    }
                    className="w-4 h-4 accent-sky-700"
                  />
                  <span className="text-slate-800 font-medium">
                    طباعة كروت وملصقات الصيانة تلقائياً فور حفظ بطاقة الصيانة
                  </span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                  {autoPrintPrefs.autoPrintRepairsOnSave ? 'مفعّل' : 'متوقف'}
                </span>
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={bixolonPrefs.neverShowBrowserDialog}
                    onChange={(e) => {
                      const next = { ...bixolonPrefs, neverShowBrowserDialog: e.target.checked };
                      saveBixolonPreferences(next);
                      setBixolonPrefs(next);
                    }}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span className="text-emerald-900 font-bold">
                    منع ظهور نافذة طباعة المتصفح نهائياً (طباعة صامتة فقط على BIXOLON)
                  </span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800">
                  {bixolonPrefs.neverShowBrowserDialog ? 'مفعّل ✓' : 'متوقف'}
                </span>
              </label>

              <div className="pt-2 border-t border-sky-200/80 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      bixolonTransport.bridgeAvailable ||
                      bixolonTransport.usbConnected ||
                      bixolonTransport.serialConnected
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    {bixolonTransport.bridgeAvailable ||
                    bixolonTransport.usbConnected ||
                    bixolonTransport.serialConnected
                      ? `جاهز للطباعة الصامتة ✓ (${bixolonTransport.printerName || 'BIXOLON'})`
                      : 'غير جاهز للطباعة الصامتة — فعّل AMH-Direct-Print.bat'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const st = await detectConnectedBixolonPrinter();
                      setBixolonTestStatus(st.message);
                    }}
                    className="px-2.5 py-1 text-[11px] font-bold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-100"
                  >
                    فحص الاتصال
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      downloadWindowsSilentPrintBridge();
                      setBixolonTestStatus(
                        'تم تنزيل ملف AMH-Direct-Print.bat — شغّله على الكمبيوتر لتفعيل الطباعة الصامتة المباشرة لطابعة BIXOLON بدون نافذة أبداً!'
                      );
                    }}
                    className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
                  >
                    تفعيل جسر الطباعة الصامتة لويندوز (.bat)
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await sendSilentTestPrintToBridge(companyName || 'AMH للمحاسبة');
                      setBixolonTestStatus(res.message);
                    }}
                    className="px-3 py-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800"
                  >
                    اختبار طباعة BIXOLON الآن
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await pairBixolonPrinterInteractive('webusb');
                        setBixolonTestStatus(res.message);
                      } catch (e) {
                        setBixolonTestStatus(
                          e instanceof Error ? e.message : 'تعذر الاقتران بطابعة BIXOLON عبر USB'
                        );
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700"
                  >
                    ربط USB مباشر
                  </button>
                </div>
              </div>
              {bixolonTestStatus && (
                <div className="text-[11px] font-semibold text-sky-950 bg-white border border-sky-300 rounded-lg px-3 py-2">
                  {bixolonTestStatus}
                </div>
              )}
            </div>
          </div>

          {/* WhatsApp Auto-Send Settings */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900">
                  سياسة الإرسال التلقائي عبر واتساب والرسائل النصية وتوقيت الجدولة
                </div>
                <div className="text-[11px] text-slate-500">
                  الإرسال التلقائي لواتساب عبر الكمبيوتر فقط، بينما تعديل أوقات الجدولة وإرسال SMS عبر الهاتف فقط
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                الجهاز الحالي:{' '}
                {isPhoneDevice()
                  ? 'هاتف (تعديل الوقت + رسائل SMS فقط)'
                  : 'كمبيوتر (كافة الإرساليات التلقائية عبر واتساب)'}
              </span>
            </div>

            <BackgroundWhatsAppPanel
              defaultPhone={companyPhone || whatsappFallbackPhone || ''}
            />

            {onOpenGroupBotModal && (
              <div className="p-3.5 rounded-xl bg-gradient-to-l from-slate-900 via-slate-800 to-emerald-950 text-white border border-emerald-500/40 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                    <Bot className="w-5 h-5 text-emerald-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-xs sm:text-sm flex flex-wrap items-center gap-2">
                      <span>ربط وإدارة المحاسب الذكي بمجموعة واتساب</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/25 text-emerald-200 border border-emerald-400/30 text-[10px] font-bold">
                        كلمة النداء: يامحاسب
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                      اكتشاف المجموعات تلقائياً بضغطة واحدة أو عبر رابط الدعوة، وتخصيص كلمات النداء وسجل الردود.
                      {settings.whatsappGroupBot?.groupName ? (
                        <span className="text-emerald-300 font-semibold mr-1.5">
                          (المجموعة الحالية: {settings.whatsappGroupBot.groupName})
                        </span>
                      ) : null}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenGroupBotModal}
                  className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 shadow-sm transition-colors shrink-0"
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span>إدارة بوت المجموعة</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 bg-emerald-50/80 border border-emerald-300 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-900 font-bold">
                    الكمبيوتر: جميع الإرساليات التلقائية عبر واتساب
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white shrink-0">
                    للكمبيوتر فقط ✓
                  </span>
                </div>
                <p className="text-[11px] text-emerald-900">
                  يتولى الكمبيوتر تشغيل كافة الإرساليات التلقائية عبر واتساب (الفواتير، الأسناد، الصيانة، تحصيل الديون، التقارير اليومية وبوت المجموعة) صامتاً بالخلفية.
                </p>
              </div>

              <div className="p-3 bg-sky-50/80 border border-sky-300 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-sky-700 shrink-0" />
                    <span className="text-slate-900 font-bold">
                      الهاتف: تعديل الأوقات والرسائل النصية (SMS)
                    </span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] shrink-0">
                    للهاتف فقط ✓
                  </span>
                </div>
                <p className="text-[11px] text-sky-900">
                  يُسمح عبر الهاتف فقط بتعديل أوقات الجدولة المزامنة سحابياً وإرسال/جدولة رسائل SMS النصية، مع منع تشغيل أي إرسال واتساب تلقائي من الهاتف.
                </p>
              </div>
            </div>

            <div className="space-y-2 p-3 bg-emerald-50/50 border border-emerald-200/80 rounded-lg">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappAutoSendInvoices}
                  onChange={(e) => setWhatsappAutoSendInvoices(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="text-slate-800 font-medium">
                  إرسال رسالة واتساب تلقائياً عند حفظ الفواتير
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappAutoSendVouchers}
                  onChange={(e) => setWhatsappAutoSendVouchers(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="text-slate-800 font-medium">
                  إرسال رسالة واتساب تلقائياً عند حفظ سندات القبض والدفع والقيود
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappAutoSendRepairReady}
                  onChange={(e) => setWhatsappAutoSendRepairReady(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="text-slate-800 font-medium">
                  إرسال رسالة «جهازكم جاهز للاستلام» تلقائياً للعميل عند جاهزية الصيانة
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  رمز الدولة التلقائي (قابل للتعديل)
                </label>
                <div
                  className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white focus-within:ring-2 focus-within:ring-emerald-600"
                  dir="ltr"
                >
                  <span className="px-3 py-2 bg-slate-50 border-r border-slate-200 font-mono-num font-semibold text-slate-600 select-none">
                    +
                  </span>
                  <input
                    type="text"
                    value={whatsappCountryCode}
                    onChange={(e) =>
                      setWhatsappCountryCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="967"
                    className="flex-1 px-3 py-2 font-mono-num focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  الافتراضي +967 ويُضاف تلقائياً للأرقام الجديدة مع إمكانية تغييره في أي وقت
                </p>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  رقم واتساب التواصل والإدارة (قابل للتعديل)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={whatsappFallbackPhone}
                  onChange={(e) => setWhatsappFallbackPhone(e.target.value)}
                  placeholder="+967771418679"
                  className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Customizable WhatsApp Invoice Message Template */}
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-slate-900">
                  قالب رسالة واتساب للفواتير (قابل للتخصيص)
                </label>
                <button
                  type="button"
                  onClick={() => setWhatsappInvoiceTemplate(DEFAULT_WHATSAPP_INVOICE_TEMPLATE)}
                  className="px-2 py-1 text-[11px] font-medium bg-slate-50 border border-slate-200 text-slate-600 rounded-md hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>القالب الافتراضي</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {INVOICE_WA_VARS.map(([token, label]) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() =>
                      setWhatsappInvoiceTemplate((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : ' '}${token}`)
                    }
                    className="px-2 py-0.5 text-[10px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-slate-700 border border-slate-200 rounded"
                    title={token}
                  >
                    + {label}
                  </button>
                ))}
              </div>
              <textarea
                rows={6}
                data-enter-newline="true"
                value={whatsappInvoiceTemplate}
                onChange={(e) => setWhatsappInvoiceTemplate(e.target.value)}
                className="w-full px-3 py-2 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {/* Customizable WhatsApp Voucher Message Template */}
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-slate-900">
                  قالب رسالة واتساب للسندات (قبض / دفع / قيد)
                </label>
                <button
                  type="button"
                  onClick={() => setWhatsappVoucherTemplate(DEFAULT_WHATSAPP_VOUCHER_TEMPLATE)}
                  className="px-2 py-1 text-[11px] font-medium bg-slate-50 border border-slate-200 text-slate-600 rounded-md hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>القالب الافتراضي</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {VOUCHER_WA_VARS.map(([token, label]) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() =>
                      setWhatsappVoucherTemplate((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : ' '}${token}`)
                    }
                    className="px-2 py-0.5 text-[10px] bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-slate-700 border border-slate-200 rounded"
                    title={token}
                  >
                    + {label}
                  </button>
                ))}
              </div>
              <textarea
                rows={5}
                data-enter-newline="true"
                value={whatsappVoucherTemplate}
                onChange={(e) => setWhatsappVoucherTemplate(e.target.value)}
                className="w-full px-3 py-2 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {/* Local Firestore Daily Quota Meter & Max Saver Mode */}
          <FirestoreQuotaCard />

          {/* Automatic Sync between App, Windows EXE, and Android APK */}
          <div className="bg-white border border-sky-200 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-sky-700" />
                <h2 className="font-display text-sm font-bold text-slate-900">
                  المزامنة التلقائية بين التطبيق والنظام (EXE و APK)
                </h2>
              </div>
              {onSyncNow && (
                <button
                  type="button"
                  disabled={syncingNow}
                  onClick={() => void onSyncNow()}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                  <span>{syncingNow ? 'جارٍ المزامنة...' : 'مزامنة فورية الآن'}</span>
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center gap-2.5 cursor-pointer font-semibold text-slate-900">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span>تفعيل المزامنة السحابية التلقائية بين التطبيق والنظام (EXE و APK)</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pr-6">
                <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!autoSyncEnabled}
                    checked={autoSyncApk}
                    onChange={(e) => setAutoSyncApk(e.target.checked)}
                    className="w-3.5 h-3.5 accent-emerald-600"
                  />
                  <span>مزامنة تلقائية مع تطبيق الأندرويد (APK)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!autoSyncEnabled}
                    checked={autoSyncExe}
                    onChange={(e) => setAutoSyncExe(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-700"
                  />
                  <span>مزامنة تلقائية مع برنامج الويندوز (EXE)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-slate-700 sm:col-span-2">
                  <input
                    type="checkbox"
                    disabled={!autoSyncEnabled}
                    checked={autoSyncOfflineCache}
                    onChange={(e) => setAutoSyncOfflineCache(e.target.checked)}
                    className="w-3.5 h-3.5 accent-indigo-700"
                  />
                  <span>العمل بدون إنترنت والرفع التلقائي فور عودة الشبكة (Offline-First)</span>
                </label>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                <label className="font-medium text-slate-700">وتيرة المزامنة التلقائية:</label>
                <select
                  disabled={!autoSyncEnabled}
                  value={autoSyncIntervalSec}
                  onChange={(e) => setAutoSyncIntervalSec(Number(e.target.value) || 0)}
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
                >
                  {SYNC_INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Data Protection, Self-Reconciliation Audit, Trash Bin & Real-Time Supervisor WhatsApp Alerts */}
          <div className="bg-white border border-amber-300 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-600" />
                <div>
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    حماية البيانات والرقابة الفورية وسلة المحذوفات
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    نسخ يومي تلقائي لمجموعة واتساب (من الكمبيوتر)، سلة محذوفات 30 يوماً، مدقق مطابقة ذاتي، وتنبيهات رقابية فورية للمدير
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {onOpenSelfAudit && (
                  <button
                    type="button"
                    onClick={onOpenSelfAudit}
                    className={`px-3 py-1.5 text-[11px] font-bold rounded-lg inline-flex items-center gap-1.5 border ${
                      auditIssueCount > 0
                        ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>مدقق المطابقة الذاتي</span>
                    <span className="px-1.5 py-0.5 rounded bg-white/80 font-mono-num text-[10px]">
                      {auditIssueCount}
                    </span>
                  </button>
                )}
                {onOpenTrashBin && (
                  <button
                    type="button"
                    onClick={onOpenTrashBin}
                    className="px-3 py-1.5 text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>سلة المحذوفات (30 يوماً)</span>
                    <span className="px-1.5 py-0.5 rounded bg-white/80 font-mono-num text-[10px]">
                      {trashCount}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <label className="flex items-center gap-2.5 cursor-pointer font-semibold text-slate-900">
                <input
                  type="checkbox"
                  checked={autoBackupToWhatsAppGroup}
                  onChange={(e) => setAutoBackupToWhatsAppGroup(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span>
                  1. إرسال ملف النسخة الاحتياطية اليومية (<code>.amh-backup.json</code>) مع بصمة SHA-256 تلقائياً إلى مجموعة واتساب (من الكمبيوتر فقط)
                </span>
              </label>

              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer font-semibold text-slate-900">
                  <input
                    type="checkbox"
                    checked={supervisorAlertsEnabled}
                    onChange={(e) => setSupervisorAlertsEnabled(e.target.checked)}
                    className="w-4 h-4 accent-amber-600"
                  />
                  <span>
                    تفعيل تنبيهات واتساب الرقابية الفورية للمدير عند العمليات الحساسة
                  </span>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pr-6">
                  <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      disabled={!supervisorAlertsEnabled}
                      checked={supervisorAlertOnDelete}
                      onChange={(e) => setSupervisorAlertOnDelete(e.target.checked)}
                      className="w-3.5 h-3.5 accent-amber-600"
                    />
                    <span>تنبيه فوري عند حذف فاتورة أو سند أو بطاقة صيانة أو صنف أو طرف</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      disabled={!supervisorAlertsEnabled}
                      checked={supervisorAlertOnBelowCost}
                      onChange={(e) => setSupervisorAlertOnBelowCost(e.target.checked)}
                      className="w-3.5 h-3.5 accent-amber-600"
                    />
                    <span>تنبيه فوري عند بيع صنف بأقل من سعر التكلفة الفعلي (بالملي)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      disabled={!supervisorAlertsEnabled}
                      checked={supervisorAlertOnOpeningBalance}
                      onChange={(e) => setSupervisorAlertOnOpeningBalance(e.target.checked)}
                      className="w-3.5 h-3.5 accent-amber-600"
                    />
                    <span>تنبيه فوري عند تعديل الأرصدة الافتتاحية للعملاء أو الموردين أو الصناديق</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      disabled={!supervisorAlertsEnabled}
                      checked={supervisorAlertToGroup}
                      onChange={(e) => setSupervisorAlertToGroup(e.target.checked)}
                      className="w-3.5 h-3.5 accent-emerald-600"
                    />
                    <span>إرسال نسخة من التنبيه الرقابي أيضاً إلى مجموعة واتساب الإدارة</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-emerald-900 font-bold bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-2 mt-1">
                    <input
                      type="checkbox"
                      checked={autoMirrorOperationsToGroup}
                      onChange={(e) => setAutoMirrorOperationsToGroup(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 shrink-0"
                    />
                    <span>
                      إرسال نسخة اختيارية من العمليات إلى مجموعة النظام في واتساب (معطّل افتراضياً — الرسائل تُرسل للعميل فقط)
                    </span>
                  </label>
                </div>

                <div className="pr-6 pt-1 flex flex-wrap items-center justify-between gap-2">
                  <label className="font-medium text-slate-700">
                    الحد الأقصى للخصم المسموح به قبل إرسال تنبيه رقابي للمدير (%):
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      disabled={!supervisorAlertsEnabled}
                      value={supervisorAlertMaxDiscountPct}
                      onChange={(e) =>
                        setSupervisorAlertMaxDiscountPct(
                          Math.max(0, Math.min(100, Number(e.target.value) || 0))
                        )
                      }
                      className="w-20 px-2.5 py-1 text-xs font-mono-num bg-slate-50 border border-slate-300 rounded-lg text-center"
                    />
                    <span className="font-bold text-slate-600">%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      </form>
    </div>
  );
}
