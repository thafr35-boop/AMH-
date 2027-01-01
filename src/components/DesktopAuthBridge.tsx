import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Copy, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import {
  consumeGoogleRedirectTokens,
  formatGoogleAuthErrorArabic,
  signInWithGoogleAndExtractTokens,
} from '../lib/firebase';
import { encodeDesktopPairingCode } from '../lib/desktopPairing';
import {
  buildReturnToAmhApkIntentUrl,
  completeMobileAuthBridgeSession,
} from '../lib/mobileAuthBridge';

const ALLOWED_RETURN_PATTERN =
  /^(http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?|https:\/\/localhost(:\d+)?|capacitor:\/\/localhost|amh:\/\/auth)$/;

const PENDING_BRIDGE_CTX_KEY = 'amh_bridge_pending_ctx_v2';

export function isAuthBridgeMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.pathname === '/desktop-auth') return true;
    const params = new URLSearchParams(window.location.search);
    return params.get('authBridge') === '1';
  } catch {
    return false;
  }
}

export function DesktopAuthBridge() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [relayedToApp, setRelayedToApp] = useState(false);
  const [openerNotified, setOpenerNotified] = useState(false);
  const [signedInEmail, setSignedInEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [generatedPairCode, setGeneratedPairCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [returnTargetUrl, setReturnTargetUrl] = useState('');

  const { returnOrigin, isMobileBridge, isLocalBridge, forcePicker, sessionSid, returnPkg, isValidReturn } = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        returnOrigin: '',
        isMobileBridge: false,
        isLocalBridge: false,
        forcePicker: false,
        sessionSid: '',
        returnPkg: '',
        isValidReturn: false,
      };
    }
    const params = new URLSearchParams(window.location.search);
    let rawOrigin = (params.get('returnOrigin') || '').trim().replace(/\/+$/, '');
    let sid = (params.get('sid') || '').trim();
    let isDesktopParam = params.get('desktop') === '1';
    let isMobileParam = params.get('mobile') === '1';
    let isLocalBridgeParam = params.get('localBridge') === '1';
    let pkgParam = (params.get('pkg') || '').trim();

    if (sid || rawOrigin || isDesktopParam || isMobileParam || isLocalBridgeParam || pkgParam) {
      try {
        const ctx = {
          sid,
          rawOrigin,
          isDesktopParam,
          isMobileParam,
          isLocalBridgeParam,
          pkgParam,
          at: Date.now(),
        };
        window.sessionStorage.setItem(PENDING_BRIDGE_CTX_KEY, JSON.stringify(ctx));
        window.localStorage.setItem(PENDING_BRIDGE_CTX_KEY, JSON.stringify(ctx));
      } catch {
        // Ignore storage error
      }
    } else {
      try {
        const rawStored =
          window.sessionStorage.getItem(PENDING_BRIDGE_CTX_KEY) ||
          window.localStorage.getItem(PENDING_BRIDGE_CTX_KEY);
        if (rawStored) {
          const parsed = JSON.parse(rawStored) as {
            sid?: string;
            rawOrigin?: string;
            isDesktopParam?: boolean;
            isMobileParam?: boolean;
            isLocalBridgeParam?: boolean;
            pkgParam?: string;
            at?: number;
          };
          if (parsed && Date.now() - Number(parsed.at || 0) < 10 * 60 * 1000) {
            sid = (parsed.sid || '').trim();
            rawOrigin = (parsed.rawOrigin || '').trim().replace(/\/+$/, '');
            isDesktopParam = Boolean(parsed.isDesktopParam);
            isMobileParam = Boolean(parsed.isMobileParam);
            isLocalBridgeParam = Boolean(parsed.isLocalBridgeParam);
            pkgParam = (parsed.pkgParam || '').trim();
          }
        }
      } catch {
        // Ignore parse error
      }
    }

    const isLocalhostReturn = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?$/i.test(rawOrigin);
    const isDesktop = isDesktopParam || isLocalhostReturn;
    const isMobile = !isDesktop && (isMobileParam || rawOrigin === 'amh://auth');
    const valid = ALLOWED_RETURN_PATTERN.test(rawOrigin) || isMobile || isDesktop;

    return {
      returnOrigin: ALLOWED_RETURN_PATTERN.test(rawOrigin)
        ? rawOrigin
        : isMobile
        ? 'amh://auth'
        : isDesktop
        ? 'http://localhost:45731'
        : '',
      isMobileBridge: isMobile,
      isLocalBridge: isDesktop && isLocalBridgeParam,
      forcePicker: params.get('prompt') === 'select_account',
      sessionSid: sid,
      returnPkg: pkgParam,
      isValidReturn: valid,
    };
  }, []);

  // Keep browser bridge tab <title> free of "AMH" so EXE Win32 focus lookup never matches Chrome
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevTitle = document.title;
    document.title = 'تأكيد تسجيل الدخول السحابي لبرنامج المحاسبة';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const finalizeBridgeTokens = useCallback(
    async (tokens: {
      idToken: string;
      accessToken: string;
      email: string;
      expiresInSec?: number;
    }) => {
      const { idToken, accessToken, email, expiresInSec = 3600 } = tokens;
      const pairCode = encodeDesktopPairingCode({
        idToken,
        accessToken,
        email,
      });
      setGeneratedPairCode(pairCode);
      setSignedInEmail(email);

      const hashParams = new URLSearchParams();
      if (idToken) hashParams.set('amh_id_token', idToken);
      if (accessToken) hashParams.set('amh_access_token', accessToken);

      const resolvedReturnUrl =
        returnOrigin === 'amh://auth'
          ? `amh://auth?autosync=1#${hashParams.toString()}`
          : returnOrigin
          ? `${returnOrigin}/?platform=${
              isMobileBridge ? 'apk' : 'exe'
            }&embedded=1&autosync=1#${hashParams.toString()}`
          : '';
      setReturnTargetUrl(resolvedReturnUrl);

      let sentToOpener = false;
      const hasExplicitReturnOrigin = Boolean(
        returnOrigin &&
          returnOrigin !== 'amh://auth' &&
          /^https?:\/\/[^/]+$/i.test(returnOrigin)
      );
      if (!isMobileBridge && typeof window !== 'undefined' && window.opener && !window.opener.closed && hasExplicitReturnOrigin) {
        try {
          window.opener.postMessage(
            {
              type: 'AMH_AUTH_BRIDGE_TOKENS',
              idToken,
              accessToken,
              email,
              expiresInSec,
            },
            returnOrigin
          );
          sentToOpener = true;
          setOpenerNotified(true);
        } catch {
          // Cross-origin postMessage failed; fall back to server relay or redirect
        }
      }

      let relayed = false;
      let postedViaLocalBridge = false;
      let bridgeExpired = false;
      const isLocalReturnUrl =
        Boolean(returnOrigin) &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?$/i.test(returnOrigin);

      if (!isMobileBridge && isLocalBridge && sessionSid && isLocalReturnUrl) {
        // Primary: fast CORS JSON POST straight to the EXE's own local loopback server
        try {
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), 1400);
          try {
            const localRes = await fetch(`${returnOrigin}/__amh_auth_bridge/complete`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sid: sessionSid,
                idToken,
                accessToken,
                email,
              }),
              signal: ctrl.signal,
            });
            if (localRes.ok) {
              postedViaLocalBridge = true;
              relayed = true;
            } else if (localRes.status === 410) {
              bridgeExpired = true;
            }
          } finally {
            window.clearTimeout(timer);
          }
        } catch {
          // If browser LNA/PNA/policy blocks fetch(), fall back to top-level /oauth-callback below
        }
        setRelayedToApp(relayed);
      } else if (sessionSid) {
        relayed = await completeMobileAuthBridgeSession(sessionSid, {
          idToken,
          accessToken,
          email,
          expiresInSec,
        });
        if (!relayed) {
          // Retry once in case of brief network hiccup
          relayed = await completeMobileAuthBridgeSession(sessionSid, {
            idToken,
            accessToken,
            email,
            expiresInSec,
          });
        }
        setRelayedToApp(relayed);
      }

      try {
        window.sessionStorage.removeItem(PENDING_BRIDGE_CTX_KEY);
        window.localStorage.removeItem(PENDING_BRIDGE_CTX_KEY);
      } catch {
        // Ignore
      }

      setDone(true);
      setBusy(false);

      if (isMobileBridge) {
        if (relayed) {
          const isAndroid = /android/i.test(navigator.userAgent || '');
          if (isAndroid) {
            window.setTimeout(() => {
              window.location.href = buildReturnToAmhApkIntentUrl(returnPkg);
            }, 700);
          }
          return;
        }
        if (returnOrigin === 'amh://auth') {
          window.location.href = `amh://auth?autosync=1#${hashParams.toString()}`;
        } else if (resolvedReturnUrl) {
          window.location.replace(resolvedReturnUrl);
        }
        return;
      }

      // Desktop Windows Setup EXE flow:
      // 1) If opened as a popup from localhost:45731, tokens are already delivered via postMessage + relay -> close popup cleanly.
      if (sentToOpener) {
        window.setTimeout(() => {
          try {
            window.close();
          } catch {
            // Browser may block auto-close; button remains visible
          }
        }, 900);
        return;
      }

      // 2) If local loopback POST succeeded, close tab and bring EXE straight to front via /__amh_auth_done.
      if (relayed && isLocalReturnUrl) {
        try {
          window.close();
        } catch {
          // Ignore close block
        }
        const authDoneUrl = `${returnOrigin}/__amh_auth_done`;
        setReturnTargetUrl(authDoneUrl);
        window.setTimeout(() => {
          window.location.replace(authDoneUrl);
        }, 250);
        return;
      }

      // 3) If Desktop EXE session expired (410), stay on this card so the user has the ready AMH-PAIR code.
      //    If fetch() was blocked by Chrome LNA/CORS, navigate top-level to http://localhost:45731/oauth-callback#...
      if (isLocalReturnUrl) {
        if (sessionSid && !postedViaLocalBridge && !bridgeExpired) {
          const oauthHash = new URLSearchParams();
          oauthHash.set('sid', sessionSid);
          if (idToken) oauthHash.set('id_token', idToken);
          if (accessToken) oauthHash.set('access_token', accessToken);
          if (email) oauthHash.set('email', email);
          const callbackUrl = `${returnOrigin}/oauth-callback#${oauthHash.toString()}`;
          setReturnTargetUrl(callbackUrl);
          window.location.replace(callbackUrl);
          return;
        }
        // Stay on this confirmation card with the AMH-PAIR code rather than opening the desktop UI inside Chrome.
        setReturnTargetUrl('');
        return;
      }

      // 4) Fallback redirect only for non-local targets.
      if (resolvedReturnUrl) {
        window.location.replace(resolvedReturnUrl);
      }
    },
    [isLocalBridge, isMobileBridge, returnOrigin, returnPkg, sessionSid]
  );

  // If browser fell back to signInWithRedirect, complete automatically upon return
  useEffect(() => {
    let cancelled = false;
    void consumeGoogleRedirectTokens().then((res) => {
      if (cancelled || !res) return;
      if (res.idToken || res.accessToken) {
        try {
          window.sessionStorage.removeItem('amh_bridge_redirect_attempted_v1');
        } catch {
          // ignore
        }
        setBusy(true);
        void finalizeBridgeTokens({
          idToken: res.idToken,
          accessToken: res.accessToken,
          email: res.user.email || '',
          expiresInSec: res.expiresInSec || 3600,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [finalizeBridgeTokens]);

  const handleConfirmLogin = async (pickAnother = false) => {
    if (!isValidReturn) {
      setError('عنوان العودة للتطبيق غير صالح. يرجى إغلاق النافذة وإعادة فتح برنامج المحاسبة.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const { idToken, accessToken, user, expiresInSec } = await signInWithGoogleAndExtractTokens(
        pickAnother || forcePicker
      );

      if (!idToken && !accessToken) {
        throw new Error('لم يتم استلام رمز المصادقة من Google. اضغط «إعادة المحاولة».');
      }

      await finalizeBridgeTokens({
        idToken,
        accessToken,
        email: user.email || '',
        expiresInSec,
      });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const msg = err instanceof Error ? err.message : String(err || '');
      if (/popup-blocked/i.test(`${code} ${msg}`)) {
        setError(
          'حظر المتصفح نافذة Google المنبثقة. اضغط أيقونة السماح بالنوافذ المنبثقة أعلى شريط العنوان ثم اضغط «إعادة المحاولة الآن».'
        );
      } else {
        setError(formatGoogleAuthErrorArabic(err));
      }
      setBusy(false);
    }
  };

  const handleCopyPairCode = async () => {
    if (!generatedPairCode) return;
    try {
      await navigator.clipboard.writeText(generatedPairCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const returnApkUrl = buildReturnToAmhApkIntentUrl(returnPkg);

  return (
    <div
      className="min-h-screen bg-[#0B0D11] text-[#F8F9FA] flex items-center justify-center p-4 sm:p-6"
      dir="rtl"
    >
      <div className="w-full max-w-md bg-[#12161F] border border-white/[0.08] rounded-2xl shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)] p-6 sm:p-7 space-y-5">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-b from-[#E5C158] to-[#B89122] text-[#0B0D11] flex items-center justify-center font-mono font-extrabold text-sm shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]">
            AMH
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-extrabold text-[#F8F9FA] leading-snug">
              {isMobileBridge
                ? 'تسجيل الدخول لتطبيق الهاتف'
                : 'تأكيد الدخول السحابي لبرنامج الكمبيوتر'}
            </h1>
            <p className="text-xs text-[#9BA2B0] mt-0.5">
              ربط آمن ومباشر بين البرنامج وحسابك في Google
            </p>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[#171C28] border border-[#D4AF37]/25 text-xs text-[#D5D9E2] leading-relaxed flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#E5C158] shrink-0 mt-0.5" />
          <div>
            لتفعيل الدخول والنسخ الاحتياطي السحابي في{' '}
            <strong className="text-[#E5C158]">
              {isMobileBridge ? 'تطبيق الهاتف' : 'تطبيق الكمبيوتر AMH-Accounting'}
            </strong>{' '}
            اضغط الزر أدناه لاختيار حساب Google الخاص بك وستتم العودة تلقائياً خلال ثانية.
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-200 leading-relaxed space-y-2.5">
            <div>{error}</div>
            <button
              type="button"
              disabled={busy || !isValidReturn}
              onClick={() => void handleConfirmLogin(false)}
              className="w-full py-2 px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>إعادة المحاولة الآن</span>
            </button>
          </div>
        )}

        {done ? (
          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-100 space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-sm text-emerald-300">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <span>تم تسجيل الدخول بنجاح!</span>
              </div>
              {signedInEmail && (
                <div className="font-mono-num text-[11px] text-emerald-300/90" dir="ltr">
                  {signedInEmail}
                </div>
              )}
              <p className="leading-relaxed text-[#D5D9E2]">
                {isMobileBridge
                  ? relayedToApp
                    ? 'تم إرسال تأكيد الدخول تلقائياً إلى تطبيق الهاتف. اضغط الزر أدناه للعودة فوراً إلى التطبيق:'
                    : 'تم التحقق بنجاح! جارٍ إعادتك الآن إلى التطبيق...'
                  : openerNotified || relayedToApp
                  ? 'تم إرسال تأكيد الدخول وتفعيل الصلاحيات تلقائياً داخل البرنامج! يمكنك إغلاق هذه الصفحة.'
                  : 'تم التحقق بنجاح! جارٍ إعادتك الآن إلى برنامج المحاسبة...'}
              </p>
            </div>

            {isMobileBridge ? (
              <a
                href={!relayedToApp && returnTargetUrl ? returnTargetUrl : returnApkUrl}
                className="w-full min-h-[48px] py-3 px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-extrabold rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>العودة الآن إلى التطبيق</span>
              </a>
            ) : (
              <div className="flex flex-col gap-2">
                {openerNotified && (
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        window.close();
                      } catch {
                        // Ignore
                      }
                    }}
                    className="w-full min-h-[46px] py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-extrabold rounded-xl transition-colors flex items-center justify-center gap-2"
                  >
                    <span>إغلاق هذه النافذة والعودة للبرنامج</span>
                  </button>
                )}
                {returnTargetUrl && (
                  <a
                    href={returnTargetUrl}
                    className="w-full py-2.5 px-4 bg-[#171C28] hover:bg-[#1E2434] border border-[#D4AF37]/40 text-[#E5C158] text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>فتح البرنامج مباشرة</span>
                  </a>
                )}
              </div>
            )}

            {generatedPairCode && (
              <div className="p-3.5 rounded-xl bg-[#171C28] border border-white/[0.07] space-y-2 text-xs">
                <div className="font-bold text-[#F8F9FA]">
                  رمز الربط الاحتياطي (انسخه وألصقه داخل البرنامج عند الحاجة):
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={generatedPairCode}
                    className="flex-1 px-2.5 py-2 rounded-lg border border-white/[0.1] font-mono-num text-[11px] text-[#F8F9FA] bg-[#0B0D11]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyPairCode()}
                    className="px-3 py-2 rounded-lg bg-gradient-to-b from-[#E5C158] to-[#B89122] text-[#0B0D11] font-extrabold inline-flex items-center gap-1 shrink-0"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCode ? 'تم النسخ' : 'نسخ'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {!isValidReturn && !error && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 leading-relaxed space-y-2">
                <p>
                  تم فتح صفحة الربط مباشرة بدون طلب تسجيل دخول نشط من برنامج الكمبيوتر أو تطبيق الهاتف، لذلك أزرار الدخول معطّلة مؤقتاً.
                </p>
                <a
                  href="/"
                  className="inline-flex items-center gap-1 font-bold text-[#E5C158] hover:underline"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>فتح الواجهة الرئيسية لنظام AMH</span>
                </a>
              </div>
            )}
            <button
              type="button"
              disabled={busy || !isValidReturn}
              onClick={() => void handleConfirmLogin(false)}
              className="w-full min-h-[48px] py-3 px-4 bg-gradient-to-b from-[#EED06B] to-[#C89E26] hover:from-[#F6DF87] hover:to-[#D9B036] text-[#0B0D11] border border-[#F6E08E]/70 disabled:opacity-60 text-sm font-extrabold rounded-xl transition-all flex items-center justify-center gap-2 shadow-sm"
            >
              <span>
                {busy ? 'جارٍ التحقق عبر Google...' : 'تسجيل الدخول بحساب Google والعودة للبرنامج'}
              </span>
            </button>

            <button
              type="button"
              disabled={busy || !isValidReturn}
              onClick={() => void handleConfirmLogin(true)}
              className="w-full min-h-[42px] py-2.5 px-4 bg-[#171C28] hover:bg-[#1E2434] disabled:opacity-60 text-[#D5D9E2] border border-white/[0.08] text-xs font-semibold rounded-xl transition-colors"
            >
              اختيار حساب Google آخر
            </button>

            {isValidReturn && returnOrigin && returnOrigin !== 'amh://auth' && (
              <a
                href={`${returnOrigin}/?autosync=1`}
                className="w-full py-2 text-xs text-[#9BA2B0] hover:text-[#E5C158] flex items-center justify-center gap-1 transition-colors"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>العودة إلى البرنامج</span>
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
