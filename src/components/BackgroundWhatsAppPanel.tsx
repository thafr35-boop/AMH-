import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Link2,
  Loader2,
  Lock,
  MessageCircle,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Unlink,
  Unlock,
  Zap,
} from 'lucide-react';
import {
  BackgroundWaStatus,
  OPEN_BG_WA_LINKER_EVENT,
  connectBackgroundWa,
  disconnectBackgroundWa,
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  isEmbeddedDesktopWaClient,
  setStrictBackgroundWaOnly,
  subscribeBackgroundWaStatus,
  subscribeStrictBackgroundWaOnly,
  updateDesktopWaCloudOrigin,
} from '../lib/whatsappBackgroundClient';

interface Props {
  defaultPhone?: string;
  selectedOrDueCount?: number;
  sendingBatch?: boolean;
  onSendBatchSilent?: () => void;
  compact?: boolean;
  defaultExpanded?: boolean;
  panelId?: string;
}

const WA_LINK_LOCK_KEY = 'amh_wa_permanent_lock_v1';

function loadLinkLock(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(WA_LINK_LOCK_KEY);
    return raw !== 'false'; // Default LOCKED so user can never accidentally log out
  } catch {
    return true;
  }
}

export function BackgroundWhatsAppPanel({
  defaultPhone = '+967771418679',
  selectedOrDueCount = 0,
  sendingBatch = false,
  onSendBatchSilent,
  compact = false,
  defaultExpanded = false,
  panelId = 'amh-bg-whatsapp-panel',
}: Props) {
  const [status, setStatus] = useState<BackgroundWaStatus>(() => getCachedBackgroundWaStatus());
  const [strictBgOnly, setStrictBgOnly] = useState<boolean>(() => getStrictBackgroundWaOnly());
  const [linkLocked, setLinkLocked] = useState<boolean>(() => loadLinkLock());
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [highlightAttention, setHighlightAttention] = useState(false);
  const [pairingPhone, setPairingPhone] = useState(defaultPhone);
  const [busyAction, setBusyAction] = useState<'pairing' | 'qr' | 'reconnect' | 'disconnect' | 'saveUrl' | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnectFailed, setDisconnectFailed] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [customCloudUrl, setCustomCloudUrl] = useState('');
  const [cloudUrlFeedback, setCloudUrlFeedback] = useState<string | null>(null);
  const isExeClient = isEmbeddedDesktopWaClient();

  const toggleLinkLock = (locked: boolean) => {
    setLinkLocked(locked);
    if (locked) setConfirmDisconnect(false);
    try {
      window.localStorage.setItem(WA_LINK_LOCK_KEY, locked ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (defaultPhone && !pairingPhone) {
      setPairingPhone(defaultPhone);
    }
  }, [defaultPhone, pairingPhone]);

  useEffect(() => {
    const unsub = subscribeBackgroundWaStatus(setStatus);
    const unsubStrict = subscribeStrictBackgroundWaOnly(setStrictBgOnly);
    void fetchBackgroundWaStatus();
    return () => {
      unsub();
      unsubStrict();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRequestExpand = () => {
      setExpanded(true);
      setHighlightAttention(true);
      window.setTimeout(() => setHighlightAttention(false), 3200);
    };
    window.addEventListener(OPEN_BG_WA_LINKER_EVENT, onRequestExpand);
    return () => window.removeEventListener(OPEN_BG_WA_LINKER_EVENT, onRequestExpand);
  }, []);

  // Poll status every 2s while actively linking, restoring, or awaiting pairing/QR code
  useEffect(() => {
    const waitingForAuthCode =
      (status.status === 'pairing' && !status.pairingCode) ||
      (status.status === 'qr' && !status.qrDataUrl) ||
      status.status === 'connecting' ||
      Boolean(status.reconnecting);
    if (status.connected || (!waitingForAuthCode && !(expanded && !status.lastError))) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchBackgroundWaStatus();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [
    expanded,
    status.connected,
    status.status,
    status.reconnecting,
    status.pairingCode,
    status.qrDataUrl,
    status.lastError,
  ]);

  const handleRequestPairingCode = async (forceReset = false) => {
    setBusyAction('pairing');
    setDisconnectFailed(false);
    setExpanded(true);
    try {
      await connectBackgroundWa({
        pairingPhone: pairingPhone.trim() || defaultPhone,
        reset: forceReset || (status.hasSavedSession && !status.connected),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestQr = async (forceReset = false) => {
    setBusyAction('qr');
    setDisconnectFailed(false);
    setExpanded(true);
    try {
      await connectBackgroundWa({
        reset: forceReset || (status.hasSavedSession && !status.connected),
        forceQr: true,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleResumeSavedSession = async () => {
    setBusyAction('reconnect');
    setDisconnectFailed(false);
    try {
      const next = await connectBackgroundWa({ reset: false });
      if (!next.lastError && !next.connected) {
        await fetchBackgroundWaStatus();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async (forceLocalClear = false) => {
    setBusyAction('disconnect');
    setConfirmDisconnect(false);
    try {
      const result = await disconnectBackgroundWa({ forceLocalClear });
      if (result.ok) {
        setDisconnectFailed(false);
        setExpanded(true);
      } else {
        setDisconnectFailed(true);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveCloudUrl = async () => {
    setBusyAction('saveUrl');
    setCloudUrlFeedback(null);
    try {
      const saved = await updateDesktopWaCloudOrigin(customCloudUrl);
      if (!saved.ok) {
        setCloudUrlFeedback(saved.error || 'تعذر حفظ رابط الخادم.');
        return;
      }
      setCloudUrlFeedback('تم حفظ رابط الخادم المنشور ✓ جارٍ التحقق من الاتصال...');
      await fetchBackgroundWaStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code.replace(/-/g, ''));
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const isActivelyRestoring =
    !status.connected &&
    status.hasSavedSession &&
    status.status !== 'qr' &&
    status.status !== 'pairing' &&
    (busyAction === 'reconnect' ||
      ((status.status === 'connecting' || Boolean(status.reconnecting)) && !status.lastError));

  const isSavedPaused =
    !status.connected &&
    status.hasSavedSession &&
    status.status !== 'qr' &&
    status.status !== 'pairing' &&
    !isActivelyRestoring;

  return (
    <div
      id={panelId}
      className={`rounded-2xl border-2 transition-all ${
        compact ? 'p-3' : 'p-3.5 sm:p-4'
      } ${
        status.connected
          ? 'bg-emerald-50/90 border-emerald-400'
          : isActivelyRestoring
          ? 'bg-teal-50/90 border-teal-400'
          : isSavedPaused
          ? 'bg-amber-50/90 border-amber-400'
          : highlightAttention
          ? 'bg-amber-50 border-amber-500 ring-4 ring-amber-200'
          : 'bg-sky-50/90 border-sky-300'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              status.connected
                ? 'bg-emerald-600 text-white'
                : isActivelyRestoring
                ? 'bg-teal-600 text-white'
                : isSavedPaused
                ? 'bg-amber-500 text-slate-950'
                : 'bg-sky-700 text-white'
            }`}
          >
            {status.connected ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : isActivelyRestoring ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : isSavedPaused ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <Zap className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={`${compact ? 'text-xs' : 'text-sm'} font-bold text-slate-900`}>
                الإرسال الصامت لواتساب بالخلفية (ربط دائم مقفل ضد الخروج)
              </h2>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-md inline-flex items-center gap-1 ${
                  status.connected
                    ? 'bg-emerald-600 text-white'
                    : isActivelyRestoring
                    ? 'bg-teal-600 text-white'
                    : isSavedPaused
                    ? 'bg-amber-500 text-slate-950'
                    : status.status === 'connecting' ||
                      status.status === 'qr' ||
                      status.status === 'pairing'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {status.connected ? (
                  <>
                    <Cloud className="w-3 h-3" />
                    <span>
                      متصل بشكل دائم ({status.connectedPhone || 'نشط'})
                      {status.cloudBacked ? ' • محفوظ سحابياً ✓' : ''}
                    </span>
                  </>
                ) : isActivelyRestoring ? (
                  <span>جارٍ استعادة الربط الدائم تلقائياً...</span>
                ) : isSavedPaused ? (
                  <span>الربط محفوظ ({status.connectedPhone || 'مرتبطة'}) • غير متصل حالياً</span>
                ) : status.status === 'pairing' ? (
                  <span>بانتظار إدخال رمز الربط في واتساب</span>
                ) : status.status === 'qr' ? (
                  <span>بانتظار مسح رمز QR</span>
                ) : status.status === 'connecting' ? (
                  <span>جارٍ الاتصال...</span>
                ) : (
                  <span>غير مربوط بعد</span>
                )}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 leading-relaxed">
              {status.connected
                ? `الربط محفوظ سحابياً ومقفل ضد الخروج ويعمل على الكمبيوتر والهاتف بدون فصل (أُرسل ${status.sentTotal} رسالة في هذه الجلسة).`
                : isActivelyRestoring
                ? `جلستك المحفوظة (${status.connectedPhone || 'مرتبطة'}) قيد التنشيط التلقائي في الخلفية بدون الحاجة لإعادة المسح.`
                : isSavedPaused
                ? `جلستك المحفوظة (${status.connectedPhone || 'مرتبطة'}) آمنة ولن تُمسح — تعذر الاتصال بالخادم حالياً. راجع السبب أدناه أو اضغط «تنشيط الاتصال الآن».`
                : 'اربط رقم واتسابك مرة واحدة فقط (برمز 8 أرقام على نفس الهاتف أو رمز QR)، وسيُحفظ الربط سحابياً ليبقى ثابتاً في الكمبيوتر والهاتف دائماً.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {status.connected && onSendBatchSilent && selectedOrDueCount > 0 && (
            <button
              type="button"
              disabled={sendingBatch}
              onClick={onSendBatchSilent}
              className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap"
            >
              {sendingBatch ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>
                {sendingBatch
                  ? 'جارٍ الإرسال التلقائي بالخلفية...'
                  : `إرسال صامت بالخلفية الآن (${selectedOrDueCount})`}
              </span>
            </button>
          )}

          {!status.connected && !status.hasSavedSession && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  setExpanded(true);
                  void handleRequestPairingCode(false);
                }}
                className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap"
              >
                {busyAction === 'pairing' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>ربط واتساب الآن</span>
              </button>

              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="px-3 py-2 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-xl inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{expanded ? 'إخفاء خيارات الربط (QR / رمز)' : 'ربط برمز جديد أو QR'}</span>
              </button>
            </>
          )}

          {(status.connected || status.hasSavedSession) && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleResumeSavedSession()}
                title="تنشيط وتحديث اتصال واتساب المحفوظ بالخلفية بدون مسح الجلسة"
                className={`px-3 py-2 text-xs font-bold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap ${
                  status.connected
                    ? 'bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                }`}
              >
                {busyAction === 'reconnect' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{status.connected ? 'تحديث الاتصال' : 'تنشيط الاتصال الآن'}</span>
              </button>

              {!status.connected && status.hasSavedSession && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="px-3 py-2 text-xs font-bold bg-sky-700 hover:bg-sky-800 text-white rounded-xl inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{expanded ? 'إخفاء توليد الكود' : 'توليد كود جديد (QR / رمز)'}</span>
                </button>
              )}

              {linkLocked ? (
                <button
                  type="button"
                  onClick={() => toggleLinkLock(false)}
                  title="الربط مقفل ضد الخروج بالخطأ — اضغط لفتح القفل فقط إذا أردت فصل الرقم وإعادة الربط يدوياً"
                  className="px-3 py-2 text-xs font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border border-emerald-300 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>الربط مقفل (ثابت دائماً)</span>
                </button>
              ) : confirmDisconnect ? (
                <div className="inline-flex flex-wrap items-center gap-1.5 bg-red-50 border border-red-300 rounded-xl px-2 py-1">
                  <span className="text-[11px] font-bold text-red-800">تأكيد فصل الربط نهائياً؟</span>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleDisconnect(false)}
                    className="px-2.5 py-1 text-[11px] font-bold bg-red-600 hover:bg-red-700 text-white rounded-lg inline-flex items-center gap-1"
                  >
                    {busyAction === 'disconnect' && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>نعم، فصل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDisconnect(false);
                      toggleLinkLock(true);
                    }}
                    className="px-2 py-1 text-[11px] font-semibold bg-white text-slate-700 border border-slate-200 rounded-lg"
                  >
                    إلغاء وقفل
                  </button>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleLinkLock(true)}
                    className="px-2.5 py-2 text-xs font-semibold bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-xl inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>إعادة القفل</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmDisconnect(true)}
                    className="px-3 py-2 text-xs font-semibold bg-white hover:bg-red-50 text-red-700 border border-red-200 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {busyAction === 'disconnect' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlink className="w-3.5 h-3.5" />
                    )}
                    <span>فصل الربط يدوياً</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Strict Silent-Only Guard Toggle */}
      {!compact && (
        <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none font-semibold text-slate-800">
            <input
              type="checkbox"
              checked={strictBgOnly}
              onChange={(e) => setStrictBackgroundWaOnly(e.target.checked)}
              className="w-4 h-4 rounded accent-emerald-600"
            />
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              منع فتح تطبيق واتساب نهائياً (الإرسال الصامت بالخلفية فقط — لا يفتح التطبيق حتى لو انقطع الربط)
            </span>
          </label>
          <span
            className={`px-2 py-0.5 rounded font-bold ${
              strictBgOnly ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'
            }`}
          >
            {strictBgOnly ? 'محمي: لن يفتح واتساب أبداً ✓' : 'يسمح بالفتح اليدوي احتياطياً'}
          </span>
        </div>
      )}

      {status.lastError && (
        <div className="mt-2.5 p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium space-y-2">
          <div>{status.lastError}</div>
          {(disconnectFailed || (!status.connected && status.hasSavedSession && !linkLocked)) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleDisconnect(true)}
                className="px-3 py-1.5 text-[11px] font-bold bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>فصل محلياً وتوليد كود جديد</span>
              </button>
              <span className="text-[11px] text-red-700">
                (يمسح الربط المحلي من هذا الجهاز فقط لتتمكن من توليد رمز ربط جديد فوراً)
              </span>
            </div>
          )}
          {isExeClient && /Publish|معاينة|AI Studio/i.test(status.lastError) && (
            <div className="pt-2 border-t border-red-200 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-800">
                رابط الخادم العام المنشور (اختياري — لحفظه مباشرة داخل تطبيق الويندوز بدون إعادة تثبيت):
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={customCloudUrl}
                  onChange={(e) => setCustomCloudUrl(e.target.value)}
                  placeholder="https://your-published-app.run.app"
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 text-[11px] bg-white border border-slate-300 rounded-lg text-slate-900"
                />
                <button
                  type="button"
                  disabled={busyAction !== null || !customCloudUrl.trim()}
                  onClick={() => void handleSaveCloudUrl()}
                  className="px-3 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg whitespace-nowrap"
                >
                  {busyAction === 'saveUrl' ? 'جارٍ الحفظ...' : 'حفظ وتحديث الاتصال'}
                </button>
              </div>
              {cloudUrlFeedback && (
                <div className="text-[11px] font-semibold text-emerald-800">{cloudUrlFeedback}</div>
              )}
            </div>
          )}
        </div>
      )}

      {!status.connected &&
        (expanded ||
          Boolean(status.pairingCode) ||
          Boolean(status.qrDataUrl) ||
          busyAction === 'pairing' ||
          busyAction === 'qr' ||
          status.status === 'pairing' ||
          status.status === 'qr') && (
        <div className="mt-3 pt-3 border-t border-sky-200 grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Option 1: 8-Digit Pairing Code (Best on same phone) */}
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Smartphone className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>الطريقة الأسهل على الهاتف: الربط برمز 8 أرقام</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              أدخل رقم واتسابك مع مفتاح الدولة (مثال: 967771418679) واضغط طلب الرمز، ثم افتح واتساب ← <strong>الأجهزة المرتبطة</strong> ← <strong>ربط جهاز</strong> ← <strong>الربط برقم الهاتف</strong> وأدخل الرمز.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="tel"
                dir="ltr"
                value={pairingPhone}
                onChange={(e) => setPairingPhone(e.target.value)}
                placeholder="+967771418679"
                className="flex-1 min-w-[150px] px-3 py-2 text-xs font-mono-num bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleRequestPairingCode(false)}
                className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {busyAction === 'pairing' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <MessageCircle className="w-3.5 h-3.5" />
                )}
                <span>{status.pairingCode ? 'توليد رمز جديد' : 'طلب رمز الربط'}</span>
              </button>
            </div>

            {(busyAction === 'pairing' || (status.status === 'pairing' && !status.lastError)) &&
              !status.pairingCode && (
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-300 flex items-center gap-2 text-xs font-bold text-emerald-900">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-700 shrink-0" />
                <span>جارٍ توليد رمز الربط المكون من 8 أرقام من خادم واتساب (خلال ثوانٍ)...</span>
              </div>
            )}

            {status.pairingCode && (
              <div className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-400 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-emerald-900 font-semibold">
                    أدخل هذا الرمز في واتساب الآن:
                  </div>
                  <div
                    className="text-xl font-mono font-extrabold tracking-widest text-emerald-950 mt-0.5"
                    dir="ltr"
                  >
                    {status.pairingCode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCode(status.pairingCode || '')}
                  className="px-3 py-1.5 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedCode ? 'تم النسخ ✓' : 'نسخ الرمز'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Option 2: QR Code (Best on Laptop / PC) */}
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <QrCode className="w-4 h-4 text-sky-700 shrink-0" />
                  <span>الطريقة الثانية (الكمبيوتر): مسح رمز QR</span>
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleRequestQr(false)}
                  className="px-3 py-1.5 text-xs font-bold bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {busyAction === 'qr' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{status.qrDataUrl ? 'تحديث QR' : 'عرض رمز QR'}</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                افتح واتساب على هاتفك ← <strong>الأجهزة المرتبطة</strong> ← <strong>ربط جهاز</strong> ← امسح الرمز الظاهر هنا.
              </p>
            </div>

            {status.qrDataUrl ? (
              <div className="flex flex-col items-center gap-1.5 pt-1">
                <img
                  src={status.qrDataUrl}
                  alt="رمز QR لربط واتساب بالخلفية"
                  className="w-40 h-40 rounded-xl border border-slate-200 bg-white p-1"
                />
                <span className="text-[11px] text-slate-500">
                  يتحدث تلقائياً فور المسح — لا تغلق هذه الصفحة أثناء المسح
                </span>
              </div>
            ) : busyAction === 'qr' ||
              busyAction === 'reconnect' ||
              (status.status === 'qr' && !status.lastError) ? (
              <div className="py-6 flex flex-col items-center justify-center gap-2 text-xs font-bold text-sky-900 bg-sky-50/60 border border-sky-200 rounded-xl">
                <Loader2 className="w-5 h-5 animate-spin text-sky-700" />
                <span>جارٍ توليد رمز QR الفوري...</span>
              </div>
            ) : (
              <div className="py-4 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl">
                اضغط «عرض رمز QR» لتوليد رمز الربط الفوري
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
