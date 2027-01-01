export interface DesktopPairingPayload {
  v: 1;
  idToken?: string;
  accessToken?: string;
  email?: string;
  ts: number;
}

const PREFIX = 'AMH-PAIR-';
const MAX_AGE_MS = 55 * 60 * 1000; // Google OAuth tokens remain valid ~60 minutes

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeDesktopPairingCode(input: {
  idToken?: string;
  accessToken?: string;
  email?: string;
}): string {
  const payload: DesktopPairingPayload = {
    v: 1,
    ...(input.idToken ? { idToken: input.idToken } : {}),
    ...(input.accessToken ? { accessToken: input.accessToken } : {}),
    ...(input.email ? { email: input.email } : {}),
    ts: Date.now(),
  };
  return `${PREFIX}${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeDesktopPairingCode(raw: string): {
  ok: boolean;
  payload?: DesktopPairingPayload;
  error?: string;
} {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!cleaned) {
    return { ok: false, error: 'يرجى لصق رمز الربط أولاً.' };
  }

  const body = cleaned.startsWith(PREFIX) ? cleaned.slice(PREFIX.length) : cleaned;
  try {
    const json = fromBase64Url(body);
    const parsed = JSON.parse(json) as Partial<DesktopPairingPayload>;
    if (!parsed || parsed.v !== 1 || (!parsed.idToken && !parsed.accessToken)) {
      return {
        ok: false,
        error: 'رمز الربط غير مكتمل أو غير صالح. يرجى إنشاء رمز جديد من الهاتف أو المتصفح.',
      };
    }
    if (typeof parsed.ts === 'number' && Date.now() - parsed.ts > MAX_AGE_MS) {
      return {
        ok: false,
        error: 'انتهت صلاحية رمز الربط (تجاوز 55 دقيقة). يرجى إنشاء رمز جديد وإعادة المحاولة.',
      };
    }
    return {
      ok: true,
      payload: {
        v: 1,
        idToken: typeof parsed.idToken === 'string' ? parsed.idToken : undefined,
        accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : undefined,
        email: typeof parsed.email === 'string' ? parsed.email : undefined,
        ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now(),
      },
    };
  } catch {
    return {
      ok: false,
      error: 'تنسيق رمز الربط غير صحيح. تأكد من نسخ الرمز بالكامل (يبدأ بـ \u2066AMH\u2011PAIR\u2011\u2069).',
    };
  }
}
