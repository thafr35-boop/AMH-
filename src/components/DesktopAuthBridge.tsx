import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Copy, ShieldCheck, Smartphone } from 'lucide-react';
import {
  consumeGoogleRedirectTokens,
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

  const { returnOrigin, isMobileBridge, forcePicker, sessionSid, isValidReturn } = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        returnOrigin: '',
        isMobileBridge: false,
        forcePicker: false,
        sessionSid: '',
        isValidReturn: false,
      };
    }
    const params = new URLSearchParams(window.location.search);
    let rawOrigin = (params.get('returnOrigin') || '').trim().replace(/\/+$/, '');
    let sid = (params.get('sid') || '').trim();
    let isDesktopParam = params.get('desktop') === '1';
    let isMobileParam = params.get('mobile') === '1';

    if (sid || rawOrigin || isDesktopParam || isMobileParam) {
      try {
        const ctx = {
          sid,
          rawOrigin,
          isDesktopParam,
          isMobileParam,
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
            at?: number;
          };
          if (parsed && Date.now() - Number(parsed.at || 0) < 10 * 60 * 1000) {
            sid = (parsed.sid || '').trim();
            rawOrigin = (parsed.rawOrigin || '').trim().replace(/\/+$/, '');
            isDesktopParam = Boolean(parsed.isDesktopParam);
            isMobileParam = Boolean(parsed.isMobileParam);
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
      forcePicker: params.get('prompt') === 'select_account',
      sessionSid: sid,
      isValidReturn: valid,
    };
  }, []);

  const finalizeBridgeTokens = useCallback(
    async (tokens: { idToken: string; accessToken: string; email: string }) => {
      const { idToken, accessToken, email } = tokens;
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
        returnOrigin && returnOrigin !== 'amh://auth'
          ? `${returnOrigin}/?platform=${
              isMobileBridge ? 'apk' : 'exe'
            }&embedded=1&autosync=1#${hashParams.toString()}`
          : '';
      setReturnTargetUrl(resolvedReturnUrl);

      let sentToOpener = false;
      if (!isMobileBridge && typeof window !== 'undefined' && window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage(
            {
              type: 'AMH_AUTH_BRIDGE_TOKENS',
              idToken,
              accessToken,
              email,
            },
            returnOrigin && returnOrigin !== 'amh://auth' ? returnOrigin : '*'
          );
          sentToOpener = true;
          setOpenerNotified(true);
        } catch {
          // Cross-origin postMessage failed; fall back to server relay or redirect
        }
      }

      let relayed = false;
      if (sessionSid) {
        relayed = await completeMobileAuthBridgeSession(sessionSid, {
          idToken,
          accessToken,
          email,
        });
        if (!relayed) {
          // Retry once in case of brief network hiccup
          relayed = await completeMobileAuthBridgeSession(sessionSid, {
            idToken,
            accessToken,
            email,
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
              window.location.href = buildReturnToAmhApkIntentUrl();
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
      // 1) If opened as a popup from localhost:45731, tokens are already delivered via postMessage + server relay -> close popup cleanly.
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

      // 2) If server relay succeeded while user opened link in another browser, stay put with confirmation + manual return link.
      if (relayed) {
        return;
      }

      // 3) Otherwise redirect this window directly back to localhost:45731 with hash tokens.
      if (resolvedReturnUrl) {
        window.location.replace(resolvedReturnUrl);
      }
    },
    [isMobileBridge, returnOrigin, sessionSid]
  );

  // If browser fell back to signInWithRedirect, complete automatically upon return
  useEffect(() => {
    let cancelled = false;
    void consumeGoogleRedirectTokens().then((res) => {
      if (cancelled || !res) return;
      if (res.idToken || res.accessToken) {
        setBusy(true);
        void finalizeBridgeTokens({
          idToken: res.idToken,
          accessToken: res.accessToken,
          email: res.user.email || '',
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [finalizeBridgeTokens]);

  const handleConfirmLogin = async (pickAnother = false) => {
    if (!isValidReturn) {
      setError('عنوان العودة للتطبيق غير صالح. يرجى إغلاق النافذة وإعادة فتح تطبيق AMH.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const { idToken, accessToken, user } = await signInWithGoogleAndExtractTokens(
        pickAnother || forcePicker
      );

      if (!idToken && !accessToken) {
        throw new Error('لم يتم استلام رمز المصادقة من Google. يرجى المحاولة مرة أخرى.');
      }

      await finalizeBridgeTokens({
        idToken,
        accessToken,
        email: user.email || '',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إتمام تسجيل الدخول بحساب Google.';
      if (/popup-closed-by-user/i.test(msg)) {
        setError('تم إغلاق نافذة تسجيل الدخول قبل إتمامها. اضغط الزر أدناه للمحاولة مجدداً.');
      } else {
        setError(msg);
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

  const returnApkUrl = buildReturnToAmhApkIntentUrl();

  return (
    <div
      className="min-h-screen bg-[#080A0F] flex items-center justify-center p-4 sm:p-6"
      dir="rtl"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl p-6 sm:p-7 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl btn-gold flex items-center justify-center font-mono font-extrabold text-sm shrink-0">
            AMH
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900">
              {isMobileBridge
                ? 'تسجيل الدخول لتطبيق الهاتف AMH'
                : 'تأكيد الدخول السحابي لبرنامج الكمبيوتر'}
            </h1>
            <p className="text-xs text-slate-500">
              ربط آمن لمرة واحدة بين تطبيق AMH وحسابك في Google
            </p>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950 leading-relaxed flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
          <div>
            لتفعيل الدخول والمزامنة السحابية في{' '}
            <strong>{isMobileBridge ? 'تطبيق AMH على الهاتف' : 'AMH-Accounting.exe'}</strong> اضغط
            الزر أدناه لاختيار حساب Google الخاص بك وسيُفتح حسابك داخل التطبيق تلقائياً.
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
            {error}
          </div>
        )}

        {done ? (
          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-sm text-emerald-800">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>تم تسجيل الدخول بنجاح!</span>
              </div>
              {signedInEmail && (
                <div className="font-mono-num text-[11px] text-emerald-700" dir="ltr">
                  {signedInEmail}
                </div>
              )}
              <p className="leading-relaxed">
                {isMobileBridge
                  ? relayedToApp
                    ? 'تم إرسال تأكيد الدخول تلقائياً إلى تطبيق AMH على هاتفك. اضغط الزر أدناه للعودة فوراً إلى التطبيق:'
                    : 'تم التحقق بنجاح! جارٍ إعادتك الآن إلى تطبيق AMH...'
                  : openerNotified || relayedToApp
                  ? 'تم إرسال تأكيد الدخول تلقائياً إلى برنامج AMH على الكمبيوتر! يمكنك إغلاق هذه النافذة والعودة إلى البرنامج.'
                  : 'تم التحقق بنجاح! جارٍ إعادتك الآن إلى برنامج AMH على الكمبيوتر...'}
              </p>
            </div>

            {isMobileBridge ? (
              <a
                href={returnApkUrl}
                className="w-full min-h-[48px] py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold rounded-xl transition-colors flex items-center justify-center gap-2 shadow-sm"
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>العودة الآن إلى تطبيق AMH</span>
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
                    className="w-full min-h-[46px] py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold rounded-xl transition-colors flex items-center justify-center gap-2 shadow-sm"
                  >
                    <span>إغلاق هذه النافذة والعودة للبرنامج</span>
                  </button>
                )}
                {returnTargetUrl && (
                  <a
                    href={returnTargetUrl}
                    className="w-full py-2.5 px-4 bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>فتح برنامج AMH مباشرة</span>
                  </a>
                )}
              </div>
            )}

            {generatedPairCode && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="font-bold text-slate-800">
                  رمز الربط الاحتياطي (في حال لم يفتح تلقائياً، انسخه وألصقه داخل التطبيق):
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={generatedPairCode}
                    className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 font-mono-num text-[11px] text-slate-900 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyPairCode()}
                    className="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold inline-flex items-center gap-1 shrink-0"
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
            <button
              type="button"
              disabled={busy || !isValidReturn}
              onClick={() => void handleConfirmLogin(false)}
              className="w-full min-h-[48px] py-3 px-4 btn-gold disabled:opacity-60 text-sm font-extrabold rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              <span>
                {busy ? 'جارٍ التحقق عبر Google...' : 'تسجيل الدخول بحساب Google والعودة للتطبيق'}
              </span>
            </button>

            <button
              type="button"
              disabled={busy || !isValidReturn}
              onClick={() => void handleConfirmLogin(true)}
              className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl transition-colors"
            >
              اختيار حساب Google آخر
            </button>

            {isValidReturn && returnOrigin && returnOrigin !== 'amh://auth' && (
              <a
                href={`${returnOrigin}/?autosync=1`}
                className="w-full py-2 text-xs text-slate-500 hover:text-slate-800 flex items-center justify-center gap-1"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>العودة إلى تطبيق AMH</span>
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
