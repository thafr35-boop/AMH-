import type { User } from 'firebase/auth';

export interface CachedUserSession {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  cachedAt: number;
}

const SESSION_KEY = 'amh_cached_user_session_v1';

export function getCachedUserSession(): CachedUserSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedUserSession>;
    if (!parsed || typeof parsed.uid !== 'string' || !parsed.uid.trim()) {
      return null;
    }
    return {
      uid: parsed.uid,
      email: typeof parsed.email === 'string' ? parsed.email : '',
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : 'مدير النظام',
      photoURL: typeof parsed.photoURL === 'string' ? parsed.photoURL : '',
      cachedAt: typeof parsed.cachedAt === 'number' ? parsed.cachedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveCachedUserSession(user: Pick<User, 'uid' | 'email' | 'displayName' | 'photoURL'>): CachedUserSession {
  const session: CachedUserSession = {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || 'مدير النظام',
    photoURL: user.photoURL || '',
    cachedAt: Date.now(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage quota errors
    }
  }
  return session;
}

export function clearCachedUserSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function toSessionUser(session: CachedUserSession): User {
  return {
    uid: session.uid,
    email: session.email || null,
    displayName: session.displayName || null,
    photoURL: session.photoURL || null,
  } as User;
}
