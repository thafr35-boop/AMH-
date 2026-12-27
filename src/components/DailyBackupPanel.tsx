import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  FileSpreadsheet,
  HardDrive,
  Laptop,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Globe,
} from 'lucide-react';
import type { DailyBackupController } from '../hooks/useDailyBackup';
import { BackupUploadProgressCard } from './BackupUploadProgressCard';
import {
  AMH_DRIVE_FOLDER_NAME,
  type DriveBackupFileEntry,
} from '../lib/googleDriveBackup';
import type {
  BackupRestoreMode,
  BackupTriggerType,
  CloudBackupManifest,
  LocalBackupSnapshot,
  RuntimePlatform,
} from '../types/amh';

interface Props {
  backup: DailyBackupController;
}

const TRIGGER_LABELS: Record<BackupTriggerType, string> = {
  auto_daily: 'حماية يومية تلقائية',
  manual: 'نسخة يدوية',
  pre_restore: 'نسخة أمان قبل الاستعادة',
};

const PLATFORM_SHORT: Record<RuntimePlatform, string> = {
  apk: 'هاتف (APK)',
  exe: 'كمبيوتر (EXE)',
  web: 'ويب سحابي',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type ConfirmRestoreTarget =
  | { kind: 'drive'; file: DriveBackupFileEntry; label: string; records?: number }
  | { kind: 'cloud'; manifest: CloudBackupManifest; label: string; records: number }
  | { kind: 'local'; snap: LocalBackupSnapshot; label: string; records: number }
  | { kind: 'file'; file: File; label: string; records?: number };

export function DailyBackupPanel({ backup }: Props) {
  const [activeTab, setActiveTab] = useState<'drive' | 'cloud' | 'local'>('drive');
  const [confirmRestore, setConfirmRestore] = useState<ConfirmRestoreTarget | null>(null);
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>('smart_merge');
  const [savingPref, setSavingPref] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleToggleAuto = async (enabled: boolean) => {
    setSavingPref(true);
    try {
      await backup.updateBackupSettings({ autoDailyBackupEnabled: enabled });
    } finally {
      setSavingPref(false);
    }
  };

  const handleRetentionChange = async (days: number) => {
    setSavingPref(true);
    try {
      await backup.updateBackupSettings({ autoDailyBackupRetentionDays: days });
    } finally {
      setSavingPref(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestore) return;
    const target = confirmRestore;
    const chosenMode = restoreMode;
    setConfirmRestore(null);
    if (target.kind === 'drive') {
      await backup.restoreFromGoogleDrive(target.file, chosenMode);
    } else if (target.kind === 'cloud') {
      await backup.restoreFromCloud(target.manifest, chosenMode);
    } else if (target.kind === 'local') {
      await backup.restoreFromLocal(target.snap, chosenMode);
    } else {
      await backup.restoreFromFile(target.file, chosenMode);
    }
  };

  const renderPlatformIcon = (platform: RuntimePlatform) => {
    if (platform === 'apk') return <Smartphone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />;
    if (platform === 'exe') return <Laptop className="w-3.5 h-3.5 text-sky-700 shrink-0" />;
    return <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
  };

  return (
    <div className="bg-white border-2 border-emerald-200 rounded-xl p-5 space-y-4 text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-200">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              حماية النسخة اليومية التلقائية (محلياً على الجهاز + حساب جوجل)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              ارفع نسخة من الهاتف إلى حساب جوجل في أي وقت، واستعدها على الكمبيوتر بنقرة واحدة مع منع تكرار أي فاتورة أو سند تلقائياً.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={backup.runningBackup || backup.restoring}
            onClick={() => void backup.uploadBackupToGoogleAccountNow()}
            className="px-4 py-2 text-xs font-bold bg-sky-700 text-white rounded-lg hover:bg-sky-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
            title="رفع نسخة احتياطية كاملة مباشرة إلى حساب جوجل للاستعادة من الكمبيوتر أو أي جهاز آخر بدون تكرار"
          >
            <CloudUpload className={`w-3.5 h-3.5 ${backup.runningBackup ? 'animate-bounce' : ''}`} />
            <span>
              {backup.runningBackup
                ? 'جارٍ الرفع إلى حساب جوجل...'
                : 'رفع نسخة إلى حساب جوجل'}
            </span>
          </button>

          <button
            type="button"
            disabled={backup.sendingGroupBackup || backup.runningBackup || backup.restoring}
            onClick={() => void backup.sendBackupToWhatsAppGroupNow()}
            className="px-3.5 py-2 text-xs font-bold bg-slate-800 text-white rounded-lg hover:bg-slate-900 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            title="إرسال ملف النسخة الاحتياطية الكاملة (.amh-backup.json) وملخص السجلات إلى مجموعة واتساب الآن"
          >
            <Send className={`w-3.5 h-3.5 ${backup.sendingGroupBackup ? 'animate-pulse' : ''}`} />
            <span>
              {backup.sendingGroupBackup
                ? 'جارٍ الإرسال لمجموعة واتساب...'
                : 'إرسال النسخة لمجموعة واتساب'}
            </span>
          </button>

          <button
            type="button"
            disabled={backup.runningBackup || backup.restoring}
            onClick={() => void backup.runBackupNow('manual')}
            className="px-4 py-2 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${backup.runningBackup ? 'animate-spin' : ''}`} />
            <span>
              {backup.runningBackup
                ? 'جارٍ الحفظ محلياً وفي جوجل...'
                : 'نسخ احتياطي الآن (محلي + جوجل)'}
            </span>
          </button>
        </div>
      </div>

      {/* Backup Integrity & Health Strip */}
      <div
        className={`px-3.5 py-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
          backup.backupHealth.needsUrgentBackup
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-extrabold ${
              backup.backupHealth.lastIntegrityStatus === 'warning' ||
              backup.backupHealth.needsUrgentBackup
                ? 'bg-amber-600 text-white'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {backup.backupHealth.lastIntegrityStatus === 'warning'
              ? 'تحذير سلامة النسخة'
              : backup.backupHealth.needsUrgentBackup
              ? 'تنبيه: مرّ أكثر من 24 ساعة'
              : 'فحص سلامة النسخ: سليمة ✓'}
          </span>
          <span className="text-[11px] font-medium">
            {backup.backupHealth.hoursSinceLastValidBackup !== null
              ? `آخر نسخة مؤكدة منذ ${backup.backupHealth.hoursSinceLastValidBackup} ساعة`
              : 'لم يتم إنشاء نسخة احتياطية مؤكدة بعد'}
          </span>
          {backup.backupHealth.lastChecksumSha256 && (
            <span className="text-[10px] font-mono-num text-slate-500" dir="ltr">
              SHA-256: {backup.backupHealth.lastChecksumSha256.slice(0, 14)}...
            </span>
          )}
        </div>
        {backup.localBackups[0] && (
          <button
            type="button"
            disabled={backup.verifyingId !== null}
            onClick={() => void backup.verifyLocalSnapshot(backup.localBackups[0])}
            className="px-2.5 py-1 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 font-bold text-[11px] inline-flex items-center gap-1"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            <span>
              {backup.verifyingId ? 'جارٍ فحص السلامة...' : 'فحص سلامة أحدث نسخة الآن'}
            </span>
          </button>
        )}
      </div>

      {/* Live Upload Stages Progress Tracker */}
      {backup.backupUploadProgress && (
        <BackupUploadProgressCard
          progress={backup.backupUploadProgress}
          onDismiss={backup.dismissBackupUploadProgress}
        />
      )}

      {/* Status / Error Banner */}
      {backup.statusMessage && (
        <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg flex items-center gap-2 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{backup.statusMessage}</span>
        </div>
      )}
      {backup.errorMessage && (
        <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-800 rounded-lg flex items-center gap-2 font-medium">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{backup.errorMessage}</span>
        </div>
      )}

      {/* Dual Vault Protection Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Google Account Cloud Vault */}
        <div className="p-3.5 rounded-lg border border-sky-200 bg-sky-50/40 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Cloud className="w-4 h-4 text-sky-700 shrink-0" />
              <span>خزنة حساب جوجل السحابية</span>
            </div>
            <span
              className={`text-[11px] font-bold ${
                backup.todayProtectedCloud ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {backup.todayProtectedCloud ? 'محمية اليوم ✓' : 'جاهزة للرفع التلقائي'}
            </span>
          </div>
          <div className="text-[11px] text-slate-600">
            الحساب المرتبط:{' '}
            <strong className="font-mono-num text-slate-900" dir="ltr">
              {backup.googleEmail || 'حساب جوجل الحالي'}
            </strong>
          </div>
          <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2 pt-1 border-t border-sky-200/70">
            <span>تحمي بياناتك عند ضياع أو كسر أو فورمات الجهاز</span>
            <strong className="font-mono-num text-sky-900 whitespace-nowrap">
              {backup.cloudBackups.length} نسخة
            </strong>
          </div>
        </div>

        {/* Local Device Offline Vault */}
        <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/40 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <HardDrive className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>الخزنة المحلية على هذا الجهاز</span>
            </div>
            <span
              className={`text-[11px] font-bold ${
                backup.todayProtectedLocal ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {backup.todayProtectedLocal ? 'محفوظة اليوم ✓' : 'قيد الجدولة التلقائية'}
            </span>
          </div>
          <div className="text-[11px] text-slate-600">
            حفظ يومي مستقل يعمل حتى بدون إنترنت (أوفلاين) ويرتفع تلقائياً لجوجل فور الاتصال
          </div>
          <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2 pt-1 border-t border-emerald-200/70">
            <span>خزنة IndexedDB مستقلة ومؤمّنة على الجهاز</span>
            <strong className="font-mono-num text-emerald-900 whitespace-nowrap">
              {backup.localBackups.length} نسخة
            </strong>
          </div>
        </div>
      </div>

      {/* Auto-Schedule Settings & File Export / Import Bar */}
      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-900">
            <input
              type="checkbox"
              disabled={savingPref}
              checked={backup.autoEnabled}
              onChange={(e) => void handleToggleAuto(e.target.checked)}
              className="w-4 h-4 accent-emerald-600"
            />
            <span>تفعيل الحماية والنسخ اليومي التلقائي</span>
          </label>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-600 font-medium">الاحتفاظ بالنسخ:</span>
            <select
              disabled={savingPref}
              value={backup.retentionDays}
              onChange={(e) => void handleRetentionChange(Number(e.target.value) || 30)}
              className="px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs font-medium"
            >
              <option value={14}>آخر 14 يوماً</option>
              <option value={30}>آخر 30 يوماً (مستحسن)</option>
              <option value={60}>آخر 60 يوماً</option>
              <option value={90}>آخر 90 يوماً</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={backup.restoring || backup.exportingExcel}
            onClick={() => void backup.exportCurrentToExcel()}
            className="px-3 py-1.5 font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            title="تصدير ملف Excel (.xlsx) منظم بأوراق منفصلة لكل قسم (المخزون، IMEI، العملاء، الموردون، الفواتير، الصيانة، الأقساط، السندات، وكشوفات الحساب)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>
              {backup.exportingExcel ? 'جارٍ تجهيز ملف Excel...' : 'تصدير شامل Excel (.xlsx)'}
            </span>
          </button>

          <button
            type="button"
            disabled={backup.restoring}
            onClick={() => void backup.exportCurrentToGzipFile()}
            className="px-3 py-1.5 font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            title="تنزيل نسخة مضغوطة يومية (.json.gz) صغيرة الحجم متوافقة مع مجلد Google Drive (محاسب AMH)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>نسخة يومية مضغوطة (.json.gz)</span>
          </button>

          <button
            type="button"
            disabled={backup.restoring}
            onClick={backup.exportCurrentToFile}
            className="px-3 py-1.5 font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-sky-700" />
            <span>حفظ نسخة JSON (.amh-backup.json)</span>
          </button>

          <button
            type="button"
            disabled={backup.restoring}
            onClick={() => void backup.shareCurrentToFile()}
            className="px-3 py-1.5 font-semibold bg-sky-50 border border-sky-300 text-sky-900 rounded-lg hover:bg-sky-100 inline-flex items-center gap-1.5 whitespace-nowrap"
            title="مشاركة أو حفظ ملف JSON مباشرة عبر ملفات الهاتف / واتساب / جوجل درايف"
          >
            <Send className="w-3.5 h-3.5 text-sky-700" />
            <span>مشاركة ملف JSON (للهاتف)</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.amh-backup.json,.gz,.json.gz,application/json,application/gzip,application/x-gzip,*/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setConfirmRestore({
                  kind: 'file',
                  file: f,
                  label: `الملف الخارجي (${f.name})`,
                });
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={backup.restoring}
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>استعادة من ملف (بلوتوث / ملفات)</span>
          </button>
        </div>
      </div>

      {/* Confirmation Box for Disaster Recovery / Smart Merge Restore */}
      {confirmRestore && (
        <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-lg space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <div className="font-bold text-amber-950 text-sm">
                تأكيد استعادة البيانات من {confirmRestore.label}
              </div>
              <p className="text-xs text-amber-900 leading-relaxed">
                سيأخذ النظام تلقائياً <strong>نسخة أمان احتياطية</strong> من وضعك الحالي قبل التنفيذ
                {confirmRestore.records !== undefined ? ` (${confirmRestore.records} سجل)` : ''}. اختر طريقة الاستعادة:
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRestoreMode('smart_merge')}
                  className={`p-2.5 rounded-lg border text-right transition-colors ${
                    restoreMode === 'smart_merge'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center justify-between gap-2">
                    <span>دمج ذكي بدون تكرار (مستحسن)</span>
                    {restoreMode === 'smart_merge' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] opacity-85 mt-1 leading-relaxed">
                    يدمج عمليات الهاتف غير الموجودة في الكمبيوتر ويحذف/يتجاهل أي عملية مطابقة تماماً دون تكرار الأرصدة أو الفواتير.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRestoreMode('replace')}
                  className={`p-2.5 rounded-lg border text-right transition-colors ${
                    restoreMode === 'replace'
                      ? 'bg-amber-100 border-amber-500 text-amber-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center justify-between gap-2">
                    <span>استبدال كامل بالنسخة</span>
                    {restoreMode === 'replace' && (
                      <CheckCircle2 className="w-4 h-4 text-amber-700 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] opacity-85 mt-1 leading-relaxed">
                    يمسح البيانات الحالية على هذا الجهاز ويستبدلها تماماً بمحتويات هذه النسخة فقط (مع تنظيف المكرر).
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRestoreMode('replace_verbatim')}
                  className={`p-2.5 rounded-lg border text-right transition-colors ${
                    restoreMode === 'replace_verbatim'
                      ? 'bg-sky-100 border-sky-600 text-sky-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center justify-between gap-2">
                    <span>استعادة كاملة كما هي (بدون حذف التكرار)</span>
                    {restoreMode === 'replace_verbatim' && (
                      <CheckCircle2 className="w-4 h-4 text-sky-700 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] opacity-85 mt-1 leading-relaxed">
                    يستبدل البيانات الحالية بمحتويات هذه النسخة حرفياً 100% كما هي مع الاحتفاظ بكل السجلات بدون حذف أي تكرار.
                  </div>
                </button>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmRestore(null)}
              className="px-3.5 py-1.5 font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={backup.restoring}
              onClick={() => void handleConfirmRestore()}
              className="px-4 py-1.5 font-bold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {backup.restoring
                  ? 'جارٍ الاستعادة...'
                  : restoreMode === 'smart_merge'
                  ? 'تأكيد الاستعادة والدمج بدون تكرار'
                  : restoreMode === 'replace_verbatim'
                  ? 'تأكيد الاستعادة الكاملة كما هي'
                  : 'تأكيد الاستبدال الكامل'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Hourly Google Drive Auto-Backup Bar (folder: محاسب AMH) */}
      <div className="bg-indigo-50/75 border border-indigo-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="font-display font-bold text-indigo-950 text-xs flex flex-wrap items-center gap-2">
            <Cloud className="w-4 h-4 text-indigo-700 shrink-0" />
            <span>النسخ السحابي التلقائي كل ساعة — Google Drive (مجلد «{AMH_DRIVE_FOLDER_NAME}»)</span>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                backup.driveConnected
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {backup.driveConnected ? 'متصل ✓' : 'غير متصل'}
            </span>
          </div>
          <div className="text-[11px] text-indigo-900">
            {backup.driveMeta?.lastBackupLabel ? (
              <span>
                آخر نسخة سحابية: <strong>{backup.driveMeta.lastBackupLabel}</strong>
                {backup.driveMeta.lastFileName ? ` (${backup.driveMeta.lastFileName})` : ''}
              </span>
            ) : (
              <span>يتم رفع نسخة البيانات المضغوطة تلقائياً كل 60 دقيقة أثناء عمل الكمبيوتر بالإنترنت.</span>
            )}
          </div>
          {backup.driveError && (
            <div className="text-[11px] font-semibold text-rose-700">{backup.driveError}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!backup.driveConnected ? (
            <button
              type="button"
              disabled={backup.driveBusy || backup.restoring}
              onClick={() => void backup.connectGoogleDrive()}
              className="px-3.5 py-2 text-xs font-bold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{backup.driveBusy ? 'جارٍ الربط...' : 'ربط Google Drive'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={backup.driveBusy || backup.restoring}
                onClick={() => void backup.refreshDriveBackups()}
                className="px-3 py-2 text-xs font-semibold bg-white border border-indigo-300 text-indigo-900 rounded-lg hover:bg-indigo-100 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${backup.driveBusy ? 'animate-spin' : ''}`} />
                <span>تحديث القائمة</span>
              </button>
              <button
                type="button"
                disabled={backup.driveBusy || backup.restoring}
                onClick={() => void backup.uploadHourlyDriveBackupNow()}
                className="px-3.5 py-2 text-xs font-bold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CloudUpload className={`w-3.5 h-3.5 ${backup.driveBusy ? 'animate-bounce' : ''}`} />
                <span>{backup.driveBusy ? 'جارٍ الرفع...' : 'نسخ احتياطي الآن'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Vault Tabs */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('drive')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'drive'
                ? 'bg-white text-indigo-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>جوجل درايف ({backup.driveBackups.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cloud')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'cloud'
                ? 'bg-white text-sky-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>نسخ الخادم الموحد ({backup.cloudBackups.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('local')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'local'
                ? 'bg-white text-emerald-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>النسخ المحلية على الجهاز ({backup.localBackups.length})</span>
          </button>
        </div>

        {/* Google Drive Backups List (Newest First) */}
        {activeTab === 'drive' && (
          <div className="border border-indigo-200 rounded-lg overflow-hidden">
            {!backup.driveConnected ? (
              <div className="p-6 text-center text-slate-600 space-y-2">
                <div>اربط حساب Google Drive لعرض واستعادة النسخ الساعية من مجلد «{AMH_DRIVE_FOLDER_NAME}».</div>
                <button
                  type="button"
                  disabled={backup.driveBusy}
                  onClick={() => void backup.connectGoogleDrive()}
                  className="px-4 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-xs inline-flex items-center gap-1.5"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>ربط Google Drive الآن</span>
                </button>
              </div>
            ) : backup.driveBackups.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                لا توجد نسخ داخل مجلد «{AMH_DRIVE_FOLDER_NAME}» بعد — اضغط «نسخ احتياطي الآن» لرفع أول نسخة فورية.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {backup.driveBackups.map((f) => (
                  <div
                    key={f.id}
                    className="p-3 flex flex-wrap items-center justify-between gap-3 hover:bg-indigo-50/40"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-mono-num font-bold text-slate-900 text-xs truncate" dir="ltr">
                        {f.name}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono-num">
                        {f.createdTime ? new Date(f.createdTime).toLocaleString('ar-EG') : '—'} ·{' '}
                        {formatBytes(f.sizeBytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={backup.restoring || backup.driveBusy}
                      onClick={() =>
                        setConfirmRestore({
                          kind: 'drive',
                          file: f,
                          label: `Google Drive (${f.name})`,
                        })
                      }
                      className="px-3 py-1.5 text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md hover:bg-indigo-100 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>استعادة من جوجل درايف</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Cloud Backups List */}
        {activeTab === 'cloud' && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            {backup.cloudBackups.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                لا توجد نسخ سحابية محفوظة في حساب جوجل بعد — اضغط «نسخ احتياطي الآن» أو سيقوم النظام بحفظ نسخة اليوم تلقائياً.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {backup.cloudBackups.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {renderPlatformIcon(m.platform)}
                        <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                          {m.backupDate} · {m.backupTime}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            m.platform === 'apk'
                              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                              : m.platform === 'exe'
                              ? 'bg-sky-100 text-sky-900 border border-sky-300'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {m.platform === 'apk'
                            ? 'مرفوعة من الهاتف'
                            : m.platform === 'exe'
                            ? 'مرفوعة من الكمبيوتر'
                            : 'من المتصفح'}
                        </span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                          {m.storageSource === 'relay'
                            ? 'موحدة (مزامنة مباشرة)'
                            : m.storageSource === 'unified'
                            ? 'موحدة (جوجل + مزامنة)'
                            : 'موحدة (هاتف + كمبيوتر)'}
                        </span>
                        <span className="text-[11px] font-semibold text-sky-800">
                          {TRIGGER_LABELS[m.triggerType] || 'نسخة يومية'}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          ({m.deviceName || PLATFORM_SHORT[m.platform]})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span className="font-mono-num font-semibold text-slate-700">
                          الإجمالي: {m.totalRecords} سجل
                        </span>
                        <span>فواتير: {m.counts?.invoices ?? 0}</span>
                        <span>سندات: {m.counts?.vouchers ?? 0}</span>
                        <span>عملاء/موردون: {m.counts?.parties ?? 0}</span>
                        <span>أصناف: {m.counts?.products ?? 0}</span>
                        <span>صيانة: {m.counts?.repairs ?? 0}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={backup.verifyingId === m.id}
                        onClick={() => void backup.verifyCloudSnapshot(m)}
                        className="px-2 py-1.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md hover:bg-emerald-100 inline-flex items-center gap-1 whitespace-nowrap"
                        title="فحص سلامة النسخة السحابية (SHA-256)"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>{m.integrityStatus === 'warning' ? 'تحذير' : 'سليمة ✓'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={backup.restoring}
                        onClick={() => {
                          setRestoreMode('smart_merge');
                          setConfirmRestore({
                            kind: 'cloud',
                            manifest: m,
                            label: `نسخة حساب جوجل (${m.backupDate})`,
                            records: m.totalRecords,
                          });
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-sky-600 text-white border border-sky-700 rounded-md hover:bg-sky-700 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>استعادة بدون تكرار</span>
                      </button>
                      <button
                        type="button"
                        disabled={backup.restoring}
                        onClick={() => void backup.downloadCloudToFile(m)}
                        className="px-2.5 py-1.5 text-[11px] font-medium bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                        title="تحميل النسخة كملف JSON"
                      >
                        <Download className="w-3 h-3" />
                        <span>ملف</span>
                      </button>
                      <button
                        type="button"
                        disabled={backup.restoring}
                        onClick={() => void backup.deleteCloudBackup(m)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50"
                        title="حذف النسخة السحابية"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Local Backups List */}
        {activeTab === 'local' && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            {backup.localBackups.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                لا توجد نسخ محلية محفوظة على هذا الجهاز بعد.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {backup.localBackups.map((snap) => (
                  <div
                    key={snap.id}
                    className="p-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <HardDrive className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                          {snap.backupDate} · {snap.backupTime}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-700">
                          {TRIGGER_LABELS[snap.triggerType] || 'نسخة محلية'}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            snap.cloudSynced ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {snap.cloudSynced ? '· مرفوعة لحساب جوجل ✓' : '· محلية فقط (أوفلاين)'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span className="font-mono-num font-semibold text-slate-700">
                          {snap.totalRecords} سجل ({formatBytes(snap.sizeBytes)})
                        </span>
                        <span>فواتير: {snap.counts?.invoices ?? 0}</span>
                        <span>سندات: {snap.counts?.vouchers ?? 0}</span>
                        <span>عملاء/موردون: {snap.counts?.parties ?? 0}</span>
                        <span>أصناف: {snap.counts?.products ?? 0}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!snap.cloudSynced && (
                        <button
                          type="button"
                          disabled={backup.runningBackup || backup.restoring}
                          onClick={() => void backup.uploadLocalToCloud(snap)}
                          className="px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <CloudUpload className="w-3 h-3" />
                          <span>رفع لجوجل</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={backup.verifyingId === snap.id}
                        onClick={() => void backup.verifyLocalSnapshot(snap)}
                        className="px-2 py-1.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md hover:bg-emerald-100 inline-flex items-center gap-1 whitespace-nowrap"
                        title="فحص سلامة النسخة المحلية (SHA-256)"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>{snap.integrityStatus === 'warning' ? 'تحذير' : 'سليمة ✓'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={backup.restoring}
                        onClick={() =>
                          setConfirmRestore({
                            kind: 'local',
                            snap,
                            label: `الخزنة المحلية (${snap.backupDate})`,
                            records: snap.totalRecords,
                          })
                        }
                        className="px-2.5 py-1.5 text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200 rounded-md hover:bg-sky-100 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>استعادة</span>
                      </button>
                      <button
                        type="button"
                        disabled={backup.restoring}
                        onClick={() => backup.downloadLocalToFile(snap)}
                        className="px-2.5 py-1.5 text-[11px] font-medium bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        <span>ملف</span>
                      </button>
                      <button
                        type="button"
                        disabled={backup.restoring}
                        onClick={() => void backup.deleteLocalBackup(snap.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50"
                        title="حذف النسخة المحلية"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
