import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Download,
  ExternalLink,
  HardDrive,
  Laptop,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  CloudRecoveryReport,
  ComputerSyncResult,
  PushLocalToCloudResult,
} from '../hooks/useAmhData';
import { getActiveRelayOriginLabel, isDevRelayOrigin, type RelayPeerSummary } from '../lib/realtimeSyncRelay';
import { isPhoneReadOnlyMode } from '../lib/appMode';
import type {
  BackupUploadProgressState,
  GoogleBackupUploadResult,
} from '../hooks/useDailyBackup';
import { BackupUploadProgressCard } from './BackupUploadProgressCard';
import { FIREBASE_QUOTA_UPGRADE_URL } from '../lib/firebase';
import {
  getDeviceSyncRole,
  isPcPrimaryPlatform,
  type DeviceSyncRole,
  type SyncSafetyTelemetry,
} from '../lib/syncEngine';
import type {
  BackupRestoreMode,
  CloudBackupManifest,
  RestoreWorkspaceStats,
  RuntimePlatform,
} from '../types/amh';
import { SyncDiagnosticSimulatorModal } from './SyncDiagnosticSimulatorModal';

export interface SyncStatusWidgetState {
  isOnline: boolean;
  syncingNow: boolean;
  syncStartedAt?: number | null;
  hasPendingWrites: boolean;
  pendingSyncCount: number;
  realtimeConnected: boolean;
  lastSyncedAt: string;
  lastSyncDurationSec?: number | null;
  lastSyncFailureAt?: string | null;
  lastSyncFailureReason?: string | null;
  syncToast?: {
    id: number;
    kind: 'success' | 'error';
    title: string;
    detail: string;
    at: string;
  } | null;
  syncError: string | null;
  quotaExceeded: boolean;
  deviceRole?: DeviceSyncRole;
  isCloudAuthenticated?: boolean;
  peerSummary?: RelayPeerSummary | null;
  computerSyncResult?: ComputerSyncResult | null;
  localBalanceChecksum?: string;
  safety?: SyncSafetyTelemetry;
}

interface Props {
  syncState: SyncStatusWidgetState;
  userEmail?: string;
  workspaceUid?: string | null;
  currentPlatform?: RuntimePlatform;
  onTriggerSyncNow: () => Promise<void> | void;
  onPushLocalDataNow?: () => Promise<PushLocalToCloudResult>;
  onWipePhoneAndPullFromPc?: () => Promise<{
    ok: boolean;
    counts?: Record<string, number>;
    localBalanceChecksum?: string;
    remoteBalanceChecksum?: string;
    checksumMatched?: boolean;
    error?: string;
  }>;
  onUploadBackupToGoogle?: () => Promise<GoogleBackupUploadResult>;
  backupUploadProgress?: BackupUploadProgressState | null;
  onDismissBackupProgress?: () => void;
  latestPhoneCloudBackup?: CloudBackupManifest | null;
  latestAnyCloudBackup?: CloudBackupManifest | null;
  onRestoreCloudBackup?: (
    manifest: CloudBackupManifest,
    mode?: BackupRestoreMode
  ) => Promise<RestoreWorkspaceStats | null>;
  restoringBackup?: boolean;
  onReconnectCloud?: () => Promise<void> | void;
  onForceFullCloudRecovery?: () => Promise<CloudRecoveryReport>;
  onAdoptOtherLocalData?: () => Promise<{ adoptedCount: number; invoices: number; vouchers: number }>;
  onOpenBackups?: () => void;
  onDismissToast?: () => void;
  onExportEmergencyBackup?: () => void;
  compact?: boolean;
}

function formatElapsedArabic(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} ث`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m} د ${rem} ث`;
}

