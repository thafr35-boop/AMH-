import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDaysISO,
  InstallmentContract,
  Invoice,
  RepairCard,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import {
  buildDailyReportWhatsAppCaption,
  DailyReportExecutionResult,
  DailyReportPrefs,
  DEFAULT_DAILY_REPORT_WHATSAPP,
  deleteSavedDailyPdf,
  downloadSavedPdfRecord,
  extractDailyReportData,
  generateSaveAndSendDailyReport,
  listSavedDailyPdfs,
  loadDailyReportPrefs,
  saveDailyPdfToDeviceVault,
  saveDailyReportPrefs,
  SavedDailyPdfRecord,
} from '../lib/dailyReportPdf';
import { sendBackgroundWaDocument } from '../lib/whatsappBackgroundClient';
import { isPhoneDevice } from '../lib/appMode';
import { DEFAULT_AUTO_SCHEDULE_SETTINGS, normalizeAutoScheduleSettings } from '../types/amh';

export interface DailyReportSchedulerSource {
  invoices: Invoice[];
  repairs: RepairCard[];
  vouchers: Voucher[];
  installments: InstallmentContract[];
  settings: WorkspaceSettings;
  loading: boolean;
  saveSettings?: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
}

export interface DailyReportController {
  prefs: DailyReportPrefs;
  savedReports: SavedDailyPdfRecord[];
  running: boolean;
  statusBanner: { kind: 'info' | 'success' | 'warning'; text: string; whatsappUrl?: string } | null;
  clearBanner: () => void;
  updatePrefs: (patch: Partial<DailyReportPrefs>) => void;
  refreshArchive: () => Promise<void>;
  runReportForDate: (
    dateISO: string,
    options: { downloadToDevice: boolean; sendToWhatsApp: boolean; allowInteractiveFallback?: boolean }
  ) => Promise<DailyReportExecutionResult | null>;
  downloadArchiveItem: (rec: SavedDailyPdfRecord) => void;
  resendArchiveItemToWhatsApp: (rec: SavedDailyPdfRecord) => Promise<void>;
  deleteArchiveItem: (id: string) => Promise<void>;
}

function isPastScheduleTime(scheduleTime: string, now: Date): boolean {
  const normalized = !scheduleTime || scheduleTime === '24:00' ? '23:59' : scheduleTime;
  const [hh, mm] = normalized.split(':').map((n) => parseInt(n, 10));
  const targetMinutes = Math.min(
    23 * 60 + 59,
    (Number.isFinite(hh) ? hh : 23) * 60 + (Number.isFinite(mm) ? mm : 59)
  );
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  return currentMinutes >= targetMinutes;
}

