import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Camera,
  CheckCircle2,
  FileText,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  AlertTriangle,
} from 'lucide-react';
import {
  DevicePermissionsSnapshot,
  isWakeLockPreferenceEnabled,
  PermissionStateValue,
  readDevicePermissionsSnapshot,
  requestAllRequiredDevicePermissions,
  requestCameraPermission,
  requestNotificationsPermission,
  requestPersistentStoragePermission,
  setScreenWakeLockEnabled,
} from '../lib/devicePermissions';

interface Props {
  compact?: boolean;
}

function statusBadge(state: PermissionStateValue) {
  if (state === 'granted') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3" />
        مفعّل
      </span>
    );
  }
  if (state === 'denied') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-md bg-red-50 text-red-700 border border-red-200">
        <AlertTriangle className="w-3 h-3" />
        مرفوض من الجهاز
      </span>
    );
  }
  if (state === 'unsupported') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-md bg-slate-100 text-slate-600 border border-slate-200">
        بديل تلقائي
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-md bg-amber-50 text-amber-800 border border-amber-200">
      بانتظار السماح
    </span>
  );
}

export function DevicePermissionsPanel({ compact = false }: Props) {
  const [snapshot, setSnapshot] = useState<DevicePermissionsSnapshot | null>(null);
  const [wakePref, setWakePref] = useState<boolean>(() => isWakeLockPreferenceEnabled());
  const [busyAll, setBusyAll] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await readDevicePermissionsSnapshot();
    setSnapshot(next);
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const handleRequestAll = async () => {
    setBusyAll(true);
    setFeedback(null);
    try {
      const res = await requestAllRequiredDevicePermissions({ enableWakeLock: wakePref });
      setSnapshot(res.snapshot);
      setFeedback(res.summary);
    } finally {
      setBusyAll(false);
    }
  };

  const handleSingle = async (key: 'camera' | 'notifications' | 'storage') => {
    setBusyKey(key);
    setFeedback(null);
    try {
      if (key === 'camera') {
        const res = await requestCameraPermission();
        setFeedback(
          res === 'granted'
            ? 'تم السماح بإذن الكاميرا — قارئ الباركود وIMEI جاهز للعمل الفوري.'
            : res === 'denied'
            ? 'تم رفض إذن الكاميرا من المتصفح/الهاتف — يرجى تفعيله من إعدادات التطبيق.'
            : 'تعذر التحقق من الكاميرا على هذا الجهاز.'
        );
      } else if (key === 'notifications') {
        const res = await requestNotificationsPermission();
        setFeedback(
          res === 'granted'
            ? 'تم تفعيل إشعارات الجهاز لتنبيهات الديون والنسخ الاحتياطي اليومي.'
            : res === 'denied'
            ? 'تم حظر الإشعارات في إعدادات الجهاز — يمكنك تفعيلها من إعدادات المتصفح/التطبيق.'
            : 'الإشعارات غير متاحة حالياً على هذا المتصفح.'
        );
      } else {
        const res = await requestPersistentStoragePermission();
        setFeedback(
          res === 'granted'
            ? 'تم تأمين التخزين المحلي الدائم — لن يحذف الجهاز بياناتك أو النسخ الاحتياطية.'
            : 'التخزين المحلي يعمل بصورة قياسية على هذا المتصفح.'
        );
      }
      await refresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleWakeLock = async () => {
    const next = !wakePref;
    setWakePref(next);
    await setScreenWakeLockEnabled(next);
    await refresh();
    setFeedback(
      next
        ? 'تم تفعيل منع إغلاق الشاشة تلقائياً أثناء العمل والجرد.'
        : 'تم إيقاف منع إغلاق الشاشة التلقائي.'
    );
  };

  return (
    <div className="bg-white border border-sky-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">
              أذونات الجهاز واستقرار التطبيق وحفظ الواجهة
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              امنح التطبيق جميع الأذونات المطلوبة بضغطة واحدة (الكاميرا للباركود، التخزين الدائم
              للأوفلاين، الإشعارات، ومشاركة ملفات PDF).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAll}
            onClick={() => void handleRequestAll()}
            className="px-3.5 py-2 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>
              {busyAll ? 'جارٍ تفعيل الأذونات...' : 'السماح بجميع الأذونات المطلوبة الآن'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            title="تحديث حالة الأذونات"
            className="p-2 text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'md:grid-cols-2'} gap-3`}>
        {/* Camera Permission */}
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Camera className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                <span>الكاميرا (قراءة الباركود وIMEI)</span>
                {snapshot && statusBadge(snapshot.camera)}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                لمسح باركود الأصناف وأرقام IMEI مباشرة في المخزون والفواتير.
              </p>
            </div>
          </div>
          {snapshot?.camera !== 'granted' && snapshot?.camera !== 'unsupported' && (
            <button
              type="button"
              disabled={busyKey === 'camera'}
              onClick={() => void handleSingle('camera')}
              className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-sky-500 text-slate-800 rounded-lg whitespace-nowrap shrink-0"
            >
              {busyKey === 'camera' ? '...' : 'سماح'}
            </button>
          )}
        </div>

        {/* Persistent Storage Permission */}
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <HardDrive className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                <span>التخزين المحلي الدائم (أوفلاين)</span>
                {snapshot && statusBadge(snapshot.persistentStorage)}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                يحمي بياناتك ونسخك اليومية ومسودة الفواتير من الحذف التلقائي.
                {snapshot && snapshot.storageUsageMb !== null && snapshot.storageQuotaMb !== null && (
                  <span className="font-mono-num mr-1 text-slate-600" dir="ltr">
                    ({snapshot.storageUsageMb} / {snapshot.storageQuotaMb} MB)
                  </span>
                )}
              </p>
            </div>
          </div>
          {snapshot?.persistentStorage !== 'granted' &&
            snapshot?.persistentStorage !== 'unsupported' && (
              <button
                type="button"
                disabled={busyKey === 'storage'}
                onClick={() => void handleSingle('storage')}
                className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-emerald-500 text-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                {busyKey === 'storage' ? '...' : 'تأمين'}
              </button>
            )}
        </div>

        {/* Notifications Permission */}
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Bell className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                <span>الإشعارات والتنبيهات</span>
                {snapshot && statusBadge(snapshot.notifications)}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                لتنبيهات مواعيد تحصيل الديون وتأكيد النسخ الاحتياطي اليومي.
              </p>
            </div>
          </div>
          {snapshot?.notifications !== 'granted' && snapshot?.notifications !== 'unsupported' && (
            <button
              type="button"
              disabled={busyKey === 'notifications'}
              onClick={() => void handleSingle('notifications')}
              className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-amber-500 text-slate-800 rounded-lg whitespace-nowrap shrink-0"
            >
              {busyKey === 'notifications' ? '...' : 'تفعيل'}
            </button>
          )}
        </div>

        {/* PDF Direct Share + Screen Wake Lock */}
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                <span>إرسال ومشاركة ملفات PDF</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3" />
                  {snapshot?.pdfFileShare === 'granted' ? 'مشاركة مباشرة' : 'تحميل + واتساب'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                إرسال الفواتير والسندات وبطاقات الصيانة وكشوف الحساب كملفات PDF حقيقية.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Screen Wake Lock & Session Persistence Guarantees */}
      <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 text-[11px] text-slate-600">
        <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
          <input
            type="checkbox"
            checked={wakePref}
            onChange={() => void handleToggleWakeLock()}
            className="w-4 h-4 accent-sky-700"
          />
          <Sun className="w-3.5 h-3.5 text-amber-500" />
          <span>إبقاء الشاشة نشطة أثناء الجرد والفوترة (منع القفل التلقائي)</span>
        </label>
        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>حفظ تلقائي للواجهة النشطة ومسودة الفاتورة عند الخروج والعودة</span>
        </span>
      </div>
    </div>
  );
}
