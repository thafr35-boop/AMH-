import { useEffect, useState } from 'react';
import { Download, Laptop, Smartphone, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface Props {
  compact?: boolean;
  onOpenDownloadsCenter?: () => void;
}

export function PWAInstallButton({ compact = false, onOpenDownloadsCenter }: Props) {
  const { isInstallable, isInstalled, isIOS, isAndroid, isWindows, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-xs'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        <span>
          {isAndroid
            ? 'تثبيت التطبيق على الهاتف'
            : isWindows
            ? 'تثبيت النظام على الويندوز'
            : 'تثبيت التطبيق مباشرة'}
        </span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Smartphone className="w-3.5 h-3.5 text-sky-700" />
          <span>تثبيت على آيفون</span>
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            dir="rtl"
          >
            <div className="w-full max-w-sm rounded-xl bg-white border border-slate-200 p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900">
                  تثبيت AMH للمحاسبة على آيفون / آيباد
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-slate-700 space-y-2 list-decimal pr-4 leading-relaxed">
                <li>
                  اضغط على زر <strong>المشاركة (Share)</strong> في شريط متصفح Safari بالأسفل.
                </li>
                <li>
                  اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                </li>
                <li>
                  اضغط <strong>إضافة (Add)</strong> ليظهر التطبيق كأيقونة مستقلة بكامل الشاشة.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                حسناً
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (onOpenDownloadsCenter && !compact) {
    return (
      <button
        type="button"
        onClick={onOpenDownloadsCenter}
        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100 whitespace-nowrap shrink-0"
      >
        {isWindows ? <Laptop className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
        <span>تثبيت APK / EXE</span>
      </button>
    );
  }

  return null;
}

export function OfflineIndicator({
  hasPendingWrites: _hasPendingWrites = false,
}: {
  hasPendingWrites?: boolean;
}) {
  const isOnline = useOnlineStatus();
  const [notifiedOffline, setNotifiedOffline] = useState(false);

  useEffect(() => {
    if (!isOnline && !notifiedOffline) {
      setNotifiedOffline(true);
      void import('../lib/systemNotifications').then(({ dispatchSystemBarNotification }) => {
        dispatchSystemBarNotification(
          'وضع العمل بدون إنترنت — AMH',
          'يتم حفظ جميع الحركات محلياً على الجهاز وستُرفع تلقائياً فور عودة الشبكة.',
          { kind: 'warning', tag: 'amh-offline-status' }
        );
      });
    } else if (isOnline && notifiedOffline) {
      setNotifiedOffline(false);
      void import('../lib/systemNotifications').then(({ dispatchSystemBarNotification }) => {
        dispatchSystemBarNotification(
          'عاد الاتصال بالإنترنت — AMH',
          'تم استعادة الاتصال وجارٍ مزامنة البيانات تلقائياً.',
          { kind: 'success', tag: 'amh-offline-status' }
        );
      });
    }
  }, [isOnline, notifiedOffline]);

  return null;
}