export function useDailyReportScheduler(
  ownerId: string | null,
  source: DailyReportSchedulerSource
): DailyReportController {
  const safeOwner = ownerId || 'default';
  const [prefs, setPrefs] = useState<DailyReportPrefs>(() =>
    loadDailyReportPrefs(safeOwner, source.settings.managerReminderPhone || DEFAULT_DAILY_REPORT_WHATSAPP)
  );
  const [savedReports, setSavedReports] = useState<SavedDailyPdfRecord[]>([]);
  const [running, setRunning] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'info' | 'success' | 'warning';
    text: string;
    whatsappUrl?: string;
  } | null>(null);

  const lockRef = useRef(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  // Reload prefs when user changes
  useEffect(() => {
    setPrefs(
      loadDailyReportPrefs(
        safeOwner,
        source.settings.managerReminderPhone || DEFAULT_DAILY_REPORT_WHATSAPP
      )
    );
  }, [safeOwner, source.settings.managerReminderPhone]);

  // Sync schedule & settings from cloud WorkspaceSettings.autoSchedule (Phone edits time -> Computer receives)
  const cloudAuto = source.settings.autoSchedule;
  useEffect(() => {
    if (!cloudAuto) return;
    setPrefs((prev) => {
      const targetPhone =
        cloudAuto.dailyReportTargetPhone || prev.targetPhone || DEFAULT_DAILY_REPORT_WHATSAPP;
      if (
        prev.enabled === cloudAuto.dailyReportEnabled &&
        prev.scheduleTime === cloudAuto.dailyReportScheduleTime &&
        prev.targetPhone === targetPhone &&
        prev.autoDownloadFile === cloudAuto.dailyReportAutoDownload
      ) {
        return prev;
      }
      const next: DailyReportPrefs = {
        ...prev,
        enabled: cloudAuto.dailyReportEnabled,
        scheduleTime: cloudAuto.dailyReportScheduleTime,
        targetPhone,
        autoDownloadFile: cloudAuto.dailyReportAutoDownload,
      };
      saveDailyReportPrefs(safeOwner, next);
      return next;
    });
  }, [
    safeOwner,
    cloudAuto?.dailyReportEnabled,
    cloudAuto?.dailyReportScheduleTime,
    cloudAuto?.dailyReportTargetPhone,
    cloudAuto?.dailyReportAutoDownload,
  ]);

  const refreshArchive = useCallback(async () => {
    if (!ownerId) {
      setSavedReports([]);
      return;
    }
    const list = await listSavedDailyPdfs(ownerId);
    setSavedReports(list);
  }, [ownerId]);

  useEffect(() => {
    void refreshArchive();
  }, [refreshArchive]);

  const updatePrefs = useCallback(
    (patch: Partial<DailyReportPrefs>) => {
      const prev = prefsRef.current;
      // Policy: scheduleTime can ONLY be modified on Phone
      const requestedSchedule =
        patch.scheduleTime !== undefined && isPhoneDevice()
          ? patch.scheduleTime === '24:00'
            ? '23:59'
            : patch.scheduleTime
          : prev.scheduleTime || '23:59';
      const next: DailyReportPrefs = {
        ...prev,
        ...patch,
        scheduleTime: requestedSchedule,
        targetPhone:
          patch.targetPhone !== undefined
            ? patch.targetPhone
            : prev.targetPhone || DEFAULT_DAILY_REPORT_WHATSAPP,
      };
      prefsRef.current = next;
      setPrefs(next);
      saveDailyReportPrefs(safeOwner, next);

      const syncableChanged =
        (patch.enabled !== undefined && patch.enabled !== prev.enabled) ||
        (patch.scheduleTime !== undefined && isPhoneDevice() && next.scheduleTime !== prev.scheduleTime) ||
        (patch.targetPhone !== undefined && next.targetPhone !== prev.targetPhone) ||
        (patch.autoDownloadFile !== undefined && patch.autoDownloadFile !== prev.autoDownloadFile);
      if (syncableChanged && sourceRef.current.saveSettings) {
        void sourceRef.current.saveSettings({
          autoSchedule: normalizeAutoScheduleSettings({
            ...(sourceRef.current.settings.autoSchedule || DEFAULT_AUTO_SCHEDULE_SETTINGS),
            dailyReportEnabled: next.enabled,
            dailyReportScheduleTime: next.scheduleTime,
            dailyReportTargetPhone: next.targetPhone,
            dailyReportAutoDownload: next.autoDownloadFile,
          }),
        });
      }
    },
    [safeOwner]
  );

  const runReportForDate = useCallback(
    async (
      dateISO: string,
      options: { downloadToDevice: boolean; sendToWhatsApp: boolean; allowInteractiveFallback?: boolean }
    ): Promise<DailyReportExecutionResult | null> => {
      if (!ownerId || lockRef.current) return null;
      lockRef.current = true;
      setRunning(true);
      setStatusBanner({
        kind: 'info',
        text: options.sendToWhatsApp
          ? `جارٍ تجهيز ملف PDF المفصّل لتاريخ ${dateISO} وحفظه على الجهاز وإرساله إلى واتساب ${prefsRef.current.targetPhone}...`
          : `جارٍ تجهيز وحفظ ملف PDF المفصّل لتاريخ ${dateISO} على الجهاز...`,
      });

      try {
        const cur = sourceRef.current;
        const result = await generateSaveAndSendDailyReport({
          ownerId,
          dateISO,
          invoices: cur.invoices,
          repairs: cur.repairs,
          vouchers: cur.vouchers,
          installments: cur.installments,
          settings: cur.settings,
          downloadToDevice: options.downloadToDevice,
          sendToWhatsApp: options.sendToWhatsApp,
          targetPhone: prefsRef.current.targetPhone || DEFAULT_DAILY_REPORT_WHATSAPP,
          allowInteractiveFallback: options.allowInteractiveFallback,
        });

        await refreshArchive();

        if (
          result.savedLocally ||
          result.whatsappMethod === 'background_pdf' ||
          result.whatsappMethod === 'native_share'
        ) {
          updatePrefs({
            lastSentDates: {
              ...prefsRef.current.lastSentDates,
              [dateISO]: new Date().toISOString(),
            },
          });
        }

        setStatusBanner({
          kind: result.ok ? 'success' : 'warning',
          text: result.message,
          whatsappUrl: result.whatsappUrl,
        });
        return result;
      } catch (err) {
        setStatusBanner({
          kind: 'warning',
          text:
            err instanceof Error
              ? `تعذر تجهيز التقرير اليومي: ${err.message}`
              : 'تعذر تجهيز التقرير اليومي حالياً.',
        });
        return null;
      } finally {
        lockRef.current = false;
        setRunning(false);
      }
    },
    [ownerId, refreshArchive, updatePrefs]
  );

  // Automatic Daily Scheduler — runs strictly on Computer (!isPhoneDevice())
  useEffect(() => {
    if (!ownerId || source.loading || !prefs.enabled || isPhoneDevice()) return;

    const checkAndDispatch = async () => {
      if (isPhoneDevice()) return;
      if (lockRef.current) return;
      const curPrefs = prefsRef.current;
      if (!curPrefs.enabled) return;
      const curSource = sourceRef.current;
      if (curSource.loading) return;

      const now = new Date();
      const today = todayISO();
      const yesterday = addDaysISO(today, -1);

      const candidates: string[] = [];
      // Catch up yesterday if not saved/sent yet and has movements
      if (!curPrefs.lastSentDates[yesterday]) {
        const yData = extractDailyReportData(yesterday, curSource);
        if (yData.totalMovementsCount > 0) {
          candidates.push(yesterday);
        }
      }
      // Today at or after scheduled closing time (default 23:59 — last minute of the day)
      if (!curPrefs.lastSentDates[today] && isPastScheduleTime(curPrefs.scheduleTime, now)) {
        const tData = extractDailyReportData(today, curSource);
        if (tData.totalMovementsCount > 0 || curPrefs.includeEmptyDays) {
          candidates.push(today);
        }
      }

      if (candidates.length === 0) return;

      const targetDate = candidates[0];
      // Mark attempted date immediately in memory so it doesn't loop every 15s if WA is disconnected
      const attemptKey = `amh_daily_auto_attempt_${safeOwner}_${targetDate}`;
      try {
        if (window.sessionStorage.getItem(attemptKey) === '1') return;
        window.sessionStorage.setItem(attemptKey, '1');
      } catch {
        // ignore
      }

      await runReportForDate(targetDate, {
        downloadToDevice: curPrefs.autoDownloadFile,
        sendToWhatsApp: true,
        allowInteractiveFallback: false,
      });
    };

    const initialTimer = window.setTimeout(() => {
      void checkAndDispatch();
    }, 5000);
    const interval = window.setInterval(() => {
      void checkAndDispatch();
    }, 15_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [ownerId, safeOwner, source.loading, prefs.enabled, prefs.scheduleTime, runReportForDate]);

  const downloadArchiveItem = useCallback((rec: SavedDailyPdfRecord) => {
    downloadSavedPdfRecord(rec);
    setStatusBanner({
      kind: 'success',
      text: `تم تحميل ملف ${rec.filename} المحفوظ إلى جهازك ✓`,
    });
  }, []);

  const resendArchiveItemToWhatsApp = useCallback(
    async (rec: SavedDailyPdfRecord) => {
      if (lockRef.current) return;
      lockRef.current = true;
      setRunning(true);
      const targetPhone = prefsRef.current.targetPhone || DEFAULT_DAILY_REPORT_WHATSAPP;
      setStatusBanner({
        kind: 'info',
        text: `جارٍ إرسال ملف ${rec.filename} إلى واتساب ${targetPhone}...`,
      });
      try {
        const report = extractDailyReportData(rec.dateISO, sourceRef.current);
        const caption = buildDailyReportWhatsAppCaption(report, sourceRef.current.settings);
        const res = await sendBackgroundWaDocument(
          targetPhone,
          rec.blob,
          rec.filename,
          caption,
          sourceRef.current.settings.whatsappCountryCode || '967',
          {
            title: `هل تريد إرسال التقرير اليومي (${rec.dateISO}) عبر واتساب؟`,
            recipientLabel: `+${targetPhone}`,
          }
        );
        if (res.cancelledByUser) {
          setStatusBanner({
            kind: 'info',
            text: `تم إلغاء إرسال الملف ${rec.filename} بناءً على اختيارك.`,
          });
        } else if (res.ok) {
          await saveDailyPdfToDeviceVault({
            ...rec,
            whatsappSentAt: new Date().toISOString(),
            whatsappPhone: res.phone,
          });
          await refreshArchive();
          setStatusBanner({
            kind: 'success',
            text: `✓ تم إرسال ملف ${rec.filename} بالخلفية إلى واتساب ${res.phone} بنجاح`,
          });
        } else {
          setStatusBanner({
            kind: 'warning',
            text: `تعذر إرسال الملف بالخلفية: ${res.error || 'تأكد من ربط واتساب بالخلفية في الإعدادات'}`,
          });
        }
      } finally {
        lockRef.current = false;
        setRunning(false);
      }
    },
    [refreshArchive]
  );

  const deleteArchiveItem = useCallback(
    async (id: string) => {
      await deleteSavedDailyPdf(id);
      await refreshArchive();
      setStatusBanner({
        kind: 'info',
        text: 'تم حذف نسخة PDF المحددة من أرشيف الجهاز.',
      });
    },
    [refreshArchive]
  );

  return {
    prefs,
    savedReports,
    running,
    statusBanner,
    clearBanner: () => setStatusBanner(null),
    updatePrefs,
    refreshArchive,
    runReportForDate,
    downloadArchiveItem,
    resendArchiveItemToWhatsApp,
    deleteArchiveItem,
  };
}
