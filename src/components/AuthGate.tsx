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
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { applyThemeMode, getSavedThemeMode, type AmhThemeMode } from '../lib/themeMode';
import {
  formatGoogleAuthErrorArabic,
  isDesktopLocalExe,
  isLocalhostMobileApp,
  isNativeMobileWebView,
  isSetupDesktopExeRuntime,
  signInWithGoogleAndExtractTokens,
  signInWithGoogleTokens,
} from '../lib/firebase';
import { isPhoneDevice } from '../lib/appMode';
import { decodeDesktopPairingCode } from '../lib/desktopPairing';
import {
  focusDesktopExeWindow,
  launchExternalChromeAuth,
  launchExternalDesktopBrowserAuth,
  pollMobileAuthBridgeSession,
  startDesktopAuthBridgeSession,
  startMobileAuthBridgeSession,
  type MobileAuthBridgeSession,
} from '../lib/mobileAuthBridge';
import {
  getSavedCustomCloudOrigin,
  isPreviewAuthGateOrigin,
  saveCustomCloudOrigin,
} from '../lib/customCloudOrigin';
import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from '../lib/appPackager';
import { saveCachedUserSession } from '../lib/offlineAuth';
import { suppressBeforeUnloadTemporarily } from '../lib/navigationSafety';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import {
  DesktopWindowControls,
  startDesktopWindowDrag,
  toggleDesktopWindowMaximize,
} from './DesktopWindowControls';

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
      !parsed.sid ||
      !parsed.pollSecret ||
      Date.now() > Number(parsed.expiresAt || 0) ||
      (parsed.clientType === 'windows-exe' &&
        (isPreviewAuthGateOrigin(parsed.chromeFallbackUrl) ||
          !parsed.chromeFallbackUrl.includes('/desktop-auth')))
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
  const [errorSource, setErrorSource] = useState<'auth' | 'pairing'>('auth');
  const [showPairingBox, setShowPairingBox] = useState<boolean>(
    isEmbeddedDesktop || isLocalhostMobile
  );
  const [pairingCode, setPairingCode] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingSuccess, setPairingSuccess] = useState<string | null>(null);
  const [copiedBridgeUrl, setCopiedBridgeUrl] = useState(false);
  const [activeBridgeSession, setActiveBridgeSession] =
    useState<MobileAuthBridgeSession | null>(() => loadPersistedBridgeSession());
  const [showMobileCloudConfig, setShowMobileCloudConfig] = useState(false);
  const [mobileCloudUrlInput, setMobileCloudUrlInput] = useState<string>(
    () => getSavedCustomCloudOrigin() || ''
  );
  const [mobileCloudUrlMsg, setMobileCloudUrlMsg] = useState<string | null>(null);
  const [mobileCloudUrlTone, setMobileCloudUrlTone] = useState<'success' | 'warning' | 'error'>('success');
  const [themeMode, setThemeMode] = useState<AmhThemeMode>(() => getSavedThemeMode());
  const toggleAuthTheme = () => {
    const next: AmhThemeMode = themeMode === 'classic' ? 'dark-gold' : 'classic';
    applyThemeMode(next);
    setThemeMode(next);
  };
  const completingRelayRef = useRef(false);
  const authPopupRef = useRef<Window | null>(null);
  const relaunchGuardRef = useRef(0);
  const isOnline = useOnlineStatus();

  const currentMobileCloudOrigin =
    getSavedCustomCloudOrigin() || AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN;
  const mobileUsesPreviewGate = isPreviewAuthGateOrigin(currentMobileCloudOrigin);

  const updateActiveBridgeSession = useCallback((next: MobileAuthBridgeSession | null) => {
    persistBridgeSession(next);
    setActiveBridgeSession(next);
  }, []);

  const handleSaveMobileCloudUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = mobileCloudUrlInput.trim();
    if (!raw) {
      setMobileCloudUrlTone('error');
      setMobileCloudUrlMsg('أدخل رابط الخادم السحابي المنشور.');
      return;
    }
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const saved = saveCustomCloudOrigin(withProto);
    if (!saved) {
      setMobileCloudUrlTone('error');
      setMobileCloudUrlMsg('يرجى إدخال رابط https:// صحيح غير رابط معاينة داخلي.');
      return;
    }
    if (isSetupDesktop) {
      try {
        await fetch('/__amh_update_cloud', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cloudOrigin: saved }),
        });
      } catch {
        // Ignore if local update route unavailable
      }
    }
    setMobileCloudUrlInput(saved);
    updateActiveBridgeSession(null);
    const usesGate = isPreviewAuthGateOrigin(saved);
    setMobileCloudUrlTone(usesGate ? 'warning' : 'success');
    setMobileCloudUrlMsg(
      usesGate
        ? 'تم الحفظ، لكن هذا الرابط خاص بمعاينة AI Studio (يفضل رابط Publish العام).'
        : 'تم حفظ رابط الخادم السحابي بنجاح ✓ يمكنك الآن الدخول بحساب Google.'
    );
  };

  const completeLoginWithBridgeTokens = useCallback(
    async (tokens: { idToken?: string; accessToken?: string; expiresInSec?: number }) => {
      if (completingRelayRef.current) return;
      if (!tokens.idToken && !tokens.accessToken) return;
      completingRelayRef.current = true;
      setPairingBusy(true);
      setError(null);
      try {
        const cred = await signInWithGoogleTokens(
          tokens.idToken || null,
          tokens.accessToken || null,
          tokens.expiresInSec || 3600
        );
        if (cred?.user) {
          saveCachedUserSession(cred.user);
        }
        setPairingSuccess('تم تسجيل الدخول وربط حسابك السحابي بنجاح! جارٍ فتح التطبيق...');
        updateActiveBridgeSession(null);
        if (isSetupDesktop) {
          void focusDesktopExeWindow();
        }
        try {
          authPopupRef.current?.close();
        } catch {
          // Ignore close errors
        }
        authPopupRef.current = null;
      } catch (signErr) {
        setError(formatGoogleAuthErrorArabic(signErr));
        updateActiveBridgeSession(null);
      } finally {
        completingRelayRef.current = false;
        setPairingBusy(false);
        setBusy(false);
      }
    },
    [isSetupDesktop, updateActiveBridgeSession]
  );

  // Listen for instant postMessage token delivery from the HTTPS DesktopAuthBridge popup
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBridgeMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            idToken?: string;
            accessToken?: string;
            email?: string;
            expiresInSec?: number;
          }
        | null
        | undefined;
      if (!data || data.type !== 'AMH_AUTH_BRIDGE_TOKENS') return;
      try {
        const matchesActive =
          Boolean(activeBridgeSession?.bridgeOrigin) &&
          event.origin.replace(/\/+$/, '') === (activeBridgeSession?.bridgeOrigin || '').replace(/\/+$/, '');
        if (!matchesActive) return;
        if (authPopupRef.current && !authPopupRef.current.closed && event.source !== authPopupRef.current) {
          return;
        }
      } catch {
        return;
      }
      if (data.idToken || data.accessToken) {
        void completeLoginWithBridgeTokens({
          idToken: data.idToken,
          accessToken: data.accessToken,
          expiresInSec: Number(data.expiresInSec) || 3600,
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

    try {
      const session = await startDesktopAuthBridgeSession(forceAccountPicker);
      updateActiveBridgeSession(session);

      // Prefer native EXE external system-browser launcher (avoids WebView2/popup blocks & keeps EXE open)
      const openedExternally = await launchExternalDesktopBrowserAuth(session.chromeFallbackUrl);
      if (openedExternally) {
        setBusy(false);
        return;
      }

      let popup: Window | null = null;
      try {
        popup = window.open(
          session.chromeFallbackUrl,
          'amh_desktop_google_auth',
          'width=540,height=700,menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes'
        );
      } catch {
        popup = null;
      }

      if (popup && !popup.closed) {
        authPopupRef.current = popup;
        setBusy(false);
        try {
          popup.focus();
        } catch {
          // Ignore focus errors
        }
        return;
      }

      // If popup was blocked and native launcher isn't available, keep pairing/copy-link box visible;
      // only navigate the current window if there is no relay session id to poll.
      if (session.sid && session.pollSecret) {
        setShowPairingBox(true);
        setBusy(false);
        setError(
          'تعذر فتح المتصفح تلقائياً. اضغط «نسخ الرابط» بالأسفل وافتحه في Chrome/Edge لإتمام الدخول وسيعود الحساب تلقائياً.'
        );
      } else {
        suppressBeforeUnloadTemporarily(6000);
        window.location.href = session.chromeFallbackUrl;
      }
    } catch (err) {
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
      const cred = await signInWithGoogleAndExtractTokens(forceAccountPicker);
      if (cred?.user) {
        saveCachedUserSession(cred.user);
      }
    } catch (err) {
      setError(formatGoogleAuthErrorArabic(err));
      const msg = err instanceof Error ? err.message : '';
      if (
        /unauthorized-domain|operation-not-allowed|internal-error|disallowed_useragent|popup-blocked|operation-not-supported/i.test(
          msg
        )
      ) {
        setShowPairingBox(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResumeOrRefreshDesktopBridge = async (forceAccountPicker = false) => {
    if (!isOnline) {
      setError(
        'الجهاز غير متصل بالإنترنت حالياً — يرجى الاتصال بالإنترنت لتسجيل الدخول السحابي.'
      );
      return;
    }

    if (
      !forceAccountPicker &&
      activeBridgeSession?.clientType === 'windows-exe' &&
      activeBridgeSession.chromeFallbackUrl
    ) {
      if (activeBridgeSession.sid && activeBridgeSession.pollSecret) {
        try {
          const check = await pollMobileAuthBridgeSession(activeBridgeSession);
          if (check.status === 'ready' && check.tokens) {
            await completeLoginWithBridgeTokens(check.tokens);
            return;
          }
          if (check.status === 'expired') {
            updateActiveBridgeSession(null);
            await handleOpenDesktopAuthBridge(false);
            return;
          }
        } catch {
          // Transient poll error; fall through to guarded relaunch
        }
      }
      const now = Date.now();
      if (now - relaunchGuardRef.current < 1500) {
        return;
      }
      relaunchGuardRef.current = now;
      const opened = await launchExternalDesktopBrowserAuth(activeBridgeSession.chromeFallbackUrl);
      if (!opened) {
        await handleOpenDesktopAuthBridge(false);
      }
      return;
    }

    const now = Date.now();
    if (now - relaunchGuardRef.current < 1200) {
      return;
    }
    relaunchGuardRef.current = now;
    await handleOpenDesktopAuthBridge(forceAccountPicker);
  };

  const handlePrimaryLogin = (forceAccountPicker = false) => {
    setErrorSource('auth');
    if (isMobileApp || isLocalhostMobile) {
      void handleOpenMobileChromeAuthBridge(forceAccountPicker);
      return;
    }
    if (isSetupDesktop) {
      void handleResumeOrRefreshDesktopBridge(forceAccountPicker);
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
      setErrorSource('pairing');
      setError('يرجى التأكد من اتصال الجهاز بالإنترنت لتفعيل رمز الربط السحابي.');
      return;
    }
    const decoded = decodeDesktopPairingCode(pairingCode);
    if (!decoded.ok || !decoded.payload) {
      setErrorSource('pairing');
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
      setErrorSource('pairing');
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
      desc: 'إصدار الفواتير وسندات القبض والصرف والتحويل المباشر بين الصناديق والمحافظ مع الطباعة الحرارية وورق A4.',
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
    <div className="min-h-screen bg-[#0B0D11] flex flex-col justify-between" dir="rtl">
      <header
        onMouseDown={startDesktopWindowDrag}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (!target?.closest('button, a, input, select, textarea, [data-no-drag]')) {
            toggleDesktopWindowMaximize();
          }
        }}
        className="border-b border-white/[0.08] bg-[#12161F]/95 backdrop-blur-md"
      >
        <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg btn-gold flex items-center justify-center font-mono font-extrabold text-sm tracking-tight shrink-0">
              AMH
            </div>
            <div className="min-w-0">
              <span className="font-display text-sm sm:text-lg font-bold text-[#F0CF65] block leading-tight truncate">
                <span className="sm:hidden">AMH للمحاسبة</span>
                <span className="hidden sm:inline">AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها</span>
              </span>
              <span className="hidden sm:block text-[11px] text-[#9BA2B0] truncate">
                النظام المحاسبي السحابي المتكامل
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleAuthTheme}
              aria-label={themeMode === 'classic' ? 'التبديل إلى الوضع الداكن' : 'التبديل إلى الوضع الفاتح'}
              title={themeMode === 'classic' ? 'الوضع الداكن الذهبي' : 'الوضع الفاتح الكلاسيكي'}
              className="min-h-[42px] w-[42px] rounded-xl bg-[#171C28] hover:bg-[#1E2434] border border-white/[0.1] text-[#E5C158] flex items-center justify-center transition-colors shrink-0"
            >
              {themeMode === 'classic' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => handlePrimaryLogin(false)}
              disabled={busy || pairingBusy || !isOnline}
              className="btn-gold min-h-[42px] px-3.5 sm:px-4 py-2 text-xs sm:text-sm rounded-xl transition-all disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {busy ? 'جارٍ الدخول...' : 'دخول Google السحابي'}
            </button>
            <DesktopWindowControls />
          </div>
        </div>
      </header>

      <main className="amh-tab-reveal max-w-6xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
        {/* Login Card FIRST on Mobile */}
        <div className="lg:col-span-5 order-1 lg:order-2">
          <div className="bg-[#12161F] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-3.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.05)]">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#E5C158] flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#F8F9FA] leading-tight">
                  {isMobileApp
                    ? 'الدخول السحابي — تطبيق الهاتف'
                    : isSetupDesktop
                    ? 'الدخول السحابي — نسخة الكمبيوتر'
                    : 'تسجيل الدخول السحابي إلى AMH'}
                </h2>
                <p className="text-xs text-[#9BA2B0] leading-relaxed">
                  {isMobileApp
                    ? 'سجّل الدخول بحساب Google عبر Chrome لفتح بياناتك السحابية ومزامنتها لحظياً مع الكمبيوتر.'
                    : 'سجّل الدخول بحساب Google للوصول المباشر إلى قاعدة البيانات السحابية الموحدة بين الهاتف والكمبيوتر.'}
                </p>
              </div>
            </div>

            {!isOnline && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-200 flex items-start gap-2">
                <WifiOff className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  الجهاز غير متصل بالإنترنت حالياً. يرجى الاتصال بالإنترنت للوصول إلى البيانات السحابية.
                </span>
              </div>
            )}

            {/* Waiting for Cloud Bridge Banner (Desktop Setup EXE & Android APK) */}
            {activeBridgeSession && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-100 space-y-2.5">
                <div className="flex items-center gap-2 font-bold text-emerald-300">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-emerald-400" />
                  <span>
                    {isWaitingDesktopBridge
                      ? 'بانتظار إتمام تسجيل الدخول في نافذة Google...'
                      : 'بانتظار إتمام تسجيل الدخول في متصفح Chrome...'}
                  </span>
                </div>
                <p className="text-[11px] text-[#D5D9E2] leading-relaxed">
                  {isWaitingDesktopBridge
                    ? 'اختر حساب Google في النافذة المفتوحة (أو انسخ الرابط وافتحه في متصفحك Chrome/Edge) وسيُفتح حسابك هنا تلقائياً خلال ثانية.'
                    : 'أكمل اختيار حسابك في Chrome ثم ارجع إلى هذا التطبيق وسيتم فتح حسابك السحابي تلقائياً خلال لحظة.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {isWaitingDesktopBridge ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleResumeOrRefreshDesktopBridge(false)}
                        className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>إعادة فتح نافذة Google</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyBridgeUrl()}
                        className="py-2 px-2.5 bg-[#171C28] hover:bg-[#1E2434] border border-emerald-500/35 text-emerald-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                      >
                        {copiedBridgeUrl ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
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
                      className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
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
                    className="py-2 px-2.5 bg-[#171C28] hover:bg-[#1E2434] border border-white/[0.12] text-[#D5D9E2] rounded-lg text-[11px] font-bold transition-colors"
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
                onClick={() => {
                  setError(null);
                  handlePrimaryLogin(false);
                }}
                disabled={pairingBusy || !isOnline || (busy && !activeBridgeSession)}
                className="w-full min-h-[46px] py-2.5 px-4 btn-gold rounded-xl text-sm font-extrabold transition-all flex items-center justify-center gap-3 disabled:opacity-60 shadow-sm"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.68 3.2 12.17 3.2 7.21 3.2 3.2 7.21 3.2 12.5s4.01 9.3 8.97 9.3c5.18 0 8.62-3.64 8.62-8.77 0-.59-.07-1.26-.44-1.93z"
                  />
                </svg>
                <span>
                  {activeBridgeSession?.clientType === 'windows-exe'
                    ? 'التحقق من إكمال الدخول أو إعادة الفتح'
                    : busy
                      ? 'جارٍ الاتصال بالسحابة...'
                      : 'تسجيل الدخول بحساب Google السحابي'}
                </span>
              </button>
            )}

            {error && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-200 leading-relaxed space-y-2.5">
                <div>{error}</div>
                {errorSource === 'auth' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || pairingBusy || !isOnline}
                      onClick={() => handlePrimaryLogin(false)}
                      className="flex-1 min-h-[40px] py-2 px-3 btn-gold rounded-lg text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                      <span>إعادة المحاولة</span>
                    </button>
                    {isEmbeddedDesktop && isOnline && (
                      <button
                        type="button"
                        disabled={busy || pairingBusy}
                        onClick={() => void handleOpenDesktopAuthBridge(false)}
                        className="flex-1 min-h-[40px] py-2 px-3 bg-[#171C28] hover:bg-[#1E2434] border border-[#D4AF37]/40 text-[#E5C158] rounded-lg text-xs font-bold transition-colors inline-flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>فتح نافذة Google الآمنة</span>
                      </button>
                    )}
                    {(isMobileApp || isPhone) && isOnline && (
                      <button
                        type="button"
                        disabled={busy || pairingBusy}
                        onClick={() => void handleOpenMobileChromeAuthBridge(false)}
                        className="flex-1 min-h-[40px] py-2 px-3 bg-[#171C28] hover:bg-[#1E2434] border border-[#D4AF37]/40 text-[#E5C158] rounded-lg text-xs font-bold transition-colors inline-flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>فتح Chrome</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {pairingSuccess && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{pairingSuccess}</span>
              </div>
            )}

            {/* Cloud Sync Pairing Box (AMH-PAIR) */}
            {showPairingBox && (
              <div className="p-3.5 rounded-xl bg-[#171C28] border border-white/[0.07] space-y-2.5">
                <form onSubmit={(e) => void handlePairingSignIn(e)} className="space-y-2.5">
                  <div className="flex items-start gap-2">
                    <KeyRound className="w-4 h-4 text-[#E5C158] shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-[#F8F9FA]">
                        الدخول السريع برمز الربط السحابي (AMH-PAIR)
                      </div>
                      <p className="text-[11px] text-[#9BA2B0] leading-snug">
                        {isMobileApp
                          ? 'إذا لم يفتح تلقائياً من Chrome، الصق رمز الربط السحابي هنا:'
                          : 'أنشئ رمز ربط من جهازك الآخر ثم الصقه هنا لتفعيل حسابك السحابي:'}
                      </p>
                    </div>
                  </div>

                  <textarea
                    rows={1}
                    dir="ltr"
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="none"
                    value={pairingCode}
                    onChange={(e) => setPairingCode(e.target.value)}
                    placeholder="AMH-PAIR-..."
                    className="w-full px-3 py-2 text-xs font-mono-num rounded-lg border border-white/[0.1] bg-[#0B0D11] text-[#F8F9FA] resize-none"
                  />

                  <button
                    type="submit"
                    disabled={pairingBusy || !pairingCode.trim() || !isOnline}
                    className="w-full min-h-[44px] py-2 px-4 btn-gold rounded-lg text-xs font-extrabold transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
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
                  className="min-h-[40px] px-2 text-xs text-[#9BA2B0] hover:text-[#E5C158] underline disabled:opacity-50 transition-colors"
                >
                  استخدام حساب Google آخر
                </button>
              )}
              {!showPairingBox && (
                <button
                  type="button"
                  onClick={() => setShowPairingBox(true)}
                  className="min-h-[40px] px-2 text-xs text-[#E5C158] hover:underline font-bold"
                >
                  الدخول برمز الربط (AMH-PAIR)
                </button>
              )}
              {(isMobileApp || isLocalhostMobile || isSetupDesktop) && (
                <button
                  type="button"
                  onClick={() => setShowMobileCloudConfig((v) => !v)}
                  className={`min-h-[40px] px-2 text-xs hover:underline font-bold ${
                    mobileUsesPreviewGate ? 'text-amber-400' : 'text-[#9BA2B0]'
                  }`}
                >
                  {showMobileCloudConfig ? 'إخفاء رابط الخادم' : 'إعداد الخادم السحابي'}
                </button>
              )}
            </div>

            {((isMobileApp || isLocalhostMobile) && (showMobileCloudConfig || mobileUsesPreviewGate) ||
              (isSetupDesktop && showMobileCloudConfig)) && (
              <form
                onSubmit={(e) => void handleSaveMobileCloudUrl(e)}
                className="p-3 rounded-xl bg-[#171C28] border border-amber-500/30 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-amber-300">
                    {isSetupDesktop ? 'رابط الخادم السحابي (للكمبيوتر)' : 'رابط الخادم السحابي (للهاتف)'}
                  </span>
                  <span className="text-[10px] text-[#9BA2B0] font-mono-num truncate max-w-[160px]" dir="ltr">
                    {currentMobileCloudOrigin.replace(/^https:\/\//i, '')}
                  </span>
                </div>
                {mobileUsesPreviewGate && (
                  <p className="text-[11px] text-amber-200/90 leading-snug">
                    {isSetupDesktop
                      ? 'الرابط الحالي رابط معاينة خاص. لتفعيل المزامنة السحابية وواتساب على الكمبيوتر، الصق رابط الخادم العام (Publish) هنا:'
                      : 'الرابط الحالي رابط معاينة خاص. لتفعيل الربط المباشر بجوجل والمزامنة على الهاتف، الصق رابط الخادم العام (Publish) هنا:'}
                  </p>
                )}
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    dir="ltr"
                    value={mobileCloudUrlInput}
                    onChange={(e) => {
                      setMobileCloudUrlInput(e.target.value);
                      setMobileCloudUrlMsg(null);
                    }}
                    placeholder="https://your-app.run.app"
                    className="flex-1 min-w-0 px-2.5 py-2 text-[11px] font-mono-num rounded-lg border border-white/[0.1] bg-[#0B0D11] text-[#F8F9FA]"
                  />
                  <button
                    type="submit"
                    className="min-h-[38px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold shrink-0"
                  >
                    حفظ
                  </button>
                </div>
                {mobileCloudUrlMsg && (
                  <div
                    className={`text-[11px] ${
                      mobileCloudUrlTone === 'error'
                        ? 'text-rose-300'
                        : mobileCloudUrlTone === 'warning'
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {mobileCloudUrlMsg}
                  </div>
                )}
              </form>
            )}

            <div className="pt-2.5 border-t border-white/[0.07] text-xs text-[#9BA2B0] flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span>واجهة محلية 100%</span>
              <span aria-hidden="true">·</span>
              <span>بيانات سحابية متطابقة بين الهاتف والكمبيوتر</span>
            </div>
          </div>
        </div>

        {/* Capabilities Column SECOND on Mobile */}
        <div className="lg:col-span-7 order-2 lg:order-1 space-y-5">
          <p className="text-sm font-semibold text-[#E5C158]">
            نظام محاسبي متكامل لقطاع الهواتف الذكية وتحصيل الديون
          </p>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#F8F9FA] leading-snug">
            إدارة سحابية دقيقة للمحاسبة، الفوترة، السندات، وتحصيل الديون
          </h1>
          <p className="text-sm sm:text-base text-[#D5D9E2] leading-relaxed max-w-2xl">
            يوفر نظام <strong className="text-[#E5C158] font-semibold">AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها</strong> واجهة
            تنفيذية فورية مدمجة بالكامل مع مزامنة بيانات سحابية موحدة ولحظية بين الهاتف والكمبيوتر.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
            {capabilities.map((cap, idx) => {
              const Icon = cap.icon;
              const isLastOdd = capabilities.length % 2 === 1 && idx === capabilities.length - 1;
              return (
                <div
                  key={cap.title}
                  className={`amh-interactive-card bg-[#12161F] border border-white/[0.08] hover:border-[#D4AF37]/45 rounded-xl p-4 space-y-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] ${
                    isLastOdd ? 'sm:col-span-2' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 text-[#F8F9FA] font-semibold text-sm">
                    <Icon className="w-4 h-4 text-[#E5C158] shrink-0" />
                    <span>{cap.title}</span>
                  </div>
                  <p className="text-xs text-[#9BA2B0] leading-relaxed">{cap.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </main>

      <footer className="border-t border-white/[0.07] bg-[#12161F]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 text-xs text-[#9BA2B0] flex items-center justify-between gap-2">
          <span className="truncate">AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها</span>
          <span className="font-mono-num shrink-0" dir="ltr">© {new Date().getFullYear()}</span>
        </div>
      </footer>
    </div>
  );
}
