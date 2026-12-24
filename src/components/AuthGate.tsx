import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  ShieldCheck,
  Smartphone,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  isDesktopLocalExe,
  isLocalhostMobileApp,
  isNativeMobileWebView,
  isSetupDesktopExeRuntime,
  signInWithGoogle,
  signInWithGoogleTokens,
} from '../lib/firebase';
import { isPhoneDevice } from '../lib/appMode';
import { decodeDesktopPairingCode } from '../lib/desktopPairing';
import {
  launchExternalChromeAuth,
  pollMobileAuthBridgeSession,
  startDesktopAuthBridgeSession,
  startMobileAuthBridgeSession,
  type MobileAuthBridgeSession,
} from '../lib/mobileAuthBridge';
import { saveCachedUserSession } from '../lib/offlineAuth';
import { suppressBeforeUnloadTemporarily } from '../lib/navigationSafety';
import { useOnlineStatus } from '../hooks/usePWAInstall';

interface Props {
  bridgeAuthError?: string | null;
}

const MOBILE_BRIDGE_STORAGE_KEY = 'amh_mobile_bridge_session_v1';

function loadPersistedBridgeSession(): MobileAuthBridgeSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MOBILE_BRIDGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MobileAuthBridgeSession;
    if (
      !parsed ||
      !parsed.bridgeOrigin ||
      !parsed.chromeFallbackUrl ||
      Date.now() > Number(parsed.expiresAt || 0)
    ) {
      window.localStorage.removeItem(MOBILE_BRIDGE_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function persistBridgeSession(session: MobileAuthBridgeSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      window.localStorage.setItem(MOBILE_BRIDGE_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(MOBILE_BRIDGE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function AuthGate({ bridgeAuthError }: Props) {
  const isEmbeddedDesktop = isDesktopLocalExe();
  const isSetupDesktop = isSetupDesktopExeRuntime();
  const isMobileApp = isNativeMobileWebView();
  const isLocalhostMobile = isLocalhostMobileApp();
  const isPhone = isPhoneDevice();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(bridgeAuthError || null);
  const [showPairingBox, setShowPairingBox] = useState<boolean>(
    isEmbeddedDesktop || isLocalhostMobile
  );
  const [pairingCode, setPairingCode] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingSuccess, setPairingSuccess] = useState<string | null>(null);
  const [copiedBridgeUrl, setCopiedBridgeUrl] = useState(false);
  const [activeBridgeSession, setActiveBridgeSession] =
    useState<MobileAuthBridgeSession | null>(() => loadPersistedBridgeSession());
  const completingRelayRef = useRef(false);
  const authPopupRef = useRef<Window | null>(null);
  const isOnline = useOnlineStatus();

  const updateActiveBridgeSession = useCallback((next: MobileAuthBridgeSession | null) => {
    persistBridgeSession(next);
    setActiveBridgeSession(next);
  }, []);

  const completeLoginWithBridgeTokens = useCallback(
    async (tokens: { idToken?: string; accessToken?: string }) => {
      if (completingRelayRef.current) return;
      if (!tokens.idToken && !tokens.accessToken) return;
      completingRelayRef.current = true;
      setPairingBusy(true);
      setError(null);
      try {
        const cred = await signInWithGoogleTokens(
          tokens.idToken || null,
          tokens.accessToken || null
        );
        if (cred?.user) {
          saveCachedUserSession(cred.user);
        }
        setPairingSuccess('تم تسجيل الدخول وربط حسابك السحابي بنجاح! جارٍ فتح التطبيق...');
        updateActiveBridgeSession(null);
        try {
          authPopupRef.current?.close();
        } catch {
          // Ignore close errors
        }
        authPopupRef.current = null;
      } catch (signErr) {
        const msg = signErr instanceof Error ? signErr.message : '';
        setError(
          msg
            ? `تعذر تفعيل جلسة Google: ${msg}`
            : 'تعذر تفعيل جلسة Google. أعد المحاولة مرة أخرى.'
        );
        updateActiveBridgeSession(null);
      } finally {
        completingRelayRef.current = false;
        setPairingBusy(false);
        setBusy(false);
      }
    },
    [updateActiveBridgeSession]
  );

  // Listen for instant postMessage token delivery from the HTTPS DesktopAuthBridge popup
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBridgeMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; idToken?: string; accessToken?: string; email?: string }
        | null
        | undefined;
      if (!data || data.type !== 'AMH_AUTH_BRIDGE_TOKENS') return;
      try {
        const parsedOrigin = new URL(event.origin);
        const matchesActive =
          activeBridgeSession?.bridgeOrigin &&
          event.origin.replace(/\/+$/, '') === activeBridgeSession.bridgeOrigin.replace(/\/+$/, '');
        const isTrustedRunApp =
          parsedOrigin.protocol === 'https:' && parsedOrigin.hostname.endsWith('.run.app');
        if (!matchesActive && !isTrustedRunApp) return;
      } catch {
        return;
      }
      if (data.idToken || data.accessToken) {
        void completeLoginWithBridgeTokens({
          idToken: data.idToken,
          accessToken: data.accessToken,
        });
      }
    };
    window.addEventListener('message', handleBridgeMessage);
    return () => {
      window.removeEventListener('message', handleBridgeMessage);
    };
  }, [activeBridgeSession, completeLoginWithBridgeTokens]);

  // Automatic background poller when waiting for external browser / popup Google Sign-In
  useEffect(() => {
    if (!activeBridgeSession) return;
    let cancelled = false;

    const checkSessionOnce = async () => {
      if (cancelled || completingRelayRef.current) return;
      if (Date.now() > activeBridgeSession.expiresAt) {
        updateActiveBridgeSession(null);
        setBusy(false);
        return;
      }
      if (!activeBridgeSession.sid || !activeBridgeSession.pollSecret) {
        return;
      }
      try {
        const result = await pollMobileAuthBridgeSession(activeBridgeSession);
        if (cancelled) return;
        if (result.status === 'expired') {
          updateActiveBridgeSession(null);
          setBusy(false);
          return;
        }
        if (result.status === 'ready' && result.tokens) {
          await completeLoginWithBridgeTokens(result.tokens);
        }
      } catch {
        // Keep polling on transient network hiccup
      }
    };

    void checkSessionOnce();
    const intervalId = window.setInterval(() => {
      void checkSessionOnce();
    }, 1300);

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void checkSessionOnce();
      }
    };

    window.addEventListener('focus', handleResume);
    window.addEventListener('pageshow', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pageshow', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [activeBridgeSession, completeLoginWithBridgeTokens, updateActiveBridgeSession]);

  const handleOpenMobileChromeAuthBridge = async (forceAccountPicker = false) => {
    if (!isOnline) {
      setError('الجهاز غير متصل بالإنترنت — النظام يعمل بالبيانات السحابية فقط، يرجى الاتصال بالإنترنت لتسجيل الدخول.');
      return;
    }

    setBusy(true);
    setError(null);
    setShowPairingBox(true);
    try {
      const session = await startMobileAuthBridgeSession(forceAccountPicker);
      updateActiveBridgeSession(session);
      launchExternalChromeAuth(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setError(
        msg ||
          'تعذر فتح متصفح Chrome لتسجيل الدخول. يمكنك الدخول برمز الربط السحابي (AMH-PAIR) بالأسفل.'
      );
      setBusy(false);
    }
  };

  const handleOpenDesktopAuthBridge = async (forceAccountPicker = false) => {
    if (!isOnline) {
      setError(
        'الجهاز غير متصل بالإنترنت حالياً — يرجى الاتصال بالإنترنت لتسجيل الدخول السحابي.'
      );
      return;
    }

    setError(null);
    setBusy(true);

    // Open popup synchronously inside user click gesture so Edge/Chrome never block it
    let popup: Window | null = null;
    try {
      popup = window.open(
        'about:blank',
        'amh_desktop_google_auth',
        'width=540,height=700,menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes'
      );
      if (popup) {
        authPopupRef.current = popup;
        try {
          popup.document.write(
            '<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#111214;color:#F0CF65;font-family:Tahoma,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;"><div style="text-align:center"><h2>AMH السحابي</h2><p style="color:#cbd5e1;font-size:14px;">جارٍ فتح بوابة تسجيل الدخول عبر Google...</p></div></body></html>'
          );
          popup.document.close();
        } catch {
          // Ignore document write errors
        }
      }
    } catch {
      popup = null;
    }

    try {
      const session = await startDesktopAuthBridgeSession(forceAccountPicker);
      updateActiveBridgeSession(session);

      if (popup && !popup.closed) {
        popup.location.href = session.chromeFallbackUrl;
        popup.focus();
      } else {
        // If popup was blocked, navigate directly (DesktopAuthBridge returns straight back to localhost:45731 with hash tokens)
        suppressBeforeUnloadTemporarily(6000);
        window.location.href = session.chromeFallbackUrl;
      }
    } catch (err) {
      try {
        popup?.close();
      } catch {
        // Ignore
      }
      const msg = err instanceof Error ? err.message : '';
      setShowPairingBox(true);
      setError(
        msg ||
          'تعذر فتح بوابة Google السحابية. استخدم «رمز الربط السحابي AMH-PAIR» بالأسفل لتفعيل حسابك.'
      );
      setBusy(false);
    }
  };

  const handleDirectGoogleLogin = async (forceAccountPicker = false) => {
    if (!isOnline) {
      setError(
        'الجهاز غير متصل بالإنترنت حالياً — النظام يعمل بالبيانات السحابية فقط لضمان التطابق الكامل بين الهاتف والكمبيوتر.'
      );
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const cred = await signInWithGoogle(forceAccountPicker);
      if (cred?.user) {
        saveCachedUserSession(cred.user);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        /unauthorized-domain|operation-not-allowed|internal-error|disallowed_useragent|popup-blocked|operation-not-supported/i.test(
          msg
        )
      ) {
        setShowPairingBox(true);
        setError(
          isMobileApp || isPhone
            ? 'متصفح التطبيق الداخلي منع نافذة Google المباشرة. اضغط زر «تسجيل الدخول عبر Chrome» بالأسفل لإتمام الربط السحابي تلقائياً.'
            : 'تعذر فتح نافذة Google المباشرة على هذا النطاق المحلي. اضغط زر «فتح نافذة Google السحابية الآمنة» أدناه أو استخدم رمز الربط AMH-PAIR.'
        );
      } else if (/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
        setError('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية. اضغط مرة أخرى للمحاولة.');
      } else {
        setError(msg || 'تعذر تسجيل الدخول عبر حساب Google. حاول مجدداً.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrimaryLogin = (forceAccountPicker = false) => {
    if (isMobileApp || isLocalhostMobile) {
      void handleOpenMobileChromeAuthBridge(forceAccountPicker);
      return;
    }
    if (isSetupDesktop) {
      void handleOpenDesktopAuthBridge(forceAccountPicker);
      return;
    }
    void handleDirectGoogleLogin(forceAccountPicker);
  };

  const handleCopyBridgeUrl = async () => {
    if (!activeBridgeSession?.chromeFallbackUrl) return;
    try {
      await navigator.clipboard.writeText(activeBridgeSession.chromeFallbackUrl);
      setCopiedBridgeUrl(true);
      window.setTimeout(() => setCopiedBridgeUrl(false), 2500);
    } catch {
      // Ignore clipboard error
    }
  };

  const handlePairingSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setError('يرجى التأكد من اتصال الجهاز بالإنترنت لتفعيل رمز الربط السحابي.');
      return;
    }
    const decoded = decodeDesktopPairingCode(pairingCode);
    if (!decoded.ok || !decoded.payload) {
      setError(decoded.error || 'رمز الربط غير صالح.');
      return;
    }
    setPairingBusy(true);
    setError(null);
    setPairingSuccess(null);
    try {
      const cred = await signInWithGoogleTokens(
        decoded.payload.idToken || null,
        decoded.payload.accessToken || null
      );
      if (cred?.user) {
        saveCachedUserSession(cred.user);
      }
      setPairingSuccess('تم ربط حسابك السحابي بنجاح! جارٍ فتح مساحة عمل AMH...');
      setPairingCode('');
      updateActiveBridgeSession(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setError(
        /expired|invalid|credential/i.test(msg)
          ? 'انتهت صلاحية رمز الربط أو تم استخدامه مسبقاً. يرجى إنشاء رمز ربط جديد ولصقه هنا.'
          : msg || 'تعذر تفعيل رمز الربط. تأكد من الاتصال بالإنترنت وأعد المحاولة.'
      );
    } finally {
      setPairingBusy(false);
    }
  };

  const capabilities = [
    {
      icon: Cloud,
      title: 'بيانات سحابية 100% ومزامنة فورية',
      desc: 'جميع الفواتير والسندات والديون والمخزون محفوظة على السحابة مباشرة بتطابق تام بين الهاتف والكمبيوتر.',
    },
    {
      icon: FileText,
      title: 'فوترة آلية وسندات وتحويل بين الصناديق',
      desc: 'إصدار الفواتير وسندات القبض والصرف والتحويل المباشر بين الصناديق والمحافظ مع الطباعة الحرارية وA4.',
    },
    {
      icon: Smartphone,
      title: 'تتبع الأرقام التسلسلية IMEI والضمان',
      desc: 'ربط كل هاتف برقمه التسلسلي من الشراء حتى البيع والضمان ومرتجعات الصيانة.',
    },
    {
      icon: Wrench,
      title: 'ورشة الصيانة وتحصيل الديون',
      desc: 'بطاقات الصيانة وتحصيل الديون بواجهة المحاسب سوفت مع تواصل فوري عبر واتساب والمكالمات.',
    },
    {
      icon: BarChart3,
      title: 'محاسبة مزدوجة القيد وتقارير دقيقة',
      desc: 'شجرة حسابات، كشوفات حساب متعددة العملات، إقفال الوردية، وميزان المراجعة.',
    },
  ];

  const isWaitingDesktopBridge = activeBridgeSession?.clientType === 'windows-exe';

  return (
    <div className="min-h-screen bg-[#111214] flex flex-col justify-between" dir="rtl">
      <header className="border-b border-[#D4AF37]/30 bg-[#181A1E]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg btn-gold flex items-center justify-center font-mono font-extrabold text-sm tracking-tight shrink-0">
              AMH
            </div>
            <div className="min-w-0">
              <span className="font-display text-sm sm:text-lg font-bold text-[#F0CF65] block leading-tight truncate">
                AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها
              </span>
              <span className="text-[11px] text-slate-400 block truncate">
                النظام المحاسبي السحابي المتكامل
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handlePrimaryLogin(false)}
            disabled={busy || pairingBusy || !isOnline}
            className="btn-gold px-4 py-2 text-xs sm:text-sm rounded-xl transition-all disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {busy ? 'جارٍ الدخول...' : 'دخول Google السحابي'}
          </button>
        </div>
      </header>

      <main className="amh-tab-reveal max-w-6xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
        {/* Login Card FIRST on Mobile */}
        <div className="lg:col-span-5 order-1 lg:order-2">
          <div className="amh-card border rounded-2xl p-4 sm:p-6 space-y-3.5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/40 text-[#D9B23B] flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 leading-tight">
                  {isMobileApp
                    ? 'الدخول السحابي — تطبيق الهاتف'
                    : isEmbeddedDesktop
                    ? 'الدخول السحابي — نسخة الكمبيوتر'
                    : 'تسجيل الدخول السحابي إلى AMH'}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {isMobileApp
                    ? 'سجّل الدخول بحساب Google عبر Chrome لفتح بياناتك السحابية ومزامنتها لحظياً مع الكمبيوتر.'
                    : 'سجّل الدخول بحساب Google للوصول المباشر إلى قاعدة البيانات السحابية الموحدة بين الهاتف والكمبيوتر.'}
                </p>
              </div>
            </div>

            {!isOnline && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <WifiOff className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>
                  الجهاز غير متصل بالإنترنت حالياً. يرجى الاتصال بالإنترنت للوصول إلى البيانات السحابية.
                </span>
              </div>
            )}

            {/* Waiting for Cloud Bridge Banner (Desktop Setup EXE & Android APK) */}
            {activeBridgeSession && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-2">
                <div className="flex items-center gap-2 font-bold text-emerald-800">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-emerald-600" />
                  <span>
                    {isWaitingDesktopBridge
                      ? 'بانتظار إتمام تسجيل الدخول في نافذة Google...'
                      : 'بانتظار إتمام تسجيل الدخول في متصفح Chrome...'}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-900 leading-relaxed">
                  {isWaitingDesktopBridge
                    ? 'اختر حساب Google في النافذة المفتوحة (أو انسخ الرابط وافتحه في متصفحك Chrome/Edge) وسيُفتح حسابك هنا تلقائياً خلال ثانية.'
                    : 'أكمل اختيار حسابك في Chrome ثم ارجع إلى هذا التطبيق وسيتم فتح حسابك السحابي تلقائياً خلال لحظة.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {isWaitingDesktopBridge ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleOpenDesktopAuthBridge(false)}
                        className="flex-1 py-2 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>إعادة فتح نافذة Google</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyBridgeUrl()}
                        className="py-2 px-2.5 bg-white border border-emerald-300 text-emerald-900 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        {copiedBridgeUrl ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedBridgeUrl ? 'تم النسخ' : 'نسخ الرابط'}</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => launchExternalChromeAuth(activeBridgeSession)}
                      className="flex-1 py-2 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>إعادة فتح Chrome</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      updateActiveBridgeSession(null);
                      setBusy(false);
                    }}
                    className="py-2 px-2.5 bg-white border border-emerald-300 text-emerald-900 rounded-lg text-[11px] font-bold"
                  >
                    إلغاء الانتظار
                  </button>
                </div>
              </div>
            )}

            {/* Primary Cloud Google Sign-In Button */}
            {isMobileApp || isLocalhostMobile ? (
              <button
                type="button"
                onClick={() => void handleOpenMobileChromeAuthBridge(false)}
                disabled={!isOnline || pairingBusy}
                className="w-full min-h-[46px] py-2.5 px-4 btn-gold rounded-xl text-sm font-extrabold transition-all flex items-center justify-center gap-2 disabled:opacity-60 shadow-sm"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span>
                  {activeBridgeSession
                    ? 'فتح متصفح Chrome لإكمال الدخول'
                    : 'تسجيل الدخول بحساب Google عبر Chrome'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handlePrimaryLogin(false)}
                disabled={busy || pairingBusy || !isOnline}
                className="w-full min-h-[46px] py-2.5 px-4 btn-gold rounded-xl text-sm font-extrabold transition-all flex items-center justify-center gap-3 disabled:opacity-60 shadow-sm"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.68 3.2 12.17 3.2 7.21 3.2 3.2 7.21 3.2 12.5s4.01 9.3 8.97 9.3c5.18 0 8.62-3.64 8.62-8.77 0-.59-.07-1.26-.44-1.93z"
                  />
                </svg>
                <span>
                  {busy ? 'جارٍ الاتصال بالسحابة...' : 'تسجيل الدخول بحساب Google السحابي'}
                </span>
              </button>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed space-y-2">
                <div>{error}</div>
                {(isMobileApp || isPhone) && isOnline ? (
                  <button
                    type="button"
                    onClick={() => void handleOpenMobileChromeAuthBridge(false)}
                    className="w-full py-2 px-3 btn-gold rounded-lg text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>تسجيل الدخول عبر متصفح الهاتف (Chrome)</span>
                  </button>
                ) : (
                  isEmbeddedDesktop &&
                  isOnline && (
                    <button
                      type="button"
                      onClick={() => void handleOpenDesktopAuthBridge(false)}
                      className="w-full py-2 px-3 btn-gold rounded-lg text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>فتح نافذة Google السحابية الآمنة</span>
                    </button>
                  )
                )}
              </div>
            )}

            {pairingSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{pairingSuccess}</span>
              </div>
            )}

            {/* Cloud Sync Pairing Box (AMH-PAIR) */}
            {showPairingBox && (
              <div className="p-3 rounded-xl amh-card-sub border space-y-2">
                <form onSubmit={(e) => void handlePairingSignIn(e)} className="space-y-2">
                  <div className="flex items-start gap-2">
                    <KeyRound className="w-4 h-4 text-[#D9B23B] shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-slate-900">
                        الدخول السريع برمز الربط السحابي (AMH-PAIR)
                      </div>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        {isMobileApp
                          ? 'إذا لم يفتح تلقائياً من Chrome، الصق رمز الربط السحابي هنا:'
                          : 'أنشئ رمز ربط من جهازك الآخر ثم الصقه هنا لتفعيل حسابك السحابي:'}
                      </p>
                    </div>
                  </div>

                  <textarea
                    rows={1}
                    dir="ltr"
                    value={pairingCode}
                    onChange={(e) => setPairingCode(e.target.value)}
                    placeholder="AMH-PAIR-..."
                    className="w-full px-3 py-2 text-xs font-mono-num rounded-lg border resize-none"
                  />

                  <button
                    type="submit"
                    disabled={pairingBusy || !pairingCode.trim() || !isOnline}
                    className="w-full min-h-[40px] py-2 px-4 btn-gold rounded-lg text-xs font-extrabold transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {pairingBusy ? 'جارٍ تفعيل الحساب...' : 'تفعيل الدخول برمز الربط'}
                    </span>
                  </button>
                </form>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-center pt-0.5">
              {isOnline && (
                <button
                  type="button"
                  onClick={() => handlePrimaryLogin(true)}
                  disabled={pairingBusy}
                  className="text-xs text-slate-500 hover:text-[#D9B23B] underline disabled:opacity-50"
                >
                  استخدام حساب Google آخر
                </button>
              )}
              {!showPairingBox && (
                <button
                  type="button"
                  onClick={() => setShowPairingBox(true)}
                  className="text-xs text-[#D9B23B] hover:underline font-bold"
                >
                  الدخول برمز الربط (AMH-PAIR)
                </button>
              )}
            </div>

            <div className="pt-2.5 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
              <span>بيانات سحابية فقط</span>
              <span>·</span>
              <span>تطابق لحظي بين الهاتف والكمبيوتر</span>
            </div>
          </div>
        </div>

        {/* Capabilities Column SECOND on Mobile */}
        <div className="lg:col-span-7 order-2 lg:order-1 space-y-5">
          <p className="text-sm font-semibold text-[#F0CF65]">
            نظام محاسبي سحابي متكامل لقطاع الهواتف الذكية وتحصيل الديون
          </p>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#F3EFE6] leading-snug">
            إدارة سحابية دقيقة للمحاسبة، الفوترة، السندات، وتحصيل الديون
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
            يوفر نظام <strong className="text-[#F0CF65] font-semibold">AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها</strong> تجربة
            سلسة ومخصصة لكل من الهاتف والكمبيوتر مع حفظ سحابي موحد وفوري.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
            {capabilities.map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.title}
                  className="amh-interactive-card bg-[#181A1E] border border-[#343842] hover:border-[#D9B23B]/55 rounded-xl p-4 space-y-1.5"
                >
                  <div className="flex items-center gap-2 text-[#F3EFE6] font-semibold text-sm">
                    <Icon className="w-4 h-4 text-[#F0CF65] shrink-0" />
                    <span>{cap.title}</span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{cap.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </main>

      <footer className="border-t border-[#343842] bg-[#181A1E]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 text-xs text-slate-400 flex items-center justify-between gap-2">
          <span className="truncate">AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها</span>
          <span className="font-mono-num shrink-0">2026</span>
        </div>
      </footer>
    </div>
  );
}
