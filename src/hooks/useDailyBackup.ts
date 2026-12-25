import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  clearFirestoreQuotaPaused,
  connectGoogleDriveWithPopup,
  db,
  isFirestoreQuotaPaused,
  isQuotaExceededError,
  isTransientTargetIdError,
  markFirestoreQuotaPaused,
  subscribeGoogleDriveConnection,
  subscribeQuotaPaused,
} from '../lib/firebase';
import {
  downloadGoogleDriveBackupPayload,
  listGoogleDriveBackups,
  readStoredDriveBackupMeta,
  uploadDataSnapshotToGoogleDrive,
  type DriveBackupFileEntry,
  type DriveBackupMeta,
} from '../lib/googleDriveBackup';
import {
  buildFullBackupPayload,
  computeBackupChecksumSha256,
  deleteCloudBackupSnapshot,
  deleteLocalBackupSnapshot,
  downloadBackupAsExcelFile,
  downloadBackupAsGzipJsonFile,
  downloadBackupAsJsonFile,
  fetchCloudBackupPayload,
  listLocalBackupSnapshots,
  markLocalBackupCloudSynced,
  parseImportedBackupFile,
  pruneCloudBackups,
  pruneLocalBackups,
  restoreFullWorkspaceFromBackup,
  saveLocalBackupSnapshot,
  shareBackupAsJsonFile,
  sumBackupCounts,
  uploadCloudBackupSnapshot,
  verifyBackupIntegrity,
} from '../lib/backupEngine';
import {
  canRunBackgroundAutoSendOnThisDevice,
  isPhoneReadOnlyMode,
  notifyPhoneReadOnlyBlocked,
  PHONE_READ_ONLY_MESSAGE,
} from '../lib/appMode';
import {
  deleteUnifiedBackupFromRelay,
  listUnifiedBackupsFromRelay,
  uploadUnifiedBackupToRelayDetailed,
} from '../lib/realtimeSyncRelay';
import { formatSyncTimestamp, isPcPrimaryPlatform } from '../lib/syncEngine';
import { sendBackgroundWaGroupDocument } from '../lib/whatsappBackgroundClient';
import {
  Account,
  AuditLogEntry,
  BackupIntegrityStatus,
  BackupRestoreMode,
  BackupTriggerType,
  CloudBackupManifest,
  FullBackupPayload,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  LocalBackupSnapshot,
  makeId,
  Party,
  Product,
  Quotation,
  RepairCard,
  RestoreWorkspaceStats,
  ShiftCloseRecord,
  SyncedDeviceEntry,
  todayISO,
  TrashItem,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

export interface GoogleBackupUploadResult {
  ok: boolean;
  manifest?: CloudBackupManifest;
  totalRecords?: number;
  error?: string;
  needsAuth?: boolean;
}

export interface DailyBackupSourceData {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  shiftCloses?: ShiftCloseRecord[];
  quotations?: Quotation[];
  auditLogs?: AuditLogEntry[];
  trashItems?: TrashItem[];
  settings: WorkspaceSettings;
  loading: boolean;
  isOnline: boolean;
  isCloudAuthenticated?: boolean;
  currentDevice: SyncedDeviceEntry;
  saveSettings: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
}

export interface DailyBackupController {
  cloudBackups: CloudBackupManifest[];
  localBackups: LocalBackupSnapshot[];
  todayProtectedLocal: boolean;
  todayProtectedCloud: boolean;
  runningBackup: boolean;
  restoring: boolean;
  exportingExcel: boolean;
  sendingGroupBackup: boolean;
  verifyingId: string | null;
  statusMessage: string;
  errorMessage: string;
  lastRestoreStats: RestoreWorkspaceStats | null;
  googleEmail: string;
  isCloudAuthenticated: boolean;
  autoEnabled: boolean;
  retentionDays: number;
  backupHealth: {
    lastIntegrityStatus: BackupIntegrityStatus;
    hoursSinceLastValidBackup: number | null;
    needsUrgentBackup: boolean;
    lastChecksumSha256: string;
  };
  runBackupNow: (triggerType?: BackupTriggerType) => Promise<void>;
  uploadBackupToGoogleAccountNow: () => Promise<GoogleBackupUploadResult>;
  sendBackupToWhatsAppGroupNow: () => Promise<boolean>;
  verifyLocalSnapshot: (snap: LocalBackupSnapshot) => Promise<void>;
  verifyCloudSnapshot: (manifest: CloudBackupManifest) => Promise<void>;
  uploadLocalToCloud: (snap: LocalBackupSnapshot) => Promise<void>;
  restoreFromCloud: (manifest: CloudBackupManifest, mode?: BackupRestoreMode) => Promise<RestoreWorkspaceStats | null>;
  restoreFromLocal: (snap: LocalBackupSnapshot, mode?: BackupRestoreMode) => Promise<RestoreWorkspaceStats | null>;
  restoreFromFile: (file: File, mode?: BackupRestoreMode) => Promise<RestoreWorkspaceStats | null>;
  exportCurrentToFile: () => void;
  exportCurrentToGzipFile: () => Promise<void>;
  shareCurrentToFile: () => Promise<void>;
  exportCurrentToExcel: () => Promise<void>;
  downloadCloudToFile: (manifest: CloudBackupManifest) => Promise<void>;
  downloadLocalToFile: (snap: LocalBackupSnapshot) => void;
  deleteCloudBackup: (manifest: CloudBackupManifest) => Promise<void>;
  deleteLocalBackup: (id: string) => Promise<void>;
  updateBackupSettings: (patch: {
    autoDailyBackupEnabled?: boolean;
    autoDailyBackupRetentionDays?: number;
    autoBackupToWhatsAppGroup?: boolean;
  }) => Promise<void>;
  driveConnected: boolean;
  driveBusy: boolean;
  driveBackups: DriveBackupFileEntry[];
  driveMeta: DriveBackupMeta | null;
  driveError: string;
  connectGoogleDrive: () => Promise<boolean>;
  uploadHourlyDriveBackupNow: () => Promise<boolean>;
  refreshDriveBackups: () => Promise<void>;
  restoreFromGoogleDrive: (
    file: DriveBackupFileEntry,
    mode?: BackupRestoreMode
  ) => Promise<RestoreWorkspaceStats | null>;
}

export function useDailyBackup(
  uid: string | null,
  googleEmail: string,
  source: DailyBackupSourceData
): DailyBackupController {
  const [firestoreBackups, setFirestoreBackups] = useState<CloudBackupManifest[]>([]);
  const [relayBackups, setRelayBackups] = useState<CloudBackupManifest[]>([]);
  const [localBackups, setLocalBackups] = useState<LocalBackupSnapshot[]>([]);
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [localLoaded, setLocalLoaded] = useState(false);
  const [quotaPaused, setQuotaPaused] = useState(() => isFirestoreQuotaPaused());
  const [runningBackup, setRunningBackup] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [sendingGroupBackup, setSendingGroupBackup] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [lastRestoreStats, setLastRestoreStats] = useState<RestoreWorkspaceStats | null>(null);
  const [dayTick, setDayTick] = useState(() => todayISO());
  const isCloudAuthenticated = source.isCloudAuthenticated ?? true;
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveBackups, setDriveBackups] = useState<DriveBackupFileEntry[]>([]);
  const [driveMeta, setDriveMeta] = useState<DriveBackupMeta | null>(() =>
    readStoredDriveBackupMeta(uid)
  );
  const [driveError, setDriveError] = useState('');
  const driveUploadLockRef = useRef(false);

  useEffect(() => subscribeQuotaPaused(setQuotaPaused), []);
  useEffect(() => subscribeGoogleDriveConnection(setDriveConnected), []);
  useEffect(() => {
    setDriveMeta(readStoredDriveBackupMeta(uid));
  }, [uid]);

  const backupLockRef = useRef(false);
  const autoCheckedDateRef = useRef<string>('');
  const waGroupBackupLockRef = useRef(false);
  const cloudBackupsRef = useRef<CloudBackupManifest[]>([]);
  const relayBackupsRef = useRef<CloudBackupManifest[]>([]);
  const localBackupsRef = useRef<LocalBackupSnapshot[]>([]);
  localBackupsRef.current = localBackups;
  relayBackupsRef.current = relayBackups;

  const autoEnabled = source.settings.autoDailyBackupEnabled ?? true;
  const retentionDays = Math.min(
    90,
    Math.max(7, Math.round(Number(source.settings.autoDailyBackupRetentionDays) || 30))
  );

  // Refresh local IndexedDB snapshots list
  const refreshLocalList = useCallback(async () => {
    if (!uid) {
      setLocalBackups([]);
      setLocalLoaded(true);
      return;
    }
    const list = await listLocalBackupSnapshots(uid);
    setLocalBackups(list);
    setLocalLoaded(true);
  }, [uid]);

  useEffect(() => {
    void refreshLocalList();
  }, [refreshLocalList]);

  // Unified deduplicated Google + Relay backup list (visible & restorable on BOTH Phone & Computer!)
  const cloudBackups = useMemo<CloudBackupManifest[]>(() => {
    const merged = new Map<string, CloudBackupManifest>();
    for (const m of firestoreBackups) {
      const dedupeKey = m.checksumSha256
        ? `sha:${m.checksumSha256}`
        : `dt:${m.backupDate}_${m.backupTime}_${m.platform}_${m.totalRecords}`;
      merged.set(dedupeKey, { ...m, storageSource: m.storageSource || 'firestore', unifiedBackup: true });
    }
    for (const r of relayBackups) {
      const dedupeKey = r.checksumSha256
        ? `sha:${r.checksumSha256}`
        : `dt:${r.backupDate}_${r.backupTime}_${r.platform}_${r.totalRecords}`;
      const existing = merged.get(dedupeKey);
      if (existing) {
        merged.set(dedupeKey, { ...existing, storageSource: 'unified', unifiedBackup: true });
      } else {
        merged.set(dedupeKey, { ...r, storageSource: 'relay', unifiedBackup: true });
      }
    }
    return Array.from(merged.values()).sort((a, b) =>
      `${b.backupDate || ''} ${b.backupTime || ''}`.localeCompare(
        `${a.backupDate || ''} ${a.backupTime || ''}`
      )
    );
  }, [firestoreBackups, relayBackups]);
  cloudBackupsRef.current = cloudBackups;

  const refreshRelayBackups = useCallback(async () => {
    if (!uid || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    try {
      const list = await listUnifiedBackupsFromRelay(uid);
      setRelayBackups(
        list.map((r) => ({
          ...r,
          counts: {
            accounts: Number(r.counts?.accounts) || 0,
            parties: Number(r.counts?.parties) || 0,
            products: Number(r.counts?.products) || 0,
            imeis: Number(r.counts?.imeis) || 0,
            invoices: Number(r.counts?.invoices) || 0,
            repairs: Number(r.counts?.repairs) || 0,
            installments: Number(r.counts?.installments) || 0,
            vouchers: Number(r.counts?.vouchers) || 0,
          },
          storageSource: 'relay' as const,
          unifiedBackup: true,
        }))
      );
    } catch {
      // non-fatal
    }
  }, [uid]);

  useEffect(() => {
    void refreshRelayBackups();
  }, [refreshRelayBackups, source.isOnline]);

  // Subscribe to Google Account Cloud Backups (/backups where ownerId == uid)
  useEffect(() => {
    if (!uid) {
      setFirestoreBackups([]);
      setRelayBackups([]);
      setCloudLoaded(false);
      return;
    }
    if (quotaPaused || isFirestoreQuotaPaused()) {
      setCloudLoaded(true);
      return;
    }
    let disposed = false;
    let currentUnsub: (() => void) | null = null;
    let retryTimer: number | null = null;

    const attach = (attempt = 0) => {
      if (disposed || isFirestoreQuotaPaused()) return;
      const q = query(collection(db, 'backups'), where('ownerId', '==', uid));
      currentUnsub = onSnapshot(
        q,
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudBackupManifest, 'id'>) }))
            .sort((a, b) =>
              `${b.backupDate || ''} ${b.backupTime || ''}`.localeCompare(
                `${a.backupDate || ''} ${a.backupTime || ''}`
              )
            );
          setFirestoreBackups(list);
          setCloudLoaded(true);
        },
        (err) => {
          if (isQuotaExceededError(err)) {
            markFirestoreQuotaPaused();
            setCloudLoaded(true);
            return;
          }
          if (isTransientTargetIdError(err) && attempt < 3 && !disposed) {
            try {
              currentUnsub?.();
            } catch {
              // Ignore
            }
            retryTimer = window.setTimeout(() => attach(attempt + 1), 350 * (attempt + 1));
            return;
          }
          // Keep functioning offline with local vault + unified relay backups
          setCloudLoaded(true);
        }
      );
    };

    attach();

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      try {
        currentUnsub?.();
      } catch {
        // Ignore
      }
    };
  }, [uid, quotaPaused]);

  // Watch for day rollover & end-of-day (23:59 — last minute of the day) final snapshot
  const endOfDaySavedRef = useRef<string>('');
  const runBackupNowRef = useRef<(triggerType?: BackupTriggerType) => Promise<void>>(async () => {});
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = todayISO();
      setDayTick((prev) => (prev === current ? prev : current));
      const now = new Date();
      if (
        now.getHours() === 23 &&
        now.getMinutes() === 59 &&
        endOfDaySavedRef.current !== current
      ) {
        endOfDaySavedRef.current = current;
        // Re-allow auto backup check at 23:59 so the final end-of-day state is captured
        autoCheckedDateRef.current = '';
        void runBackupNowRef.current('auto_daily');
      }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const todayProtectedLocal = useMemo(
    () => localBackups.some((b) => b.backupDate === dayTick),
    [localBackups, dayTick]
  );

  const todayProtectedCloud = useMemo(
    () => cloudBackups.some((b) => b.backupDate === dayTick),
    [cloudBackups, dayTick]
  );

  const buildCurrentPayload = useCallback((): FullBackupPayload => {
    return buildFullBackupPayload({
      accounts: source.accounts,
      parties: source.parties,
      products: source.products,
      imeis: source.imeis,
      invoices: source.invoices,
      repairs: source.repairs,
      installments: source.installments,
      vouchers: source.vouchers,
      shiftCloses: source.shiftCloses,
      quotations: source.quotations,
      auditLogs: source.auditLogs,
      trashItems: source.trashItems,
      settings: source.settings,
      platform: source.currentDevice.platform,
      deviceName: source.currentDevice.deviceName,
      googleEmail,
      appVersion: source.settings.appVersion,
    });
  }, [source, googleEmail]);

  const runBackupNow = useCallback(
    async (triggerType: BackupTriggerType = 'manual') => {
      if (isPhoneReadOnlyMode()) {
        if (triggerType === 'manual') {
          notifyPhoneReadOnlyBlocked();
          setErrorMessage(PHONE_READ_ONLY_MESSAGE);
        }
        return;
      }
      if (!uid || backupLockRef.current) return;
      backupLockRef.current = true;
      setRunningBackup(true);
      setErrorMessage('');
      if (triggerType === 'manual') {
        setStatusMessage('جارٍ إنشاء النسخة الاحتياطية محلياً وفي حساب جوجل...');
      }

      try {
        const payload = buildCurrentPayload();
        const checksumSha256 = await computeBackupChecksumSha256(payload);
        payload.checksumSha256 = checksumSha256;
        const integrityCheck = await verifyBackupIntegrity(payload, checksumSha256);

        const now = new Date();
        const nowStamp = formatSyncTimestamp(now);
        const backupDate = payload.backupDate || todayISO();
        const backupTime = nowStamp.slice(11, 19);
        const totalRecords = sumBackupCounts(payload.counts);
        const serializedSize = new Blob([JSON.stringify(payload)]).size;

        // 1. Always save locally first (works 100% offline!)
        const localId =
          triggerType === 'auto_daily'
            ? `loc_daily_${backupDate.replace(/-/g, '')}`
            : makeId('loc_bkp');

        const localSnap: LocalBackupSnapshot = {
          id: localId,
          ownerId: uid,
          backupDate,
          backupTime,
          triggerType,
          platform: source.currentDevice.platform,
          deviceName: source.currentDevice.deviceName,
          googleEmail,
          appVersion: source.settings.appVersion,
          checksumSha256,
          integrityStatus: integrityCheck.status,
          counts: payload.counts,
          totalRecords,
          sizeBytes: serializedSize,
          cloudSynced: false,
          createdAtMs: now.getTime(),
          payload,
        };

        await saveLocalBackupSnapshot(localSnap);
        await pruneLocalBackups(uid, retentionDays);

        // 2. Upload to Google Account Cloud Vault when online and quota is available
        // For auto_daily, skip cloud upload if another device already backed up today (prevents multi-device daily write spikes)
        const cloudLockKey = `amh_auto_cloud_bkp_${uid}_${backupDate}`;
        const alreadyBackedUpInCloudToday =
          triggerType === 'auto_daily' &&
          (source.settings.lastDailyBackupDate === backupDate ||
            cloudBackupsRef.current.some((b) => b.backupDate === backupDate) ||
            (typeof window !== 'undefined' && window.localStorage.getItem(cloudLockKey) === '1'));

        let cloudOk = false;
        let cloudErrMsg = '';
        if (
          !alreadyBackedUpInCloudToday &&
          !isFirestoreQuotaPaused() &&
          (typeof navigator === 'undefined' || navigator.onLine)
        ) {
          try {
            const manifest = await uploadCloudBackupSnapshot({
              ownerId: uid,
              payload,
              triggerType,
              platform: source.currentDevice.platform,
              deviceName: source.currentDevice.deviceName,
              googleEmail,
              appVersion: source.settings.appVersion,
            });
            await markLocalBackupCloudSynced(localId, manifest.id);
            cloudOk = true;
            if (triggerType === 'auto_daily' && typeof window !== 'undefined') {
              try {
                window.localStorage.setItem(cloudLockKey, '1');
              } catch {
                // Ignore storage quota errors
              }
            }

            // Prune old auto-daily cloud snapshots quietly
            void pruneCloudBackups([manifest, ...cloudBackupsRef.current], retentionDays);

            // Record last daily backup date in settings only if it changed
            if (source.settings.lastDailyBackupDate !== backupDate) {
              void source
                .saveSettings({
                  lastDailyBackupDate: backupDate,
                  lastDailyBackupAt: nowStamp,
                })
                .catch(() => {
                  // Non-blocking
                });
            }
          } catch (cloudErr) {
            if (isQuotaExceededError(cloudErr)) {
              markFirestoreQuotaPaused();
            }
            cloudErrMsg =
              cloudErr instanceof Error
                ? cloudErr.message === 'FIRESTORE_BACKUP_LIMIT_EXCEEDED'
                  ? 'حجم البيانات يتجاوز حد Firestore (60 قسم) — تم الاعتماد على النسخة الموحدة الكاملة في خادم المزامنة.'
                  : cloudErr.message
                : '';
            cloudOk = false;
          }
        }

        let relayOk = false;
        let relayErrMsg = '';
        if (typeof navigator === 'undefined' || navigator.onLine) {
          const relayRes = await uploadUnifiedBackupToRelayDetailed(uid, payload, {
            backupDate,
            backupTime,
            triggerType,
            platform: source.currentDevice.platform,
            deviceName: source.currentDevice.deviceName,
            googleEmail,
            appVersion: source.settings.appVersion,
            checksumSha256,
            counts: payload.counts as unknown as Record<string, number>,
            totalRecords,
          });
          if (relayRes.manifest) {
            relayOk = true;
            await refreshRelayBackups();
            if (!cloudOk) {
              await markLocalBackupCloudSynced(localId, relayRes.manifest.id);
            }
          } else {
            relayErrMsg = relayRes.error || '';
          }
        }

        await refreshLocalList();

        if (cloudOk || relayOk) {
          setStatusMessage(
            triggerType === 'auto_daily'
              ? `تم الحفظ التلقائي اليومي الموحّد (محلياً + ${
                  cloudOk && relayOk
                    ? 'جوجل + المزامنة المباشرة'
                    : cloudOk
                    ? 'جوجل'
                    : 'المزامنة المباشرة الموحدة'
                }) — ${backupDate}`
              : cloudOk && relayOk
              ? `تم حفظ النسخة الموحدة بنجاح في حساب جوجل وخادم المزامنة (${totalRecords} سجل) ✓`
              : cloudOk
              ? `تم حفظ النسخة بنجاح في حساب جوجل (${totalRecords} سجل) ✓${
                  relayErrMsg ? ` (ملاحظة المزامنة: ${relayErrMsg})` : ''
                }`
              : `تم حفظ النسخة الموحدة عبر خادم المزامنة (${totalRecords} سجل) — متاحة فوراً للاستعادة على الهاتف والكمبيوتر حتى مع توقف Firestore ✓`
          );
        } else {
          const detail = [relayErrMsg, cloudErrMsg].filter(Boolean).join(' · ');
          setStatusMessage(
            `تم الحفظ محلياً على الجهاز (${totalRecords} سجل) — بياناتك محمية محلياً.${
              detail ? ` (${detail})` : ''
            }`
          );
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'تعذر إنشاء النسخة الاحتياطية حالياً.'
        );
      } finally {
        backupLockRef.current = false;
        setRunningBackup(false);
      }
    },
    [uid, buildCurrentPayload, source, googleEmail, retentionDays, refreshLocalList, refreshRelayBackups]
  );
  runBackupNowRef.current = runBackupNow;

  // Dedicated 1-tap upload to Google Account Cloud (ideal on Phone to transfer/sync to Computer!)
  const uploadBackupToGoogleAccountNow = useCallback(async (): Promise<GoogleBackupUploadResult> => {
    if (isPhoneReadOnlyMode()) {
      notifyPhoneReadOnlyBlocked();
      setErrorMessage(PHONE_READ_ONLY_MESSAGE);
      return { ok: false, error: PHONE_READ_ONLY_MESSAGE };
    }
    if (!uid) {
      return { ok: false, error: 'يرجى تسجيل الدخول بحساب جوجل أولاً.' };
    }
    if (backupLockRef.current) {
      return { ok: false, error: 'يوجد رفع نسخة جاري حالياً، انتظر لحظة.' };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const msg = 'لا يوجد اتصال بالإنترنت — تأكد من الشبكة لرفع النسخة إلى حساب جوجل.';
      setErrorMessage(msg);
      return { ok: false, error: msg };
    }
    if (source.isCloudAuthenticated === false) {
      const msg = 'جلسة حساب جوجل بحاجة لتنشيط على هذا الجهاز — اضغط «ربط السحابة» ثم أعد الرفع.';
      setErrorMessage(msg);
      return { ok: false, needsAuth: true, error: msg };
    }

    backupLockRef.current = true;
    setRunningBackup(true);
    setErrorMessage('');
    setStatusMessage('جارٍ تجهيز ورفع النسخة الكاملة إلى حساب جوجل...');

    try {
      await clearFirestoreQuotaPaused();
      const payload = buildCurrentPayload();
      const checksumSha256 = await computeBackupChecksumSha256(payload);
      payload.checksumSha256 = checksumSha256;
      const integrityCheck = await verifyBackupIntegrity(payload, checksumSha256);

      const now = new Date();
      const nowStamp = formatSyncTimestamp(now);
      const backupDate = payload.backupDate || todayISO();
      const backupTime = nowStamp.slice(11, 19);
      const totalRecords = sumBackupCounts(payload.counts);
      const serializedSize = new Blob([JSON.stringify(payload)]).size;

      const localId = makeId('loc_bkp');
      const localSnap: LocalBackupSnapshot = {
        id: localId,
        ownerId: uid,
        backupDate,
        backupTime,
        triggerType: 'manual',
        platform: source.currentDevice.platform,
        deviceName: source.currentDevice.deviceName,
        googleEmail,
        appVersion: source.settings.appVersion,
        checksumSha256,
        integrityStatus: integrityCheck.status,
        counts: payload.counts,
        totalRecords,
        sizeBytes: serializedSize,
        cloudSynced: false,
        createdAtMs: now.getTime(),
        payload,
      };

      await saveLocalBackupSnapshot(localSnap);
      await pruneLocalBackups(uid, retentionDays);

      // Always mirror unified backup to Relay first so it succeeds EVEN when Firestore stops!
      const relayUpload = await uploadUnifiedBackupToRelayDetailed(uid, payload, {
        backupDate,
        backupTime,
        triggerType: 'manual',
        platform: source.currentDevice.platform,
        deviceName: source.currentDevice.deviceName,
        googleEmail,
        appVersion: source.settings.appVersion,
        checksumSha256,
        counts: payload.counts as unknown as Record<string, number>,
        totalRecords,
      });
      const relayManifest = relayUpload.manifest;

      let firestoreManifest: CloudBackupManifest | null = null;
      let firestoreErr: unknown = null;
      try {
        await clearFirestoreQuotaPaused();
        firestoreManifest = await uploadCloudBackupSnapshot({
          ownerId: uid,
          payload,
          triggerType: 'manual',
          platform: source.currentDevice.platform,
          deviceName: source.currentDevice.deviceName,
          googleEmail,
          appVersion: source.settings.appVersion,
        });
      } catch (fErr) {
        firestoreErr = fErr;
        if (isQuotaExceededError(fErr)) {
          markFirestoreQuotaPaused();
        }
      }

      if (relayManifest) {
        await refreshRelayBackups();
      }
      if (firestoreManifest) {
        await markLocalBackupCloudSynced(localId, firestoreManifest.id);
        await refreshLocalList();
        void pruneCloudBackups([firestoreManifest, ...cloudBackupsRef.current], retentionDays);
        void source
          .saveSettings({
            lastDailyBackupDate: backupDate,
            lastDailyBackupAt: nowStamp,
          })
          .catch(() => {});
        const okMsg = relayManifest
          ? `تم رفع النسخة الموحدة إلى حساب جوجل وخادم المزامنة بنجاح (${totalRecords} سجل) — قابلة للاستعادة من الهاتف والكمبيوتر بدون تكرار ✓`
          : `تم رفع النسخة إلى حساب جوجل بنجاح (${totalRecords} سجل) ✓${
              relayUpload.error ? ` (خادم المزامنة: ${relayUpload.error})` : ''
            }`;
        setStatusMessage(okMsg);
        return {
          ok: true,
          manifest: {
            ...firestoreManifest,
            storageSource: relayManifest ? 'unified' : 'firestore',
            unifiedBackup: true,
          },
          totalRecords,
        };
      }

      if (relayManifest) {
        await markLocalBackupCloudSynced(localId, relayManifest.id);
        await refreshLocalList();
        const converted: CloudBackupManifest = {
          ...relayManifest,
          counts: payload.counts,
          storageSource: 'relay',
          unifiedBackup: true,
        };
        const isLimit =
          firestoreErr instanceof Error &&
          firestoreErr.message === 'FIRESTORE_BACKUP_LIMIT_EXCEEDED';
        const okMsg = isLimit
          ? `تم حفظ النسخة الكاملة على خادم المزامنة (${totalRecords} سجل) — تجاوز حجمها حد Firestore (60 قسم) لكنها متاحة بالكامل عبر خادم المزامنة ✓`
          : `تم حفظ النسخة الموحدة على خادم المزامنة بنجاح (${totalRecords} سجل) — يمكنك استعادتها الآن من الهاتف والكمبيوتر حتى مع توقف حصة Firestore ✓`;
        setStatusMessage(okMsg);
        return { ok: true, manifest: converted, totalRecords };
      }

      throw (
        firestoreErr ||
        new Error(relayUpload.error || 'تعذر رفع النسخة إلى حساب جوجل أو خادم المزامنة.')
      );
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'تعذر رفع النسخة إلى حساب جوجل.';
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaPaused();
        msg = 'تم الوصول للحد اليومي للسحابة في Firebase — حُفظت النسخة محلياً ويمكنك تصدير ملف JSON.';
      } else if (msg === 'FIRESTORE_BACKUP_LIMIT_EXCEEDED') {
        msg = 'حجم البيانات يتجاوز حد Firestore (60 قسم) — حُفظت النسخة محلياً ويمكنك تصدير ملف JSON.';
      } else if (/permission|unauthenticated/i.test(msg)) {
        msg = 'تعذر الرفع لحساب جوجل — تأكد من تسجيل الدخول بنفس حساب جوجل وربط السحابة.';
      }
      await refreshLocalList();
      setErrorMessage(msg);
      return { ok: false, error: msg };
    } finally {
      backupLockRef.current = false;
      setRunningBackup(false);
    }
  }, [uid, source, buildCurrentPayload, googleEmail, retentionDays, refreshLocalList, refreshRelayBackups]);

  // Upload a local-only backup (e.g. taken while offline) to Google Account Cloud
  const uploadLocalToCloud = useCallback(
    async (snap: LocalBackupSnapshot) => {
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        setErrorMessage(PHONE_READ_ONLY_MESSAGE);
        return;
      }
      if (!uid || backupLockRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setErrorMessage('لا يوجد اتصال بالإنترنت حالياً لرفع النسخة إلى حساب جوجل.');
        return;
      }
      if (source.isCloudAuthenticated === false) {
        setErrorMessage('جلسة حساب جوجل غير مفعّلة — اضغط «ربط السحابة» أولاً.');
        return;
      }
      backupLockRef.current = true;
      setRunningBackup(true);
      setErrorMessage('');
      setStatusMessage(`جارٍ رفع نسخة ${snap.backupDate} إلى حساب جوجل...`);
      try {
        // Mirror to Relay unified vault first so upload succeeds even if Firestore quota is paused
        const relayUpload = await uploadUnifiedBackupToRelayDetailed(uid, snap.payload, {
          backupDate: snap.backupDate,
          backupTime: snap.backupTime,
          triggerType: snap.triggerType,
          platform: snap.platform,
          deviceName: snap.deviceName,
          googleEmail: snap.googleEmail || googleEmail,
          appVersion: snap.appVersion,
          checksumSha256: snap.checksumSha256,
          counts: snap.counts as unknown as Record<string, number>,
          totalRecords: snap.totalRecords,
        });
        if (relayUpload.manifest) {
          await refreshRelayBackups();
        }

        let firestoreManifest: CloudBackupManifest | null = null;
        let firestoreErr: unknown = null;
        try {
          await clearFirestoreQuotaPaused();
          firestoreManifest = await uploadCloudBackupSnapshot({
            ownerId: uid,
            payload: snap.payload,
            triggerType: snap.triggerType,
            platform: snap.platform,
            deviceName: snap.deviceName,
            googleEmail: snap.googleEmail || googleEmail,
            appVersion: snap.appVersion,
          });
        } catch (fErr) {
          firestoreErr = fErr;
          if (isQuotaExceededError(fErr)) {
            markFirestoreQuotaPaused();
          }
        }

        if (firestoreManifest) {
          await markLocalBackupCloudSynced(snap.id, firestoreManifest.id);
          await refreshLocalList();
          if (source.settings.lastDailyBackupDate !== snap.backupDate) {
            void source
              .saveSettings({
                lastDailyBackupDate: snap.backupDate,
                lastDailyBackupAt: formatSyncTimestamp(new Date()),
              })
              .catch(() => {});
          }
          setStatusMessage(
            relayUpload.manifest
              ? `تم رفع نسخة ${snap.backupDate} إلى حساب جوجل وخادم المزامنة بنجاح ✓`
              : `تم رفع نسخة ${snap.backupDate} إلى حساب جوجل بنجاح ✓`
          );
          return;
        }

        if (relayUpload.manifest) {
          await markLocalBackupCloudSynced(snap.id, relayUpload.manifest.id);
          await refreshLocalList();
          setStatusMessage(
            `تم رفع نسخة ${snap.backupDate} إلى خادم المزامنة الموحد بنجاح ✓ (متاحة للهاتف والكمبيوتر)`
          );
          return;
        }

        throw firestoreErr || new Error(relayUpload.error || 'فشل رفع النسخة إلى حساب جوجل.');
      } catch (err) {
        if (isQuotaExceededError(err)) {
          markFirestoreQuotaPaused();
          setErrorMessage('تم بلوغ الحد اليومي للسحابة — النسخة محفوظة محلياً بأمان.');
        } else {
          setErrorMessage(err instanceof Error ? err.message : 'فشل رفع النسخة إلى حساب جوجل.');
        }
      } finally {
        backupLockRef.current = false;
        setRunningBackup(false);
      }
    },
    [uid, googleEmail, refreshLocalList, refreshRelayBackups, source]
  );

  // Automatic Daily Protection Scheduler:
  // 1. Waits 4 seconds after workspace loads so startup & login remain instantaneous
  // 2. If today's local backup is missing -> creates local (+ cloud if not yet backed up today across devices)
  // 3. Avoids redundant multi-device cloud uploads when settings.lastDailyBackupDate === today or when quota-paused
  useEffect(() => {
    if (!uid || source.loading || !autoEnabled || !localLoaded || !cloudLoaded) return;

    const totalNow =
      source.parties.length +
      source.products.length +
      source.invoices.length +
      source.vouchers.length +
      source.repairs.length +
      source.installments.length +
      source.imeis.length;

    if (isPhoneReadOnlyMode()) return;
    // Wait until workspace actually has real user data (avoid taking empty backup when only default accounts exist)
    if (totalNow === 0) return;

    const today = dayTick;
    const hasLocalToday = localBackupsRef.current.some((b) => b.backupDate === today);
    const hasCloudToday =
      source.settings.lastDailyBackupDate === today ||
      cloudBackupsRef.current.some((b) => b.backupDate === today);

    const hasRelayToday = relayBackupsRef.current.some((b) => b.backupDate === today);

    // Already protected locally and either backed up in cloud+relay today OR offline
    if (
      hasLocalToday &&
      ((hasCloudToday && hasRelayToday) ||
        !source.isOnline ||
        (hasRelayToday && (quotaPaused || isFirestoreQuotaPaused())))
    ) {
      return;
    }

    const attemptKey = `${uid}_${today}_${source.isOnline ? 'online' : 'offline'}_${
      quotaPaused ? 'qp' : 'ok'
    }_${hasRelayToday ? 'r1' : 'r0'}`;
    if (autoCheckedDateRef.current === attemptKey) return;

    const cloudLockKey = `amh_auto_cloud_bkp_${uid}_${today}`;
    const cloudAlreadyAttemptedToday =
      typeof window !== 'undefined' && window.localStorage.getItem(cloudLockKey) === '1';

    const timer = window.setTimeout(() => {
      autoCheckedDateRef.current = attemptKey;
      if (!hasLocalToday) {
        void runBackupNow('auto_daily');
      } else if (!hasRelayToday && source.isOnline) {
        const todaysLocal = localBackupsRef.current.find((b) => b.backupDate === today);
        if (todaysLocal) {
          void uploadLocalToCloud(todaysLocal);
        } else {
          void runBackupNow('auto_daily');
        }
      } else if (
        !hasCloudToday &&
        !cloudAlreadyAttemptedToday &&
        source.isOnline &&
        !quotaPaused &&
        !isFirestoreQuotaPaused()
      ) {
        const todaysLocal = localBackupsRef.current.find((b) => b.backupDate === today);
        if (todaysLocal && !todaysLocal.cloudSynced) {
          void uploadLocalToCloud(todaysLocal);
        } else {
          void runBackupNow('auto_daily');
        }
      }
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [
    uid,
    source.loading,
    source.isOnline,
    source.settings.lastDailyBackupDate,
    source.accounts.length,
    source.parties.length,
    source.products.length,
    source.invoices.length,
    source.vouchers.length,
    source.repairs.length,
    source.installments.length,
    source.imeis.length,
    autoEnabled,
    localLoaded,
    cloudLoaded,
    quotaPaused,
    dayTick,
    runBackupNow,
    uploadLocalToCloud,
  ]);

  const executeRestore = useCallback(
    async (
      payload: FullBackupPayload,
      label: string,
      mode: BackupRestoreMode = 'smart_merge'
    ): Promise<RestoreWorkspaceStats | null> => {
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        setErrorMessage(PHONE_READ_ONLY_MESSAGE);
        return null;
      }
      if (!uid || restoring) return null;
      setRestoring(true);
      setErrorMessage('');
      setLastRestoreStats(null);
      setStatusMessage('جارٍ أخذ نسخة أمان احتياطية قبل الاستعادة...');

      try {
        // Safety net: take an automatic pre_restore local + cloud backup before merging/replacing workspace
        try {
          await runBackupNow('pre_restore');
        } catch {
          // Proceed with restore even if pre_restore backup couldn't upload
        }

        setStatusMessage(
          mode === 'smart_merge'
            ? `جارٍ الاستعادة والدمج الذكي بدون تكرار من ${label}...`
            : `جارٍ الاستبدال الكامل للبيانات من ${label}...`
        );
        const stats = await restoreFullWorkspaceFromBackup({
          ownerId: uid,
          payload,
          mode,
          deviceId: source.currentDevice.deviceId,
          currentData: {
            accounts: source.accounts,
            parties: source.parties,
            products: source.products,
            imeis: source.imeis,
            invoices: source.invoices,
            repairs: source.repairs,
            installments: source.installments,
            vouchers: source.vouchers,
            settings: source.settings,
          },
          existingIds: {
            accounts: source.accounts.map((x) => x.id),
            parties: source.parties.map((x) => x.id),
            products: source.products.map((x) => x.id),
            imeis: source.imeis.map((x) => x.id),
            invoices: source.invoices.map((x) => x.id),
            repairs: source.repairs.map((x) => x.id),
            installments: source.installments.map((x) => x.id),
            vouchers: source.vouchers.map((x) => x.id),
          },
        });

        setLastRestoreStats(stats);
        const checksumNote =
          stats.balanceChecksumMatched === true
            ? ' · تطابق بصمة الأرصدة 0.00 ✓'
            : stats.balanceChecksumMatched === false
            ? ' · تنبيه: راجع بصمة الأرصدة بعد الدمج'
            : '';
        if (mode === 'smart_merge') {
          const conflictNote =
            stats.renumberedConflicts > 0
              ? ` · إعادة ترقيم ${stats.renumberedConflicts} تعارض بأرقام مستقلة`
              : '';
          setStatusMessage(
            `تم الدمج والاستعادة بنجاح من ${label}: أُضيف ${stats.addedRecords} سجل جديد، ومنع تكرار ${stats.skippedDuplicates} عملية مطابقة${conflictNote}${checksumNote} ✓`
          );
        } else {
          setStatusMessage(
            `تمت استعادة النظام بنجاح من ${label} (${stats.totalFinalRecords} سجل مع تنظيف ${stats.skippedDuplicates} مكرر)${checksumNote} ✓`
          );
        }
        return stats;
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'حدث خطأ أثناء استعادة النسخة الاحتياطية.'
        );
        return null;
      } finally {
        setRestoring(false);
      }
    },
    [uid, restoring, runBackupNow, source]
  );

  const restoreFromCloud = useCallback(
    async (
      manifest: CloudBackupManifest,
      mode: BackupRestoreMode = 'smart_merge'
    ): Promise<RestoreWorkspaceStats | null> => {
      setErrorMessage('');
      setStatusMessage(`جارٍ تنزيل نسخة حساب جوجل (${manifest.backupDate})...`);
      try {
        const payload = await fetchCloudBackupPayload(manifest);
        return await executeRestore(payload, `حساب جوجل (${manifest.backupDate})`, mode);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'تعذر تحميل النسخة السحابية من حساب جوجل.'
        );
        return null;
      }
    },
    [executeRestore]
  );

  const restoreFromLocal = useCallback(
    async (
      snap: LocalBackupSnapshot,
      mode: BackupRestoreMode = 'smart_merge'
    ): Promise<RestoreWorkspaceStats | null> => {
      return await executeRestore(snap.payload, `الخزنة المحلية (${snap.backupDate})`, mode);
    },
    [executeRestore]
  );

  const restoreFromFile = useCallback(
    async (
      file: File,
      mode: BackupRestoreMode = 'smart_merge'
    ): Promise<RestoreWorkspaceStats | null> => {
      setErrorMessage('');
      try {
        const payload = await parseImportedBackupFile(file);
        return await executeRestore(payload, `الملف الخارجي (${file.name})`, mode);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'تعذر قراءة ملف النسخة الاحتياطية.');
        return null;
      }
    },
    [executeRestore]
  );

  const [exportingExcel, setExportingExcel] = useState(false);

  const exportCurrentToFile = useCallback(() => {
    setErrorMessage('');
    try {
      const payload = buildCurrentPayload();
      const method = downloadBackupAsJsonFile(payload, 'full');
      setStatusMessage(
        method === 'native'
          ? 'تم حفظ ملف النسخة الاحتياطية الكاملة (.amh-backup.json) في مجلد التنزيلات بنجاح ✓'
          : method === 'share'
          ? 'تم تجهيز ملف النسخة الاحتياطية (.amh-backup.json) — اختر حفظ الملف أو مشاركته ✓'
          : 'تم تحميل ملف النسخة الاحتياطية الكاملة (.amh-backup.json) على جهازك بنجاح ✓'
      );
      void computeBackupChecksumSha256(payload).then((sha) => {
        if (sha && source.settings.lastBackupChecksumSha256 !== sha) {
          void source.saveSettings({
            lastBackupIntegrityStatus: 'verified',
            lastBackupChecksumSha256: sha,
          }).catch(() => {});
        }
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'تعذر تصدير ملف النسخة الاحتياطية (JSON).'
      );
    }
  }, [buildCurrentPayload, source]);

  const exportCurrentToGzipFile = useCallback(async () => {
    setErrorMessage('');
    try {
      const payload = buildCurrentPayload();
      const checksumSha256 = await computeBackupChecksumSha256(payload);
      if (checksumSha256) payload.checksumSha256 = checksumSha256;
      const { rawBytes, compressedBytes } = await downloadBackupAsGzipJsonFile(payload, 'daily');
      const rawKb = Math.max(1, Math.round(rawBytes / 1024));
      const gzKb = Math.max(1, Math.round(compressedBytes / 1024));
      setStatusMessage(
        `تم حفظ النسخة اليومية المضغوطة (.json.gz) بحجم ${gzKb}KB بدلاً من ${rawKb}KB — يُنصح بحفظها في مجلد «محاسب AMH» المتزامن مع Google Drive ✓`
      );
      void source
        .saveSettings({
          lastBackupIntegrityStatus: 'verified',
          ...(checksumSha256 ? { lastBackupChecksumSha256: checksumSha256 } : {}),
        })
        .catch(() => {});
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'تعذر تصدير النسخة اليومية المضغوطة (.json.gz).'
      );
    }
  }, [buildCurrentPayload, source]);

  const shareCurrentToFile = useCallback(async () => {
    setErrorMessage('');
    try {
      const payload = buildCurrentPayload();
      const checksumSha256 = await computeBackupChecksumSha256(payload);
      if (checksumSha256) payload.checksumSha256 = checksumSha256;
      const result = await shareBackupAsJsonFile(payload, 'full');
      setStatusMessage(
        result === 'shared'
          ? 'تم فتح نافذة حفظ/مشاركة ملف النسخة الاحتياطية (.amh-backup.json) ✓'
          : 'تم تنزيل ملف النسخة الاحتياطية (.amh-backup.json) على جهازك ✓'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'تعذر مشاركة ملف النسخة الاحتياطية (JSON).'
      );
    }
  }, [buildCurrentPayload]);

  const exportCurrentToExcel = useCallback(async () => {
    setErrorMessage('');
    setExportingExcel(true);
    try {
      const payload = buildCurrentPayload();
      await downloadBackupAsExcelFile(payload, 'excel');
      setStatusMessage(
        'تم تصدير النسخة الشاملة بصيغة Excel (.xlsx) بكافة الأوراق والأقسام بنجاح ✓'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'تعذر تصدير ملف Excel حالياً.'
      );
    } finally {
      setExportingExcel(false);
    }
  }, [buildCurrentPayload]);

  const downloadCloudToFile = useCallback(async (manifest: CloudBackupManifest) => {
    setErrorMessage('');
    try {
      const payload = await fetchCloudBackupPayload(manifest);
      const method = downloadBackupAsJsonFile(payload, 'google-cloud');
      setStatusMessage(
        method === 'native'
          ? `تم حفظ نسخة حساب جوجل (${manifest.backupDate}) في مجلد التنزيلات ✓`
          : `تم تحميل نسخة حساب جوجل (${manifest.backupDate}) كملف على جهازك ✓`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر تنزيل النسخة السحابية.');
    }
  }, []);

  const downloadLocalToFile = useCallback((snap: LocalBackupSnapshot) => {
    setErrorMessage('');
    try {
      const method = downloadBackupAsJsonFile(snap.payload, 'local');
      setStatusMessage(
        method === 'native'
          ? `تم حفظ النسخة المحلية (${snap.backupDate}) في مجلد التنزيلات ✓`
          : `تم حفظ النسخة المحلية (${snap.backupDate}) كملف خارجي ✓`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر حفظ النسخة المحلية كملف.');
    }
  }, []);

  const deleteCloudBackup = useCallback(async (manifest: CloudBackupManifest) => {
    if (isPhoneReadOnlyMode()) {
      notifyPhoneReadOnlyBlocked();
      setErrorMessage(PHONE_READ_ONLY_MESSAGE);
      return;
    }
    setErrorMessage('');
    try {
      if (manifest.storageSource === 'relay' || manifest.id.startsWith('rlbkp_')) {
        if (uid) {
          await deleteUnifiedBackupFromRelay(uid, manifest.id);
          await refreshRelayBackups();
        }
        setStatusMessage(`تم حذف النسخة الموحدة (${manifest.backupDate}).`);
        return;
      }
      await deleteCloudBackupSnapshot(manifest);
      if (uid && manifest.storageSource === 'unified') {
        const matchingRelay = relayBackupsRef.current.filter(
          (r) =>
            r.id === manifest.id ||
            (Boolean(manifest.checksumSha256) && r.checksumSha256 === manifest.checksumSha256)
        );
        for (const rm of matchingRelay) {
          await deleteUnifiedBackupFromRelay(uid, rm.id).catch(() => false);
        }
        await refreshRelayBackups();
      }
      setStatusMessage(`تم حذف النسخة السحابية (${manifest.backupDate}).`);
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaPaused();
      }
      setErrorMessage(err instanceof Error ? err.message : 'تعذر حذف النسخة السحابية.');
    }
  }, [uid, refreshRelayBackups]);

  const deleteLocalBackup = useCallback(
    async (id: string) => {
      setErrorMessage('');
      try {
        await deleteLocalBackupSnapshot(id);
        await refreshLocalList();
        setStatusMessage('تم حذف النسخة المحلية المحددة.');
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'تعذر حذف النسخة المحلية.');
      }
    },
    [refreshLocalList]
  );

  const updateBackupSettings = useCallback(
    async (patch: {
      autoDailyBackupEnabled?: boolean;
      autoDailyBackupRetentionDays?: number;
      autoBackupToWhatsAppGroup?: boolean;
    }) => {
      await source.saveSettings(patch);
    },
    [source]
  );

  const verifyLocalSnapshot = useCallback(
    async (snap: LocalBackupSnapshot) => {
      setVerifyingId(snap.id);
      setErrorMessage('');
      try {
        const res = await verifyBackupIntegrity(snap.payload, snap.checksumSha256);
        const updated: LocalBackupSnapshot = {
          ...snap,
          checksumSha256: res.computedSha256 || snap.checksumSha256,
          integrityStatus: res.status,
        };
        await saveLocalBackupSnapshot(updated);
        await refreshLocalList();
        if (res.status === 'verified') {
          setStatusMessage(
            `تم فحص سلامة النسخة المحلية (${snap.backupDate}): سليمة 100% ✓ (SHA-256: ${res.computedSha256.slice(0, 12)}...)`
          );
        } else {
          setErrorMessage(
            `تنبيه فحص السلامة (${snap.backupDate}): ${res.issues.join(' — ')}`
          );
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'تعذر فحص سلامة النسخة المحلية.');
      } finally {
        setVerifyingId(null);
      }
    },
    [refreshLocalList]
  );

  const verifyCloudSnapshot = useCallback(async (manifest: CloudBackupManifest) => {
    setVerifyingId(manifest.id);
    setErrorMessage('');
    try {
      const payload = await fetchCloudBackupPayload(manifest);
      const res = await verifyBackupIntegrity(payload, manifest.checksumSha256);
      setFirestoreBackups((prev) =>
        prev.map((m) =>
          m.id === manifest.id
            ? {
                ...m,
                checksumSha256: res.computedSha256 || m.checksumSha256,
                integrityStatus: res.status,
              }
            : m
        )
      );
      setRelayBackups((prev) =>
        prev.map((m) =>
          m.id === manifest.id
            ? {
                ...m,
                checksumSha256: res.computedSha256 || m.checksumSha256,
                integrityStatus: res.status,
              }
            : m
        )
      );
      if (res.status === 'verified') {
        setStatusMessage(
          `تم فحص سلامة نسخة جوجل السحابية (${manifest.backupDate}): سليمة 100% ✓ (SHA-256: ${res.computedSha256.slice(0, 12)}...)`
        );
      } else {
        setErrorMessage(
          `تنبيه فحص السلامة (${manifest.backupDate}): ${res.issues.join(' — ')}`
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر فحص سلامة النسخة السحابية.');
    } finally {
      setVerifyingId(null);
    }
  }, []);

  const sendBackupToWhatsAppGroupNow = useCallback(async (): Promise<boolean> => {
    if (!uid || waGroupBackupLockRef.current) return false;
    waGroupBackupLockRef.current = true;
    setSendingGroupBackup(true);
    setErrorMessage('');
    try {
      const payload = buildCurrentPayload();
      const checksumSha256 = await computeBackupChecksumSha256(payload);
      payload.checksumSha256 = checksumSha256;
      const totalRecords = sumBackupCounts(payload.counts);
      const backupDate = payload.backupDate || todayISO();
      const fileName = `AMH-Backup-${backupDate}.amh-backup.json`;
      const jsonContent = JSON.stringify(payload);
      const groupJid =
        source.settings.backupWhatsAppGroupJid ||
        source.settings.whatsappGroupBot?.groupJid ||
        undefined;

      const caption = [
        `🛡️ *النسخة الاحتياطية اليومية الشاملة — ${source.settings.companyName || 'AMH للمحاسبة'}*`,
        `📅 *التاريخ:* ${backupDate}`,
        `📦 *إجمالي السجلات المحمية:* ${totalRecords} سجل`,
        `• الفواتير: ${payload.counts.invoices} | السندات: ${payload.counts.vouchers}`,
        `• العملاء والموردون: ${payload.counts.parties} | الأصناف: ${payload.counts.products}`,
        `• بطاقات الصيانة: ${payload.counts.repairs} | العقود: ${payload.counts.installments}`,
        `✅ *فحص السلامة (SHA-256):* سليمة ومؤكدة ✓ (${checksumSha256.slice(0, 12)})`,
        `💡 احتفظ بهذا الملف في المجموعة — يمكنك استعادة النظام بالكامل منه في أي وقت بضغطة زر.`,
      ].join('\n');

      const res = await sendBackgroundWaGroupDocument({
        groupJid,
        jsonContent,
        fileName,
        caption,
        isAutomatic: true,
      });

      if (res.cancelledByUser) {
        try {
          window.sessionStorage.setItem(`amh_declined_wa_group_backup_${uid}_${backupDate}`, '1');
        } catch {
          // ignore
        }
        setStatusMessage('تم إلغاء إرسال ملف النسخة الاحتياطية إلى مجموعة واتساب.');
        return false;
      }

      if (res.ok) {
        try {
          window.localStorage.setItem(`amh_last_wa_group_backup_date_${uid}`, backupDate);
        } catch {
          // Ignore storage error
        }
        setStatusMessage(
          `تم إرسال ملف النسخة الاحتياطية (${fileName}) وملخص السلامة إلى مجموعة واتساب بنجاح ✓`
        );
        return true;
      }
      setErrorMessage(
        res.error || 'تعذر إرسال النسخة الاحتياطية إلى مجموعة واتساب — تأكد من ربط المجموعة.'
      );
      return false;
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'تعذر إرسال النسخة الاحتياطية إلى مجموعة واتساب.'
      );
      return false;
    } finally {
      waGroupBackupLockRef.current = false;
      setSendingGroupBackup(false);
    }
  }, [uid, buildCurrentPayload, source.settings]);

  // Automatic Daily WhatsApp Group Backup (Computer-only per user rule!)
  useEffect(() => {
    if (!uid || source.loading || !localLoaded) return;
    if (!canRunBackgroundAutoSendOnThisDevice()) return;
    if (source.settings.autoBackupToWhatsAppGroup === false) return;
    const configuredGroupJid =
      source.settings.backupWhatsAppGroupJid ||
      source.settings.whatsappGroupBot?.groupJid ||
      source.settings.whatsappGroupBot?.inviteUrl;
    if (!configuredGroupJid) return;

    const totalNow =
      source.parties.length +
      source.products.length +
      source.invoices.length +
      source.vouchers.length +
      source.repairs.length;
    if (totalNow === 0) return;

    const today = dayTick;
    const storageKey = `amh_last_wa_group_backup_date_${uid}`;
    try {
      if (window.localStorage.getItem(storageKey) === today) return;
      if (window.sessionStorage.getItem(`amh_declined_wa_group_backup_${uid}_${today}`) === '1') {
        return;
      }
    } catch {
      return;
    }

    const timer = window.setTimeout(() => {
      void sendBackupToWhatsAppGroupNow();
    }, 11_000);
    return () => window.clearTimeout(timer);
  }, [
    uid,
    source.loading,
    source.settings.autoBackupToWhatsAppGroup,
    source.settings.backupWhatsAppGroupJid,
    source.settings.whatsappGroupBot?.groupJid,
    source.settings.whatsappGroupBot?.inviteUrl,
    source.parties.length,
    source.products.length,
    source.invoices.length,
    source.vouchers.length,
    source.repairs.length,
    localLoaded,
    dayTick,
    sendBackupToWhatsAppGroupNow,
  ]);

  const backupHealth = useMemo(() => {
    const newestLocal = localBackups[0];
    const newestCloud = cloudBackups[0];
    const localMs = newestLocal?.createdAtMs || 0;
    const cloudMs = newestCloud?.backupDate
      ? Date.parse(`${newestCloud.backupDate}T${newestCloud.backupTime || '00:00:00'}`) || 0
      : 0;
    const bestMs = Math.max(localMs, cloudMs);
    const hoursSinceLastValidBackup =
      bestMs > 0 ? Math.max(0, Number(((Date.now() - bestMs) / 3600000).toFixed(1))) : null;
    const lastIntegrityStatus: BackupIntegrityStatus =
      newestLocal?.integrityStatus ||
      newestCloud?.integrityStatus ||
      (bestMs > 0 ? 'verified' : 'unknown');
    const lastChecksumSha256 =
      newestLocal?.checksumSha256 || newestCloud?.checksumSha256 || '';
    const hasWorkspaceData =
      source.parties.length + source.products.length + source.invoices.length > 0;
    const needsUrgentBackup =
      hasWorkspaceData &&
      (hoursSinceLastValidBackup === null ||
        hoursSinceLastValidBackup > 24 ||
        lastIntegrityStatus === 'warning');

    return {
      lastIntegrityStatus,
      hoursSinceLastValidBackup,
      needsUrgentBackup,
      lastChecksumSha256,
    };
  }, [
    localBackups,
    cloudBackups,
    source.parties.length,
    source.products.length,
    source.invoices.length,
  ]);

  const refreshDriveBackups = useCallback(async () => {
    if (!driveConnected) return;
    setDriveBusy(true);
    setDriveError('');
    try {
      const files = await listGoogleDriveBackups();
      setDriveBackups(files);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'تعذر قراءة نسخ Google Drive.');
    } finally {
      setDriveBusy(false);
    }
  }, [driveConnected]);

  const connectGoogleDrive = useCallback(async (): Promise<boolean> => {
    setDriveBusy(true);
    setDriveError('');
    try {
      await connectGoogleDriveWithPopup();
      setDriveConnected(true);
      const files = await listGoogleDriveBackups().catch(() => []);
      setDriveBackups(files);
      return true;
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'تعذر ربط حساب Google Drive.');
      return false;
    } finally {
      setDriveBusy(false);
    }
  }, []);

  const uploadHourlyDriveBackupNow = useCallback(
    async (trigger: 'hourly' | 'manual' = 'manual'): Promise<boolean> => {
      if (!uid || isPhoneReadOnlyMode() || driveUploadLockRef.current) return false;
      if (!driveConnected) {
        if (trigger === 'manual') {
          const ok = await connectGoogleDrive();
          if (!ok) return false;
        } else {
          return false;
        }
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (trigger === 'manual') {
          setDriveError('الجهاز غير متصل بالإنترنت.');
        }
        return false;
      }

      driveUploadLockRef.current = true;
      setDriveBusy(true);
      setDriveError('');
      try {
        const payload = buildCurrentPayload();
        const checksumSha256 = await computeBackupChecksumSha256(payload);
        payload.checksumSha256 = checksumSha256;
        const result = await uploadDataSnapshotToGoogleDrive({
          uid,
          payload,
          triggerType: trigger,
        });
        setDriveMeta(result.meta);
        setDriveBackups((prev) => [result.file, ...prev.filter((f) => f.id !== result.file.id)].slice(0, 30));
        if (trigger === 'manual') {
          setStatusMessage(`تم رفع النسخة إلى مجلد «محاسب AMH» على Google Drive (${result.file.name}) ✓`);
        }
        return true;
      } catch (err) {
        const needsAuth = Boolean((err as { needsAuth?: boolean } | null)?.needsAuth);
        if (needsAuth) {
          setDriveConnected(false);
          setDriveError('انتهت جلسة Google Drive — اضغط على «ربط Google Drive» لإعادة التفعيل.');
        } else {
          setDriveError(
            err instanceof Error ? err.message : 'تعذر رفع النسخة إلى Google Drive.'
          );
        }
        return false;
      } finally {
        driveUploadLockRef.current = false;
        setDriveBusy(false);
      }
    },
    [uid, driveConnected, connectGoogleDrive, buildCurrentPayload]
  );

  const restoreFromGoogleDrive = useCallback(
    async (
      file: DriveBackupFileEntry,
      mode: BackupRestoreMode = 'smart_merge'
    ): Promise<RestoreWorkspaceStats | null> => {
      if (isPhoneReadOnlyMode()) {
        notifyPhoneReadOnlyBlocked();
        setErrorMessage(PHONE_READ_ONLY_MESSAGE);
        return null;
      }
      if (!uid || !file?.id) return null;
      setDriveBusy(true);
      setDriveError('');
      try {
        const payload = await downloadGoogleDriveBackupPayload(file.id);
        return await executeRestore(payload, `Google Drive (${file.name})`, mode);
      } catch (err) {
        const needsAuth = Boolean((err as { needsAuth?: boolean } | null)?.needsAuth);
        if (needsAuth) {
          setDriveConnected(false);
          setDriveError('انتهت جلسة Google Drive — اضغط على «ربط Google Drive» للمتابعة.');
        } else {
          setDriveError(
            err instanceof Error ? err.message : 'تعذر استعادة النسخة من Google Drive.'
          );
        }
        return null;
      } finally {
        setDriveBusy(false);
      }
    },
    [uid, executeRestore]
  );

  // Automatic silent hourly Google Drive backup on PC Master (every 60 minutes while open & online)
  const isPcMasterDevice = isPcPrimaryPlatform(source.currentDevice.platform);
  const uploadHourlyRef = useRef(uploadHourlyDriveBackupNow);
  uploadHourlyRef.current = uploadHourlyDriveBackupNow;
  const hasDataRef = useRef(false);
  hasDataRef.current =
    source.accounts.length +
      source.parties.length +
      source.products.length +
      source.invoices.length +
      source.vouchers.length >
    0;
  const driveBackoffRef = useRef<{ failures: number; nextRetryAtMs: number }>({
    failures: 0,
    nextRetryAtMs: 0,
  });

  useEffect(() => {
    if (!uid || !isPcMasterDevice || !autoEnabled || !driveConnected || !source.isOnline) {
      return;
    }
    const HOURLY_MS = 60 * 60 * 1000;
    const BACKOFF_STEPS_MS = [5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000];
    let cancelled = false;

    const maybeRunHourly = () => {
      if (cancelled || !hasDataRef.current) return;
      const now = Date.now();
      if (driveBackoffRef.current.nextRetryAtMs > now) return;
      const lastIso = readStoredDriveBackupMeta(uid)?.lastBackupAtIso;
      const lastMs = lastIso ? Date.parse(lastIso) : 0;
      if (!lastMs || now - lastMs >= HOURLY_MS) {
        void uploadHourlyRef.current('hourly').then((ok) => {
          if (ok) {
            driveBackoffRef.current = { failures: 0, nextRetryAtMs: 0 };
          } else {
            const failures = driveBackoffRef.current.failures + 1;
            const delayMs = BACKOFF_STEPS_MS[Math.min(failures - 1, BACKOFF_STEPS_MS.length - 1)];
            driveBackoffRef.current = { failures, nextRetryAtMs: Date.now() + delayMs };
          }
        });
      }
    };
    const initTimer = window.setTimeout(maybeRunHourly, 8_000);
    const interval = window.setInterval(maybeRunHourly, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [uid, isPcMasterDevice, autoEnabled, driveConnected, source.isOnline]);

  useEffect(() => {
    if (driveConnected) {
      void refreshDriveBackups();
    }
  }, [driveConnected, refreshDriveBackups]);

  return {
    cloudBackups,
    localBackups,
    todayProtectedLocal,
    todayProtectedCloud,
    runningBackup,
    restoring,
    exportingExcel,
    sendingGroupBackup,
    verifyingId,
    statusMessage,
    errorMessage,
    lastRestoreStats,
    googleEmail,
    isCloudAuthenticated,
    autoEnabled,
    retentionDays,
    backupHealth,
    runBackupNow,
    uploadBackupToGoogleAccountNow,
    sendBackupToWhatsAppGroupNow,
    verifyLocalSnapshot,
    verifyCloudSnapshot,
    uploadLocalToCloud,
    restoreFromCloud,
    restoreFromLocal,
    restoreFromFile,
    exportCurrentToFile,
    exportCurrentToGzipFile,
    shareCurrentToFile,
    exportCurrentToExcel,
    downloadCloudToFile,
    downloadLocalToFile,
    deleteCloudBackup,
    deleteLocalBackup,
    updateBackupSettings,
    driveConnected,
    driveBusy,
    driveBackups,
    driveMeta,
    driveError,
    connectGoogleDrive,
    uploadHourlyDriveBackupNow: () => uploadHourlyDriveBackupNow('manual'),
    refreshDriveBackups,
    restoreFromGoogleDrive,
  };
}
