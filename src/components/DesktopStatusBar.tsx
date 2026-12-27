import { CheckCircle2, Cloud, Database, HardDrive, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { DriveBackupMeta } from '../lib/googleDriveBackup';
import { getEffectiveRates, type PinnedTransactionDateState, type WorkspaceSettings } from '../types/amh';
import type { SyncStatusWidgetState } from './SyncStatusWidget';

interface DesktopStatusBarProps {
  isHydrated: boolean;
  isLoading: boolean;
  syncState: SyncStatusWidgetState;
  auditIssuesCount: number;
  auditCriticalCount: number;
  driveConnected: boolean;
  driveMeta: DriveBackupMeta | null;
  settings: WorkspaceSettings;
  pinnedDateState: PinnedTransactionDateState;
  todayDate: string;
  appVersion: string;
  companyName: string;
  operatorName: string;
  onOpenAudit: () => void;
  onOpenSettings: () => void;
  onUnpinDate: () => void;
}

export function DesktopStatusBar({
  isHydrated,
  isLoading,
  syncState,
  auditIssuesCount,
  auditCriticalCount,
  driveConnected,
  driveMeta,
  settings,
  pinnedDateState,
  todayDate,
  appVersion,
  operatorName,
  onOpenAudit,
  onOpenSettings,
  onUnpinDate,
}: DesktopStatusBarProps) {
  const rates = getEffectiveRates(settings);
  const dbReady = isHydrated && !isLoading;
  const isParityOk = auditCriticalCount === 0 && auditIssuesCount === 0;
  const syncHealthy = syncState.isOnline && !syncState.syncError && !syncState.syncingNow;

  const lastDriveLabel = driveMeta?.lastBackupLabel
    ? driveMeta.lastBackupLabel
    : driveMeta?.lastBackupAtIso
    ? String(driveMeta.lastBackupAtIso).slice(11, 16) || 'متصل'
    : driveConnected
    ? 'متصل'
    : 'جاهز';

  return (
    <footer
      className="no-print hidden lg:flex erp-status-bar h-7 px-3.5 text-[11px] items-center justify-between gap-3 select-none shrink-0"
      dir="rtl"
    >
      {/* Right cluster: Local DB, PC <-> Mobile Parity, Google Drive */}
      <div className="flex items-center gap-3 min-w-0">
        <span
          className="inline-flex items-center gap-1.5 whitespace-nowrap"
          title="حالة قاعدة البيانات المحلية الموحدة على القرص"
        >
          <Database className={`w-3 h-3 shrink-0 ${dbReady ? 'text-emerald-400' : 'text-amber-400'}`} />
          <span>قاعدة البيانات المحلية:</span>
          <strong className={dbReady ? 'text-emerald-400' : 'text-amber-300'}>
            {dbReady ? 'متصل ✓' : 'جارٍ التحميل...'}
          </strong>
        </span>

        <span className="opacity-25">|</span>

        <button
          type="button"
          onClick={onOpenAudit}
          className="inline-flex items-center gap-1.5 whitespace-nowrap hover:text-[#E5C158] transition-colors"
          title="انقر لفتح مدقق المطابقة الذاتي والتحقق من الأرصدة (0.00)"
        >
          {syncState.syncingNow ? (
            <RefreshCw className="w-3 h-3 text-[#E5C158] animate-spin shrink-0" />
          ) : isParityOk ? (
            <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
          ) : (
            <ShieldAlert className="w-3 h-3 text-amber-400 shrink-0" />
          )}
          <span>حالة المزامنة (PC ↔ الهاتف):</span>
          <strong
            className={`font-mono-num ${
              syncState.syncingNow
                ? 'text-[#E5C158]'
                : isParityOk
                ? 'text-emerald-400'
                : 'text-amber-300'
            }`}
          >
            {syncState.syncingNow
              ? 'جارٍ المزامنة...'
              : syncState.pendingSyncCount > 0
              ? `معلّق (${syncState.pendingSyncCount})`
              : isParityOk
              ? 'مطابق 0.00 ✓'
              : `ملاحظات (${auditIssuesCount})`}
          </strong>
          {syncHealthy && !syncState.quotaExceeded && (
            <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400/80 hidden 2xl:inline shrink-0" />
          )}
        </button>

        <span className="opacity-25 hidden xl:inline">|</span>

        <button
          type="button"
          onClick={onOpenSettings}
          className="hidden xl:inline-flex items-center gap-1.5 whitespace-nowrap hover:text-[#E5C158] transition-colors"
          title="حالة النسخ الاحتياطي التلقائي في Google Drive (مجلد محاسب AMH)"
        >
          {driveConnected ? (
            <Cloud className="w-3 h-3 text-emerald-400 shrink-0" />
          ) : (
            <HardDrive className="w-3 h-3 text-[#D4AF37] shrink-0" />
          )}
          <span>نسخ جوجل درايف (محاسب AMH):</span>
          <strong className={driveConnected ? 'text-emerald-400 font-mono-num' : 'text-[#E5C158]'}>
            {lastDriveLabel}
          </strong>
        </button>
      </div>

      {/* Left cluster: Live Exchange Rates, Operator, Pinned Date & Version */}
      <div className="flex items-center gap-3 shrink-0 text-[10.5px]">
        <div
          className="hidden xl:inline-flex items-center gap-2.5 px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] font-mono-num"
          dir="ltr"
          title="أسعار الصرف المعتمدة مقابل العملة الأساسية"
        >
          <span className="text-[#E5C158]">
            USD: {Number(rates.USD || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}
          </span>
          <span className="opacity-30">•</span>
          <span className="text-emerald-400">
            SAR: {Number(rates.SAR || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}
          </span>
        </div>

        <span className="hidden 2xl:inline opacity-75">
          المشغّل: <strong className="text-[#E5C158]">{operatorName}</strong>
        </span>

        {pinnedDateState.enabled ? (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-amber-500 text-slate-950 font-extrabold rounded text-[10px]">
            <button
              type="button"
              onClick={onOpenSettings}
              className="hover:underline font-mono-num"
              title="تغيير التاريخ المثبّت من الضبط"
            >
              تاريخ مثبّت: {pinnedDateState.date || todayDate}
            </button>
            <button
              type="button"
              onClick={onUnpinDate}
              className="px-1 bg-slate-900 text-amber-300 rounded hover:bg-slate-800 text-[9px]"
              title="إلغاء تثبيت التاريخ والعودة للتاريخ التلقائي"
            >
              إلغاء
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={onOpenSettings}
            className="hover:text-[#E5C158] font-mono-num transition-colors"
            title="اضغط لتثبيت تاريخ العمليات من الضبط"
            dir="ltr"
          >
            {todayDate}
          </button>
        )}

        <span className="px-1.5 py-px rounded bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#E5C158] font-mono-num font-bold" dir="ltr">
          v{appVersion}
        </span>
      </div>
    </footer>
  );
}