export function SyncStatusWidget({
  syncState,
  userEmail,
  workspaceUid,
  currentPlatform = 'web',
  onTriggerSyncNow,
  onPushLocalDataNow,
  onWipePhoneAndPullFromPc,
  onUploadBackupToGoogle,
  backupUploadProgress,
  onDismissBackupProgress,
  latestPhoneCloudBackup,
  latestAnyCloudBackup,
  onRestoreCloudBackup,
  restoringBackup = false,
  onReconnectCloud,
  onForceFullCloudRecovery,
  onAdoptOtherLocalData,
  onOpenBackups,
  onDismissToast,
  onExportEmergencyBackup,
  compact = false,
}: Props) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recovering, setRecovering] = useState(false);
  const [pushingPhoneData, setPushingPhoneData] = useState(false);
  const [wipingPhoneCache, setWipingPhoneCache] = useState(false);
  const [confirmWipeModalOpen, setConfirmWipeModalOpen] = useState(false);
  const [uploadingGoogleBackup, setUploadingGoogleBackup] = useState(false);
  const [confirmQuickRestore, setConfirmQuickRestore] = useState(false);
  const [quickRestoring, setQuickRestoring] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [adopting, setAdopting] = useState(false);
  const [recoveryReport, setRecoveryReport] = useState<CloudRecoveryReport | null>(null);
  const [adoptMessage, setAdoptMessage] = useState<string | null>(null);
  const [dismissedBannerId, setDismissedBannerId] = useState<number | null>(null);
  const [syncDoneFlash, setSyncDoneFlash] = useState(false);
  const [relayOriginLabel, setRelayOriginLabel] = useState<string>('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const readOnlyPhone = isPhoneReadOnlyMode();

  const activeOutcome = syncState.computerSyncResult;
  const activeToast = syncState.syncToast;
  const activeBannerId = activeOutcome?.id ?? activeToast?.id ?? null;

  useEffect(() => {
    if (!activeBannerId) return;
    if (activeOutcome?.status === 'failed' || activeToast?.kind === 'error') {
      return;
    }
    const timer = window.setTimeout(() => {
      setDismissedBannerId(activeBannerId);
    }, 14_000);
    return () => window.clearTimeout(timer);
  }, [activeBannerId, activeOutcome?.status, activeToast?.kind]);

  const quickRestoreTarget =
    currentPlatform === 'apk'
      ? latestAnyCloudBackup && latestAnyCloudBackup.platform !== 'apk'
        ? latestAnyCloudBackup
        : latestAnyCloudBackup
      : latestPhoneCloudBackup || latestAnyCloudBackup || null;

  // Live elapsed counter while syncing (stays calm even on long syncs)
  useEffect(() => {
    if (!syncState.syncingNow || !syncState.syncStartedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - (syncState.syncStartedAt || Date.now())) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [syncState.syncingNow, syncState.syncStartedAt]);

  // Close popover on outside click
  useEffect(() => {
    if (!popoverOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [popoverOpen]);

  // Load active sync server origin label on mount and whenever popover opens/syncs so PC/Phone URL mismatches are visible immediately
  useEffect(() => {
    let active = true;
    void getActiveRelayOriginLabel()
      .then((label) => {
        if (active) setRelayOriginLabel(label);
      })
      .catch(() => {
        if (active) setRelayOriginLabel('');
      });
    return () => {
      active = false;
    };
  }, [popoverOpen, syncState.lastSyncedAt]);

  const isQuotaPaused = Boolean(syncState.quotaExceeded);
  const isUnlinkedCloud = syncState.isCloudAuthenticated === false;
  const hasError = Boolean(syncState.syncError) && !isQuotaPaused;
  const isOffline = !syncState.isOnline;
  const resolvedRole: DeviceSyncRole =
    syncState.deviceRole ?? getDeviceSyncRole(currentPlatform);
  const isPcPrimary = resolvedRole === 'pc_primary' || isPcPrimaryPlatform(currentPlatform);
  const peer = syncState.peerSummary;
  const pcOnlineNow = Boolean(peer?.pcOnlineNow);
  const mobileOnlineNow = Boolean(peer?.mobileOnlineNow);
  const showFloatingResult = false;
  const isDevOriginMismatch = isDevRelayOrigin(relayOriginLabel);
  const isChecksumMismatch = Boolean(
    syncState.localBalanceChecksum &&
      peer?.balanceChecksum &&
      syncState.localBalanceChecksum !== peer.balanceChecksum
  );
  const hasDriftWarning = isChecksumMismatch || isDevOriginMismatch;

  const pcOfflineOnMobile = !isPcPrimary && Boolean(peer) && !pcOnlineNow;

  const statusAccentClasses = syncState.syncingNow
    ? 'amh-header-btn border-[#D9B23B]/60 text-amber-700'
    : isUnlinkedCloud
    ? 'amh-header-btn border-amber-400/65 text-amber-700'
    : hasError || isOffline || hasDriftWarning
    ? 'amh-header-btn border-rose-400/60 text-rose-700'
    : syncState.pendingSyncCount > 0 || isQuotaPaused
    ? 'amh-header-btn border-amber-400/60 text-amber-700'
    : pcOfflineOnMobile
    ? 'amh-header-btn border-amber-400/50 text-amber-700'
    : 'amh-header-btn border-emerald-500/40';

  const shortTime = syncState.lastSyncedAt
    ? syncState.lastSyncedAt.slice(11, 16) || syncState.lastSyncedAt
    : '';

  return (
    <>
      <div ref={containerRef} className="relative inline-flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          className={`h-9 ${compact ? 'px-2 sm:px-2.5' : 'px-2.5'} rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap shrink-0 touch-manipulation ${statusAccentClasses}`}
          title={
            isPcPrimary
              ? 'الكمبيوتر هو المرجع الأساسي للمزامنة — اضغط لعرض التفاصيل'
              : 'الهاتف متزامن مع الكمبيوتر الأساسي — اضغط لعرض التفاصيل'
          }
        >
          {syncState.syncingNow ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-600 shrink-0" />
          ) : hasDriftWarning || hasError ? (
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
          ) : isQuotaPaused ? (
            <HardDrive className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : isUnlinkedCloud ? (
            <CloudOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : isOffline ? (
            <CloudOff className="w-3.5 h-3.5 text-rose-600 shrink-0" />
          ) : syncState.pendingSyncCount > 0 ? (
            <CloudUpload className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : isPcPrimary ? (
            <Laptop className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          ) : (
            <Smartphone
              className={`w-3.5 h-3.5 shrink-0 ${
                pcOfflineOnMobile ? 'text-amber-500' : 'text-emerald-500'
              }`}
            />
          )}

          {syncState.syncingNow ? (
            compact ? (
              <span className="font-mono-num">
                <span className="hidden sm:inline">
                  {isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • مزامنة ({formatElapsedArabic(elapsedSec)})
                </span>
                <span className="sm:hidden text-[10px] font-bold">…</span>
              </span>
            ) : (
              <span className="font-mono-num">
                {isPcPrimary ? 'الكمبيوتر (الأساسي)' : 'الهاتف'} • جاري المزامنة ({formatElapsedArabic(elapsedSec)})
              </span>
            )
          ) : hasDriftWarning ? (
            compact ? (
              <span className="inline-flex items-center gap-1 text-rose-600 font-extrabold">
                <span className="hidden sm:inline">
                  {isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • {isDevOriginMismatch ? 'خادم تطويري' : 'عدم تطابق'}
                </span>
                <span
                  className="sm:hidden inline-flex items-center gap-0.5 text-[10px] font-black"
                  aria-label="عدم تطابق الأرصدة أو الخادم"
                >
                  <span className="inline-block w-2 h-2 rounded-full bg-rose-500" />
                  <span>⚠</span>
                </span>
              </span>
            ) : (
              <span className="text-rose-700 font-extrabold">
                {isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} •{' '}
                {isDevOriginMismatch ? 'خادم تطويري (ais-dev)' : 'عدم تطابق الأرصدة ⚠'}
              </span>
            )
          ) : isQuotaPaused ? (
            compact ? (
              <span>
                <span className="hidden sm:inline">
                  {syncState.realtimeConnected ? 'مباشر ⚡' : 'حد السحابة'}
                </span>
                <span
                  className={`sm:hidden inline-block w-2 h-2 rounded-full ${
                    syncState.realtimeConnected ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                  aria-label={syncState.realtimeConnected ? 'مزامنة مباشرة' : 'حفظ محلي'}
                />
              </span>
            ) : (
              <span>
                {isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} •{' '}
                {syncState.realtimeConnected
                  ? !isPcPrimary && peer
                    ? pcOnlineNow
                      ? 'الكمبيوتر متصل ✓'
                      : 'الكمبيوتر مغلق'
                    : 'مزامنة مباشرة ⚡'
                  : 'حفظ محلي'}
              </span>
            )
          ) : isUnlinkedCloud ? (
            compact ? (
              <span className="hidden sm:inline">ربط السحابة</span>
            ) : (
              <span>وضع محلي (ربط السحابة)</span>
            )
          ) : hasError ? (
            compact ? (
              <span>
                <span className="hidden sm:inline">{isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • تعذر</span>
                <span className="sm:hidden inline-block w-2 h-2 rounded-full bg-rose-500" aria-label="تعذر المزامنة" />
              </span>
            ) : (
              <span>{isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • تعذر</span>
            )
          ) : isOffline ? (
            compact ? (
              <span>
                <span className="hidden sm:inline">{isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • غير متصل</span>
                <span className="sm:hidden inline-block w-2 h-2 rounded-full bg-rose-500" aria-label="غير متصل" />
              </span>
            ) : (
              <span>{isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • غير متصل</span>
            )
          ) : syncState.pendingSyncCount > 0 ? (
            compact ? (
              <span className="font-mono-num">
                <span className="hidden sm:inline">{isPcPrimary ? 'الكمبيوتر' : 'الهاتف'} • معلق </span>
                <span className="text-amber-600 font-extrabold">({syncState.pendingSyncCount})</span>
              </span>
            ) : (
              <span className="font-mono-num">
                {isPcPrimary ? 'الكمبيوتر (الأساسي)' : 'الهاتف'} • معلق ({syncState.pendingSyncCount})
              </span>
            )
          ) : compact ? (
            <span className="inline-flex items-center gap-1">
              <span
                className={`sm:hidden inline-block w-2 h-2 rounded-full shrink-0 ${
                  !isPcPrimary && peer && !pcOnlineNow ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                aria-label="حالة الاتصال"
              />
              <span
                className={`hidden sm:inline font-extrabold ${
                  pcOfflineOnMobile
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {isPcPrimary
                  ? 'الكمبيوتر • متزامن'
                  : peer
                  ? pcOnlineNow
                    ? 'الكمبيوتر متصل ✓'
                    : 'الكمبيوتر مغلق'
                  : 'الهاتف • متزامن'}
              </span>
            </span>
          ) : (
            <span className="font-mono-num inline-flex items-center gap-1">
              <span
                className={`font-extrabold ${
                  pcOfflineOnMobile
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {isPcPrimary
                  ? peer
                    ? mobileOnlineNow
                      ? 'الكمبيوتر (الأساسي) • الهاتف متصل ✓'
                      : 'الكمبيوتر (الأساسي) • متزامن'
                    : 'متصل بالسحابة رأساً • الكمبيوتر (الأساسي) • متزامن'
                  : peer
                  ? pcOnlineNow
                    ? 'الهاتف • الكمبيوتر متصل ✓'
                    : 'الهاتف • الكمبيوتر مغلق (خادم مباشر)'
                  : 'الهاتف • متزامن مع الكمبيوتر'}
              </span>
              {shortTime ? <span className="opacity-70 hidden 2xl:inline">· {shortTime}</span> : null}
            </span>
          )}
        </button>

        {!isUnlinkedCloud && (
          <button
            type="button"
            disabled={syncState.syncingNow || isOffline}
            onClick={() => {
              setPushFeedback(null);
              setDismissedBannerId(null);
              setSyncDoneFlash(false);
              void Promise.resolve(onTriggerSyncNow()).finally(() => {
                setSyncDoneFlash(true);
                window.setTimeout(() => setSyncDoneFlash(false), 2600);
              });
            }}
            className={`h-9 ${compact ? 'px-2.5 gap-1' : 'px-2.5 gap-1.5'} rounded-lg border text-[11px] font-bold inline-flex items-center justify-center whitespace-nowrap shrink-0 disabled:opacity-50 touch-manipulation ${
              syncDoneFlash && !syncState.syncingNow
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700'
                : 'amh-header-btn'
            }`}
            title="مزامنة فورية بين الهاتف والكمبيوتر (دفع وسحب مباشر)"
            aria-label="مزامنة الهاتف والكمبيوتر"
          >
            {syncDoneFlash && !syncState.syncingNow ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : (
              <RefreshCw className={`w-3.5 h-3.5 text-[#D9B23B] shrink-0 ${syncState.syncingNow ? 'animate-spin' : ''}`} />
            )}
            <span className={compact ? 'hidden sm:inline' : 'hidden xl:inline'}>
              {syncState.syncingNow
                ? 'جارٍ المزامنة...'
                : syncDoneFlash
                ? 'تمت المزامنة ✓'
                : 'مزامنة الهاتف ↔ الكمبيوتر'}
            </span>
          </button>
        )}

        {/* Explicit Sync Result Toast Banner — shows immediately after clicking Sync without opening popover */}
        {showFloatingResult && (
          <div
            className={`amh-popover-enter absolute left-0 top-full mt-2 w-80 sm:w-88 max-w-[92vw] rounded-xl border shadow-2xl z-40 p-3 text-xs text-right ${
              activeOutcome?.status === 'failed' || activeToast?.kind === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-950'
                : activeOutcome?.status === 'queued_for_pc'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-emerald-50 border-emerald-300 text-emerald-950'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {activeOutcome?.status === 'failed' || activeToast?.kind === 'error' ? (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                ) : activeOutcome?.status === 'queued_for_pc' ? (
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="font-display font-extrabold leading-snug">
                    {activeOutcome?.title || activeToast?.title}
                  </div>
                  <div className="text-[11px] opacity-90 leading-relaxed">
                    {activeOutcome?.detail || activeToast?.detail}
                  </div>
                  {(activeOutcome?.at || activeToast?.at) && (
                    <div className="text-[10px] font-mono-num opacity-70" dir="ltr">
                      {activeOutcome?.at || activeToast?.at}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (activeBannerId) setDismissedBannerId(activeBannerId);
                  onDismissToast?.();
                }}
                className="p-1 rounded-lg hover:bg-black/10 shrink-0"
                aria-label="إغلاق"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Detailed Sync Status Popover — shown ONLY when clicking the Sync button */}
        {popoverOpen && (
          <div className="amh-popover-enter amh-card absolute left-0 top-full mt-2 w-84 sm:w-96 max-w-[94vw] max-h-[82dvh] overflow-y-auto rounded-2xl border shadow-2xl z-50 p-3.5 text-xs space-y-3 text-right">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <span className="font-display font-bold text-sm text-slate-900">
                حالة السحابة والمزامنة الثنائية
              </span>
              <button
                type="button"
                onClick={() => setPopoverOpen(false)}
                className="p-1.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                <span className="text-slate-500 font-semibold inline-flex items-center gap-1 shrink-0">
                  {isPcPrimary ? (
                    <Laptop className="w-3.5 h-3.5 text-amber-600" />
                  ) : (
                    <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  دور الجهاز
                </span>
                <span className="font-bold text-slate-900">
                  {isPcPrimary
                    ? 'الكمبيوتر (الأساسي — المرجع الرئيسي)'
                    : 'الهاتف (متزامن مع الكمبيوتر الأساسي)'}
                </span>
              </div>

              {userEmail && (
                <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                  <span className="text-slate-500 font-semibold inline-flex items-center gap-1 shrink-0">
                    <UserCheck className="w-3.5 h-3.5 text-sky-600" />
                    حساب جوجل
                  </span>
                  <span className="font-mono-num font-bold text-slate-900 truncate" dir="ltr">
                    {userEmail}
                  </span>
                </div>
              )}

              {relayOriginLabel && (
                <div
                  className={`rounded-lg px-2.5 py-2 space-y-1 border ${
                    isDevRelayOrigin(relayOriginLabel)
                      ? 'bg-rose-50 border-rose-300 text-rose-950'
                      : 'bg-slate-50 border-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-semibold inline-flex items-center gap-1 shrink-0 ${
                        isDevRelayOrigin(relayOriginLabel) ? 'text-rose-800' : 'text-slate-500'
                      }`}
                    >
                      <Cloud
                        className={`w-3.5 h-3.5 ${
                          isDevRelayOrigin(relayOriginLabel) ? 'text-rose-600' : 'text-indigo-600'
                        }`}
                      />
                      خادم المزامنة
                    </span>
                    <span
                      className={`font-mono-num font-bold text-[10px] truncate max-w-[180px] ${
                        isDevRelayOrigin(relayOriginLabel) ? 'text-rose-900' : 'text-indigo-900'
                      }`}
                      dir="ltr"
                      title={relayOriginLabel}
                    >
                      {relayOriginLabel}
                    </span>
                  </div>
                  {isDevRelayOrigin(relayOriginLabel) && (
                    <div className="text-[10px] font-bold text-rose-800 flex items-center gap-1 leading-snug">
                      <AlertTriangle className="w-3 h-3 shrink-0 text-rose-600" />
                      <span>
                        تحذير: الخادم الحالي تطويري (ais-dev) — استخدم الرابط الدائم الموحد (ais-pre) لتطابق الكمبيوتر والهاتف.
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                <span className="text-slate-500 font-semibold">الحالة الحالية</span>
                <span
                  className={`font-bold ${
                    syncState.syncingNow
                      ? 'text-[#D9B23B]'
                      : isQuotaPaused || isUnlinkedCloud
                      ? 'text-amber-700'
                      : hasError
                      ? 'text-rose-700'
                      : isOffline
                      ? 'text-rose-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {syncState.syncingNow
                    ? `جارٍ التحديث منذ ${formatElapsedArabic(elapsedSec)}`
                    : isQuotaPaused
                    ? 'Firestore متوقف مؤقتاً — المزامنة المباشرة عبر الخادم تعمل بشكل طبيعي'
                    : isUnlinkedCloud
                    ? 'وضع محلي مؤقت — اربط السحابة لرفع البيانات'
                    : hasError
                    ? 'تعذر الاتصال بالسحابة'
                    : isOffline
                    ? 'غير متصل — يلزم الإنترنت للمزامنة'
                    : 'متصل بالخادم والسحابة مباشرة'}
                </span>
              </div>

              {peer && (
                <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                  <span className="text-slate-500 font-semibold inline-flex items-center gap-1 shrink-0">
                    {isPcPrimary ? (
                      <Smartphone className="w-3.5 h-3.5 text-sky-600" />
                    ) : (
                      <Laptop className="w-3.5 h-3.5 text-sky-600" />
                    )}
                    {isPcPrimary ? 'حالة الهاتف' : 'حالة الكمبيوتر'}
                  </span>
                  <span
                    className={`font-bold ${
                      isPcPrimary
                        ? mobileOnlineNow
                          ? 'text-emerald-700'
                          : 'text-slate-600'
                        : pcOnlineNow
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {isPcPrimary
                      ? mobileOnlineNow
                        ? `${peer.mobileDeviceName || 'الهاتف'} متصل الآن ✓`
                        : 'الهاتف غير متصل حالياً'
                      : pcOnlineNow
                      ? `${peer.pcDeviceName || 'الكمبيوتر'} متصل ومفتوح الآن ✓`
                      : 'الكمبيوتر غير مفتوح حالياً'}
                  </span>
                </div>
              )}

              {peer?.collectionCounts && (
                <div className="bg-sky-50/80 border border-sky-200 rounded-lg px-2.5 py-2 text-[10px] text-sky-950 space-y-1">
                  <div className="flex items-center justify-between font-bold">
                    <span>البيانات الجاهزة على خادم المزامنة (Relay)</span>
                    <span className="font-mono-num text-[9px] text-sky-700">
                      rev #{peer.rev ?? peer.latestSeq}
                    </span>
                  </div>
                  {(syncState.localBalanceChecksum || peer.balanceChecksum) && (
                    <div className="flex items-center justify-between text-[9px] pt-0.5 border-t border-sky-200/70">
                      <span className="text-sky-800">بصمة مطابقة الأرصدة:</span>
                      {syncState.localBalanceChecksum && peer.balanceChecksum ? (
                        syncState.localBalanceChecksum === peer.balanceChecksum ? (
                          <span className="font-bold text-emerald-700 font-mono-num">
                            مطابق 0.00 ✓ ({syncState.localBalanceChecksum.slice(3, 11)})
                          </span>
                        ) : (
                          <span className="font-bold text-rose-700 font-mono-num">
                            عدم تطابق ({syncState.localBalanceChecksum.slice(3, 11)} ≠ {peer.balanceChecksum.slice(3, 11)})
                          </span>
                        )
                      ) : (
                        <span className="font-mono-num text-sky-700">
                          {(syncState.localBalanceChecksum || peer.balanceChecksum || '').slice(3, 11)}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-1 font-mono-num text-[10px]">
                    <span>فواتير: <strong>{peer.collectionCounts.invoices ?? 0}</strong></span>
                    <span>سندات: <strong>{peer.collectionCounts.vouchers ?? 0}</strong></span>
                    <span>أطراف: <strong>{peer.collectionCounts.parties ?? 0}</strong></span>
                    <span>أصناف: <strong>{peer.collectionCounts.products ?? 0}</strong></span>
                    <span>حسابات: <strong>{peer.collectionCounts.accounts ?? 0}</strong></span>
                    <span>صيانة: <strong>{peer.collectionCounts.repairs ?? 0}</strong></span>
                  </div>
                </div>
              )}

              {hasDriftWarning && (
                <div className="bg-rose-50 border border-rose-300 rounded-lg p-2.5 space-y-2 text-[11px] text-rose-950">
                  <div className="font-bold flex items-center gap-1.5 text-rose-900">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span>
                      {isDevOriginMismatch
                        ? 'تنبيه: الاتصال يشير إلى خادم تطويري (ais-dev)'
                        : 'تنبيه: يوجد فرق في بصمة الأرصدة بين الجهاز والخادم'}
                    </span>
                  </div>
                  <p className="text-[10.5px] leading-relaxed text-rose-900">
                    {isDevOriginMismatch
                      ? 'الرابط الحالي تطويري مؤقت؛ تأكد من فتح النسخة المنشورة الموحدة (ais-pre) على الكمبيوتر والهاتف لتتطابق البيانات لحظياً.'
                      : !isPcPrimary
                      ? `بيانات الهاتف الحالية (${syncState.localBalanceChecksum?.slice(3, 11) || '—'}) لا تطابق نسخة الكمبيوتر (${peer?.balanceChecksum?.slice(3, 11) || '—'}). اضغط الزر أدناه لتحديث ومطابقة الأرصدة بالكامل من الكمبيوتر.`
                      : 'بصمة الخادم تختلف عن أرصدة الكمبيوتر الحالية — اضغط لدفع نسخة الكمبيوتر المحدّثة للخادم والهاتف الآن.'}
                  </p>
                  {!isPcPrimary && onWipePhoneAndPullFromPc && (
                    <button
                      type="button"
                      disabled={syncState.syncingNow || wipingPhoneCache}
                      onClick={() => {
                        setPushFeedback(null);
                        setConfirmWipeModalOpen(true);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-md bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold text-[10.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${wipingPhoneCache ? 'animate-spin' : ''}`} />
                      <span>تحديث ومطابقة من الكمبيوتر الآن</span>
                    </button>
                  )}
                  {isPcPrimary && onPushLocalDataNow && (
                    <button
                      type="button"
                      disabled={syncState.syncingNow || pushingPhoneData}
                      onClick={async () => {
                        setPushingPhoneData(true);
                        setPushFeedback(null);
                        try {
                          const res = await onPushLocalDataNow();
                          setPushFeedback(
                            res.error
                              ? { kind: 'error', text: res.error }
                              : {
                                  kind: 'success',
                                  text: 'تمت مطابقة ودفع نسخة الكمبيوتر المحدّثة إلى الخادم والهاتف ✓',
                                }
                          );
                        } finally {
                          setPushingPhoneData(false);
                        }
                      }}
                      className="w-full py-1.5 px-2.5 rounded-md bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold text-[10.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <CloudUpload className={`w-3.5 h-3.5 ${pushingPhoneData ? 'animate-bounce' : ''}`} />
                      <span>
                        {pushingPhoneData
                          ? 'جارٍ دفع ومطابقة البيانات...'
                          : 'دفع ومطابقة البيانات للخادم والهاتف الآن'}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {activeOutcome && (
                <div
                  className={`rounded-lg border px-2.5 py-2 text-[11px] space-y-0.5 ${
                    activeOutcome.status === 'failed'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : activeOutcome.status === 'queued_for_pc'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div className="font-bold">{activeOutcome.title}</div>
                  <div className="opacity-90 leading-relaxed">{activeOutcome.detail}</div>
                </div>
              )}

              {isUnlinkedCloud && (
                <div className="bg-amber-50 border border-amber-300 rounded-lg p-2.5 space-y-2 text-[11px] text-amber-950">
                  <div className="font-bold flex items-center gap-1.5 text-amber-900">
                    <CloudOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>جلسة السحابة بحاجة لتفعيل على هذا الجهاز</span>
                  </div>
                  <p className="leading-relaxed text-amber-900">
                    تستطيع العمل محلياً بحرية، ولكن لرفع بيانات الهاتف إلى الكمبيوتر أو استلام تحديثات الكمبيوتر يجب ربط حساب Google السحابي أولاً.
                  </p>
                  {onReconnectCloud && (
                    <button
                      type="button"
                      disabled={reconnecting || !syncState.isOnline}
                      onClick={() => {
                        setReconnecting(true);
                        void Promise.resolve(onReconnectCloud()).finally(() =>
                          setReconnecting(false)
                        );
                      }}
                      className="w-full py-1.5 px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${reconnecting ? 'animate-spin' : ''}`} />
                      <span>{reconnecting ? 'جارٍ ربط حساب Google...' : 'ربط السحابة بحساب Google الآن'}</span>
                    </button>
                  )}
                </div>
              )}

              {isQuotaPaused && (
                <div className="bg-amber-50 border border-amber-300 rounded-lg p-2.5 space-y-1.5 text-[11px] text-amber-950">
                  <div className="font-bold flex items-center gap-1.5 text-amber-900">
                    <HardDrive className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>Firestore متوقف مؤقتاً — المزامنة المباشرة عبر الخادم تعمل بشكل طبيعي</span>
                  </div>
                  <p className="leading-relaxed text-amber-900">
                    تم تجاوز الحصة اليومية المجانية لـ Firestore، لكن المزامنة المباشرة بين الكمبيوتر والهاتف عبر الخادم (Relay) والنسخ الاحتياطي الساعي إلى Google Drive يعملان بشكل طبيعي بالكامل بدون أي توقف. جميع عملياتك محفوظة محلياً بأمان (IndexedDB).
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <a
                      href={FIREBASE_QUOTA_UPGRADE_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-700 hover:bg-amber-800 text-white font-bold text-[10px]"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>ترقية قاعدة البيانات في Firebase Console</span>
                    </a>
                    <a
                      href="https://firebase.google.com/pricing#cloud-firestore"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-amber-900 underline font-semibold text-[10px]"
                    >
                      <span>حدود الباقة المجانية</span>
                    </a>
                  </div>
                </div>
              )}

              {syncState.syncingNow && (
                <div className="bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-2 text-[11px] text-sky-900 leading-relaxed">
                  المزامنة السحابية قيد التنفيذ حالياً — لا تغلق الصفحة إذا كانت هناك بيانات كبيرة، ومن الطبيعي أن تستغرق بعض الوقت حسب سرعة الإنترنت.
                </div>
              )}

              <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                <span className="text-slate-500 font-semibold inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  آخر مزامنة ناجحة
                </span>
                <span className="font-mono-num font-bold text-slate-900">
                  {syncState.lastSyncedAt || 'لم تتم بعد'}
                </span>
              </div>

              {syncState.lastSyncDurationSec !== null &&
                syncState.lastSyncDurationSec !== undefined && (
                  <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                    <span className="text-slate-500 font-semibold inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      مدة آخر مزامنة
                    </span>
                    <span className="font-mono-num font-bold text-slate-800">
                      {formatElapsedArabic(syncState.lastSyncDurationSec)}
                    </span>
                  </div>
                )}

              <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-2">
                <span className="text-slate-500 font-semibold">عمليات بانتظار الرفع</span>
                <span className="font-mono-num font-bold text-slate-900">
                  {syncState.pendingSyncCount}
                </span>
              </div>

              {syncState.safety && (
                <div className="bg-emerald-50/75 border border-emerald-200 rounded-lg p-2.5 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2 font-bold text-emerald-950">
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      درع المزامنة الذكية والآمنة
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                      {syncState.safety.accountVerified ? 'حساب موثّق ✓' : 'وضع محلي'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-emerald-900">
                    <span>
                      منع المسح المفاجئ:{' '}
                      <strong>{syncState.safety.antiWipeGuardActive ? 'مفعّل' : 'متوقف'}</strong>
                    </span>
                    <span>
                      حماية الأحدث زمنياً:{' '}
                      <strong>{syncState.safety.timestampGuardActive ? 'مفعّل' : 'متوقف'}</strong>
                    </span>
                  </div>
                  {syncState.safety.lastSyncSummary && (
                    <div className="text-[10px] font-mono-num text-slate-700">
                      {syncState.safety.lastSyncSummary}
                    </div>
                  )}
                  {(syncState.safety.protectedDocsCount > 0 ||
                    syncState.safety.antiWipeBlockedCount > 0 ||
                    syncState.safety.lastGuardNotice) && (
                    <div className="text-[10px] font-bold text-amber-900 bg-amber-100/70 rounded px-2 py-1">
                      {syncState.safety.lastGuardNotice ||
                        `تمت حماية ${syncState.safety.protectedDocsCount} سجل ومنع ${syncState.safety.antiWipeBlockedCount} مسح غير متوقع`}
                    </div>
                  )}
                  {syncState.syncingNow && elapsedSec >= 12 && (
                    <button
                      type="button"
                      onClick={() => void onTriggerSyncNow()}
                      className="w-full py-1.5 px-2 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold"
                    >
                      تجاوزت المزامنة {elapsedSec} ث — اضغط لفك التعليق وإعادة المحاولة
                    </button>
                  )}
                  {syncState.safety.ledgerStats && (
                    <div className="bg-white/85 border border-emerald-200/80 rounded px-2 py-1.5 space-y-1 text-[10px] text-slate-700">
                      <div className="flex items-center justify-between font-bold text-slate-900">
                        <span>
                          مقارنة الجهاز ↔ السحابة
                          {syncState.safety.ledgerStats.appVersion && (
                            <span className="mr-1 font-mono-num text-[9px] text-emerald-700">
                              (v{syncState.safety.ledgerStats.appVersion})
                            </span>
                          )}
                        </span>
                        <span className="font-mono-num text-[9px] text-slate-500">
                          {syncState.safety.ledgerStats.lastCheckedAt?.slice(11, 19) || ''}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono-num">
                        <span>
                          الحسابات: <strong>{syncState.safety.ledgerStats.localAccounts}</strong>
                          {syncState.safety.ledgerStats.cloudAccounts !== undefined &&
                            ` / ${syncState.safety.ledgerStats.cloudAccounts}`}
                        </span>
                        <span>
                          الأطراف: <strong>{syncState.safety.ledgerStats.localParties}</strong>
                          {syncState.safety.ledgerStats.cloudParties !== undefined &&
                            ` / ${syncState.safety.ledgerStats.cloudParties}`}
                        </span>
                        <span>
                          الفواتير: <strong>{syncState.safety.ledgerStats.localInvoices}</strong>
                          {syncState.safety.ledgerStats.cloudInvoices !== undefined &&
                            ` / ${syncState.safety.ledgerStats.cloudInvoices}`}
                        </span>
                        <span>
                          السندات: <strong>{syncState.safety.ledgerStats.localVouchers}</strong>
                          {syncState.safety.ledgerStats.cloudVouchers !== undefined &&
                            ` / ${syncState.safety.ledgerStats.cloudVouchers}`}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-1 text-[9.5px] text-slate-600 pt-0.5 border-t border-slate-100">
                        <span>
                          آخر فاتورة:{' '}
                          <strong className="font-mono-num text-slate-800">
                            {syncState.safety.ledgerStats.latestInvoiceNo}
                          </strong>
                        </span>
                        <span>
                          آخر سند:{' '}
                          <strong className="font-mono-num text-slate-800">
                            {syncState.safety.ledgerStats.latestVoucherNo}
                          </strong>
                        </span>
                      </div>
                      {syncState.safety.ledgerStats.missingInLocalParties &&
                        syncState.safety.ledgerStats.missingInLocalParties.length > 0 && (
                          <div className="text-[9.5px] text-sky-900 bg-sky-50 border border-sky-200 rounded px-1.5 py-1 leading-relaxed">
                            <strong>عملاء تم جلبهم من السحابة:</strong>{' '}
                            {syncState.safety.ledgerStats.missingInLocalParties.join('، ')}
                          </div>
                        )}
                      {syncState.safety.ledgerStats.extraLocalParties &&
                        syncState.safety.ledgerStats.extraLocalParties.length > 0 && (
                          <div className="text-[9.5px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-1 leading-relaxed">
                            <strong>محليون غير موجودين بالسحابة:</strong>{' '}
                            {syncState.safety.ledgerStats.extraLocalParties.join('، ')}
                          </div>
                        )}
                      {syncState.safety.ledgerStats.exchangeRateMismatch && (
                        <div className="text-[9.5px] text-rose-800 bg-rose-50 border border-rose-200 rounded px-1.5 py-1">
                          {syncState.safety.ledgerStats.exchangeRateMismatch}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(syncState.lastSyncFailureAt || hasError || (syncState.safety?.pendingFailures?.length ?? 0) > 0) &&
                !isQuotaPaused && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-rose-900">
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      آخر فشل في المزامنة
                    </span>
                    {syncState.lastSyncFailureAt && (
                      <span className="font-mono-num">{syncState.lastSyncFailureAt}</span>
                    )}
                  </div>
                  {(syncState.syncError || syncState.lastSyncFailureReason) && (
                    <p className="text-[11px] text-rose-800 leading-relaxed">
                      {syncState.syncError || syncState.lastSyncFailureReason}
                    </p>
                  )}
                  {syncState.safety?.pendingFailures && syncState.safety.pendingFailures.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-rose-200/80 max-h-36 overflow-y-auto">
                      {syncState.safety.pendingFailures.slice(0, 10).map((item) => (
                        <div
                          key={item.path}
                          className="text-[10px] bg-white/80 rounded px-2 py-1 border border-rose-100"
                        >
                          <div className="font-bold text-rose-950">{item.label}</div>
                          <div className="text-rose-700">{item.reason}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {!isPcPrimary && !hasDriftWarning && onWipePhoneAndPullFromPc && (
                    <button
                      type="button"
                      disabled={syncState.syncingNow || wipingPhoneCache}
                      onClick={() => {
                        setPushFeedback(null);
                        setConfirmWipeModalOpen(true);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-md bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold text-[10.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${wipingPhoneCache ? 'animate-spin' : ''}`} />
                      <span>تحديث ومطابقة من الكمبيوتر الآن</span>
                    </button>
                  )}
                </div>
              )}
              {syncState.syncToast && (
                <div
                  className={`rounded-lg border px-2.5 py-2 text-[11px] flex items-start justify-between gap-2 ${
                    syncState.syncToast.kind === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold">{syncState.syncToast.title}</div>
                    <div className="opacity-90 leading-relaxed">{syncState.syncToast.detail}</div>
                  </div>
                  {onDismissToast && (
                    <button
                      type="button"
                      onClick={onDismissToast}
                      className="p-0.5 rounded hover:bg-black/10 shrink-0"
                      aria-label="إغلاق"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

              {/* Deep Cloud Recovery Results */}
              {recoveryReport && (
                <div
                  className={`rounded-lg border p-2.5 space-y-2 text-[11px] ${
                    recoveryReport.error
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  }`}
                >
                  {recoveryReport.error ? (
                    <div className="font-bold">{recoveryReport.error}</div>
                  ) : (
                    <>
                      <div className="font-bold flex items-center justify-between gap-2">
                        <span>نتيجة الفحص والاستعادة السحابية</span>
                        <span className="font-mono-num text-[10px] opacity-80">
                          {recoveryReport.ranAt.slice(11, 19)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <div className="bg-white/80 rounded px-2 py-1 border border-emerald-200/70">
                          <div className="text-slate-500">الفواتير بالسحابة</div>
                          <div className="font-mono-num font-bold text-slate-900">
                            {recoveryReport.cloudInvoicesCount}
                            {recoveryReport.latestInvoiceNo
                              ? ` (آخرها ${recoveryReport.latestInvoiceNo})`
                              : ''}
                          </div>
                        </div>
                        <div className="bg-white/80 rounded px-2 py-1 border border-emerald-200/70">
                          <div className="text-slate-500">السندات بالسحابة</div>
                          <div className="font-mono-num font-bold text-slate-900">
                            {recoveryReport.cloudVouchersCount}
                            {recoveryReport.latestVoucherNo
                              ? ` (آخرها ${recoveryReport.latestVoucherNo})`
                              : ''}
                          </div>
                        </div>
                      </div>
                      {(recoveryReport.recoveredFromCacheCount > 0 ||
                        recoveryReport.pushedPendingCount > 0) && (
                        <div className="bg-emerald-100/80 rounded px-2 py-1 font-bold text-emerald-900">
                          تم إنقاذ {recoveryReport.recoveredFromCacheCount} سجل من الذاكرة المحلية ورفع{' '}
                          {recoveryReport.pushedPendingCount} سجل إلى السحابة ✓
                        </div>
                      )}
                      {recoveryReport.otherLocalOwnerDocsCount > 0 && (
                        <div className="bg-amber-50 border border-amber-300 rounded-md p-2 space-y-1.5 text-amber-950">
                          <div className="font-bold flex items-center gap-1">
                            <HardDrive className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            <span>
                              تم العثور على {recoveryReport.otherLocalOwnerInvoices} فاتورة و{' '}
                              {recoveryReport.otherLocalOwnerVouchers} سند محفوظة محلياً تحت حساب آخر في هذا المتصفح!
                            </span>
                          </div>
                          {onAdoptOtherLocalData && (
                            <button
                              type="button"
                              disabled={adopting}
                              onClick={async () => {
                                setAdopting(true);
                                setAdoptMessage(null);
                                try {
                                  const res = await onAdoptOtherLocalData();
                                  setAdoptMessage(
                                    `تم استرجاع ودمج ${res.invoices} فاتورة و ${res.vouchers} سند في حسابك ورفعها للسحابة ✓`
                                  );
                                  if (onForceFullCloudRecovery) {
                                    const refreshed = await onForceFullCloudRecovery();
                                    setRecoveryReport(refreshed);
                                  }
                                } finally {
                                  setAdopting(false);
                                }
                              }}
                              className="w-full py-1.5 px-2 rounded bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold"
                            >
                              {adopting
                                ? 'جارٍ الاسترجاع والدمج...'
                                : 'استرجاع ودمج هذه الفواتير والسندات الآن'}
                            </button>
                          )}
                        </div>
                      )}
                      {(recoveryReport.bestCloudBackup?.hasMoreThanLive ||
                        recoveryReport.bestLocalBackup?.hasMoreThanLive) && (
                        <div className="bg-sky-50 border border-sky-300 rounded-md p-2 space-y-1.5 text-sky-950">
                          <div className="font-bold">
                            توجد نسخة احتياطية تحتوي على عدد أكبر من الفواتير/السندات!
                          </div>
                          {recoveryReport.bestCloudBackup?.hasMoreThanLive && (
                            <div>
                              نسخة حساب جوجل ({recoveryReport.bestCloudBackup.backupDate}):{' '}
                              <span className="font-mono-num font-bold">
                                {recoveryReport.bestCloudBackup.invoicesCount} فاتورة ·{' '}
                                {recoveryReport.bestCloudBackup.vouchersCount} سند
                              </span>
                            </div>
                          )}
                          {recoveryReport.bestLocalBackup?.hasMoreThanLive && (
                            <div>
                              نسخة الجهاز المحلية ({recoveryReport.bestLocalBackup.backupDate}):{' '}
                              <span className="font-mono-num font-bold">
                                {recoveryReport.bestLocalBackup.invoicesCount} فاتورة ·{' '}
                                {recoveryReport.bestLocalBackup.vouchersCount} سند
                              </span>
                            </div>
                          )}
                          {onOpenBackups && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenBackups();
                                setPopoverOpen(false);
                              }}
                              className="w-full py-1.5 px-2 rounded bg-sky-700 hover:bg-sky-800 text-white font-bold"
                            >
                              فتح النسخ الاحتياطية للاستعادة الفورية
                            </button>
                          )}
                        </div>
                      )}
                      {adoptMessage && (
                        <div className="bg-emerald-100 rounded px-2 py-1 font-bold text-emerald-900">
                          {adoptMessage}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {(syncState.pendingSyncCount > 0 || hasError || isOffline) && (
                <div className="bg-amber-50 border border-amber-300 rounded-lg p-2.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-950">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      {syncState.pendingSyncCount > 0
                        ? `حماية التعديلات: لديك ${syncState.pendingSyncCount} تعديل محفوظ محلياً بانتظار الرفع السحابي`
                        : 'تنبيه: الاتصال السحابي متوقف أو غير مكتمل'}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    النظام يحمي تعديلاتك تلقائياً ويحذر عند إغلاق الصفحة قبل اكتمال الرفع. يمكنك أيضاً تنزيل نسخة طوارئ فورية للاحتياط.
                  </p>
                  {onExportEmergencyBackup && (
                    <button
                      type="button"
                      onClick={() => {
                        onExportEmergencyBackup();
                        setPopoverOpen(false);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] inline-flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>حفظ ملف طوارئ فوري (.amh-backup.json)</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              {pushFeedback && (
                <div
                  className={`rounded-lg border px-2.5 py-2 text-[11px] font-semibold ${
                    pushFeedback.kind === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  {pushFeedback.text}
                </div>
              )}

              {/* Dedicated Google Account Backup Upload (PC only) & Deduplicated Restore */}
              {((!readOnlyPhone && onUploadBackupToGoogle) || (quickRestoreTarget && onRestoreCloudBackup)) && (
                <div className="bg-sky-50/75 border border-sky-200 rounded-lg p-2.5 space-y-2 text-[11px]">
                  <div className="font-bold text-sky-950 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      {currentPlatform === 'apk' ? (
                        <Smartphone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      ) : (
                        <Laptop className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                      )}
                      <span>نسخ حساب جوجل بين الهاتف والكمبيوتر</span>
                    </span>
                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded">
                      بدون تكرار
                    </span>
                  </div>

                  {!readOnlyPhone && onUploadBackupToGoogle && (
                    <button
                      type="button"
                      disabled={
                        syncState.syncingNow ||
                        recovering ||
                        pushingPhoneData ||
                        uploadingGoogleBackup ||
                        quickRestoring ||
                        restoringBackup
                      }
                      onClick={async () => {
                        setUploadingGoogleBackup(true);
                        setPushFeedback(null);
                        try {
                          const res = await onUploadBackupToGoogle();
                          if (res.ok) {
                            setPushFeedback({
                              kind: 'success',
                              text: `تم رفع النسخة إلى حساب جوجل (${res.totalRecords ?? 0} سجل) — استعدها الآن من الكمبيوتر بدون أي تكرار ✓`,
                            });
                          } else {
                            setPushFeedback({
                              kind: 'error',
                              text: res.error || 'تعذر رفع النسخة إلى حساب جوجل.',
                            });
                          }
                        } finally {
                          setUploadingGoogleBackup(false);
                        }
                      }}
                      className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <CloudUpload className={`w-3.5 h-3.5 ${uploadingGoogleBackup ? 'animate-bounce' : ''}`} />
                      <span>
                        {uploadingGoogleBackup
                          ? 'جارٍ رفع النسخة لحساب جوجل...'
                          : currentPlatform === 'apk'
                          ? 'رفع نسخة الهاتف إلى حساب جوجل الآن'
                          : 'رفع نسخة كاملة إلى حساب جوجل الآن'}
                      </span>
                    </button>
                  )}

                  {backupUploadProgress && (
                    <BackupUploadProgressCard
                      progress={backupUploadProgress}
                      compact
                      onDismiss={onDismissBackupProgress}
                    />
                  )}

                  {quickRestoreTarget && onRestoreCloudBackup && (
                    <div className="bg-white border border-sky-200 rounded-md p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-1 text-[10px] text-slate-700">
                        <span className="font-bold text-slate-900">
                          {quickRestoreTarget.platform === 'apk'
                            ? '📱 نسخة مرفوعة من الهاتف:'
                            : '☁️ أحدث نسخة في حساب جوجل:'}
                        </span>
                        <span className="font-mono-num font-bold text-sky-900" dir="ltr">
                          {quickRestoreTarget.backupDate} {quickRestoreTarget.backupTime}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-600 font-mono-num">
                        {quickRestoreTarget.counts?.invoices ?? 0} فاتورة ·{' '}
                        {quickRestoreTarget.counts?.vouchers ?? 0} سند ·{' '}
                        {quickRestoreTarget.totalRecords} إجمالي السجلات
                      </div>
                      {!confirmQuickRestore ? (
                        <button
                          type="button"
                          disabled={
                            syncState.syncingNow ||
                            recovering ||
                            pushingPhoneData ||
                            uploadingGoogleBackup ||
                            quickRestoring ||
                            restoringBackup
                          }
                          onClick={() => setConfirmQuickRestore(true)}
                          className="w-full py-1.5 px-2.5 rounded-md bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>
                            {quickRestoreTarget.platform === 'apk'
                              ? 'استعادة نسخة الهاتف للكمبيوتر (بدون تكرار)'
                              : 'استعادة هذه النسخة (بدون تكرار)'}
                          </span>
                        </button>
                      ) : (
                        <div className="bg-amber-50 border border-amber-300 rounded p-2 space-y-1.5">
                          <div className="text-[10px] font-bold text-amber-950">
                            تأكيد الاستعادة والدمج الذكي؟ سيتم منع تكرار أي عملية مطابقة في الهاتف والكمبيوتر تلقائياً.
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmQuickRestore(false)}
                              className="flex-1 py-1 px-2 rounded bg-white border border-slate-300 text-slate-700 font-semibold text-[10px]"
                            >
                              إلغاء
                            </button>
                            <button
                              type="button"
                              disabled={quickRestoring || restoringBackup}
                              onClick={async () => {
                                setQuickRestoring(true);
                                setPushFeedback(null);
                                try {
                                  const stats = await onRestoreCloudBackup(
                                    quickRestoreTarget,
                                    'smart_merge'
                                  );
                                  setConfirmQuickRestore(false);
                                  if (stats) {
                                    setPushFeedback({
                                      kind: 'success',
                                      text: `تمت الاستعادة بنجاح: أُضيف ${stats.addedRecords} عملية جديدة وتم منع تكرار ${stats.skippedDuplicates} عملية مطابقة ✓`,
                                    });
                                  } else {
                                    setPushFeedback({
                                      kind: 'error',
                                      text: 'تعذر استعادة النسخة من حساب جوجل — حاول مجدداً.',
                                    });
                                  }
                                } finally {
                                  setQuickRestoring(false);
                                }
                              }}
                              className="flex-1 py-1 px-2 rounded bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold text-[10px]"
                            >
                              {quickRestoring || restoringBackup ? 'جارٍ الدمج...' : 'تأكيد الآن'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={syncState.syncingNow || recovering || pushingPhoneData || uploadingGoogleBackup || quickRestoring}
                onClick={() => {
                  setPushFeedback(null);
                  void onTriggerSyncNow();
                }}
                className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncState.syncingNow ? 'animate-spin' : ''}`} />
                <span>
                  {syncState.syncingNow
                    ? 'جارٍ المزامنة...'
                    : readOnlyPhone
                    ? 'جلب وتحديث البيانات من الكمبيوتر الآن'
                    : isQuotaPaused
                    ? 'مزامنة عبر الخادم المباشر الآن'
                    : 'مزامنة سحابية الآن'}
                </span>
              </button>

              {!isPcPrimary && onWipePhoneAndPullFromPc && (
                <button
                  type="button"
                  disabled={
                    syncState.syncingNow ||
                    recovering ||
                    pushingPhoneData ||
                    wipingPhoneCache ||
                    uploadingGoogleBackup ||
                    quickRestoring
                  }
                  onClick={() => {
                    setPushFeedback(null);
                    setConfirmWipeModalOpen(true);
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                  title="يحذف بيانات الهاتف المحلية القديمة فقط ثم يجلب نسخة الكمبيوتر النظيفة بالكامل بدون تكرار"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${wipingPhoneCache ? 'animate-spin' : ''}`} />
                  <span>
                    {wipingPhoneCache
                      ? 'جارٍ حذف بيانات الهاتف وجلب الكمبيوتر...'
                      : 'حذف بيانات الهاتف وجلب الكمبيوتر فقط'}
                  </span>
                </button>
              )}

              {!readOnlyPhone && onPushLocalDataNow && (
                <button
                  type="button"
                  disabled={syncState.syncingNow || recovering || pushingPhoneData || uploadingGoogleBackup || quickRestoring}
                  onClick={async () => {
                    setPushingPhoneData(true);
                    setPushFeedback(null);
                    try {
                      const res = await onPushLocalDataNow();
                      if (res.error) {
                        setPushFeedback({ kind: 'error', text: res.error });
                      } else if (res.pushedCount > 0) {
                        setPushFeedback({
                          kind: 'success',
                          text: isPcPrimary
                            ? `تم دفع ${res.pushedCount} سجل إلى السحابة والخادم المباشر — ستظهر الآن على الهاتف ✓`
                            : `تم رفع ${res.pushedCount} سجل بنجاح إلى السحابة وسيظهر الآن على الكمبيوتر ✓`,
                        });
                      } else if (res.remainingPendingCount > 0) {
                        setPushFeedback({
                          kind: 'error',
                          text: `بقي ${res.remainingPendingCount} سجل بانتظار الرفع — تحقق من اتصال الإنترنت أو صدّر ملف JSON.`,
                        });
                      } else {
                        setPushFeedback({
                          kind: 'success',
                          text: `جميع البيانات (${res.alreadySyncedCount} سجل) مرفوعة ومتطابقة مع السحابة والخادم المباشر ✓`,
                        });
                      }
                    } finally {
                      setPushingPhoneData(false);
                    }
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <CloudUpload className={`w-3.5 h-3.5 ${pushingPhoneData ? 'animate-bounce' : ''}`} />
                  <span>
                    {pushingPhoneData
                      ? 'جارٍ دفع بيانات الجهاز للسحابة والخادم المباشر...'
                      : isPcPrimary
                      ? 'دفع كل البيانات إلى الهاتف (السحابة + الخادم المباشر)'
                      : 'رفع بيانات الهاتف للسحابة الآن'}
                  </span>
                </button>
              )}

              {onForceFullCloudRecovery && (
                <button
                  type="button"
                  disabled={syncState.syncingNow || recovering || pushingPhoneData || uploadingGoogleBackup || quickRestoring}
                  onClick={async () => {
                    setRecovering(true);
                    setAdoptMessage(null);
                    try {
                      const rep = await onForceFullCloudRecovery();
                      setRecoveryReport(rep);
                    } finally {
                      setRecovering(false);
                    }
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <CloudDownload className={`w-3.5 h-3.5 ${recovering ? 'animate-bounce' : ''}`} />
                  <span>
                    {recovering
                      ? 'جارٍ الفحص والسحب الشامل...'
                      : 'فحص واستعادة الفواتير والسندات من السحابة'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  setDiagOpen(true);
                }}
                className="w-full py-2 px-3 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>محاكي فحص المزامنة الشامل (كشف سبب المشكلة)</span>
              </button>

              {onExportEmergencyBackup && !(syncState.pendingSyncCount > 0 || hasError || isOffline) && (
                <button
                  type="button"
                  onClick={() => {
                    onExportEmergencyBackup();
                    setPopoverOpen(false);
                  }}
                  className="w-full py-1.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-sky-700" />
                  <span>حفظ نسخة احتياطية سريعة (.amh-backup.json)</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <SyncDiagnosticSimulatorModal
        open={diagOpen}
        onClose={() => setDiagOpen(false)}
        workspaceUid={workspaceUid}
        onForceFullCloudRecovery={onForceFullCloudRecovery}
        onPushLocalDataNow={onPushLocalDataNow}
        onAdoptOtherLocalData={onAdoptOtherLocalData}
      />

      {confirmWipeModalOpen && onWipePhoneAndPullFromPc && (
        <div
          className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-rose-200 shadow-2xl w-full max-w-md amh-modal-safe overflow-y-auto p-5 space-y-4 text-right">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-sm font-extrabold text-slate-900">
                  تأكيد حذف بيانات الهاتف وجلب الكمبيوتر فقط
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  سيتم حذف <strong>النسخة المحلية القديمة على هذا الهاتف فقط</strong> واستبدالها بالكامل بنسخة <strong>الكمبيوتر</strong> الحالية من الخادم بدون أي دمج أو تكرار. لن يتأثر الكمبيوتر أو السحابة نهائياً.
                </p>
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-[11px] text-amber-950 leading-relaxed">
              تأكد أولاً أنك ضغطت <strong>«دفع كل البيانات إلى الهاتف»</strong> من الكمبيوتر حتى تصل أحدث فواتيرك وسنداتك للخادم قبل المسح.
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={wipingPhoneCache}
                onClick={() => setConfirmWipeModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={wipingPhoneCache}
                onClick={async () => {
                  setWipingPhoneCache(true);
                  setPushFeedback(null);
                  try {
                    const res = await onWipePhoneAndPullFromPc();
                    setConfirmWipeModalOpen(false);
                    setPopoverOpen(true);
                    if (res.ok) {
                      const invCount = res.counts?.invoices ?? 0;
                      const vchCount = res.counts?.vouchers ?? 0;
                      const ptyCount = res.counts?.parties ?? 0;
                      const chkLabel = res.checksumMatched
                        ? ' • بصمة الأرصدة: مطابق 0.00 ✓'
                        : res.remoteBalanceChecksum
                        ? ' • تم الاستبدال الكامل — حدّث الدفع من الكمبيوتر للتطابق النهائي'
                        : '';
                      setPushFeedback({
                        kind: 'success',
                        text: `تم حذف بيانات الهاتف القديمة وجلب الكمبيوتر فقط بدون تكرار (${invCount} فاتورة · ${vchCount} سند · ${ptyCount} طرف)${chkLabel}`,
                      });
                    } else {
                      setPushFeedback({
                        kind: 'error',
                        text: res.error || 'تعذر إعادة جلب بيانات الكمبيوتر.',
                      });
                    }
                  } finally {
                    setWipingPhoneCache(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${wipingPhoneCache ? 'animate-spin' : ''}`} />
                <span>{wipingPhoneCache ? 'جارٍ التنفيذ...' : 'نعم، احذف واجلب من الكمبيوتر'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
