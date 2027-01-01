import type { NavSection, StaffAccount, StaffActionPermissions } from '../types/amh';

export const FULL_MANAGER_PERMISSIONS: StaffActionPermissions = {
  canDelete: true,
  canEditPosted: true,
  canViewCostAndProfit: true,
  canManageCashboxes: true,
};

export const DEFAULT_EMPLOYEE_PERMISSIONS: StaffActionPermissions = {
  canDelete: false,
  canEditPosted: false,
  canViewCostAndProfit: false,
  canManageCashboxes: false,
};

export const STAFF_ACTION_PERMISSION_ITEMS: {
  key: keyof StaffActionPermissions;
  label: string;
  desc: string;
}[] = [
  {
    key: 'canDelete',
    label: 'السماح بالحذف',
    desc: 'حذف الفواتير والسندات وبطاقات الصيانة والأصناف',
  },
  {
    key: 'canEditPosted',
    label: 'تعديل المستندات المرحّلة',
    desc: 'تعديل الفواتير والسندات بعد اعتمادها وترحيلها',
  },
  {
    key: 'canViewCostAndProfit',
    label: 'عرض التكلفة والأرباح',
    desc: 'إظهار أسعار الشراء والتكلفة وتقارير صافي الربح',
  },
  {
    key: 'canManageCashboxes',
    label: 'إدارة الصناديق والورديات',
    desc: 'إقفال الوردية والأرصدة الافتتاحية والتحويل بين الحسابات',
  },
];

export const ALL_NAV_SECTIONS: NavSection[] = [
  'dashboard',
  'smart_accountant',
  'invoices',
  'inventory',
  'imeis',
  'maintenance',
  'installments',
  'collections',
  'parties',
  'accounting',
  'statement',
  'reports',
  'downloads',
  'staff',
  'settings',
];

export const ASSIGNABLE_EMPLOYEE_NAVS: { id: NavSection; label: string; group: string }[] = [
  { id: 'dashboard', label: 'لوحة التحكم', group: 'عام' },
  { id: 'smart_accountant', label: 'المحاسب الذكي (AI)', group: 'عام' },
  { id: 'invoices', label: 'الفواتير والمبيعات', group: 'المبيعات والمخزون' },
  { id: 'inventory', label: 'المخزون والمستودعات', group: 'المبيعات والمخزون' },
  { id: 'imeis', label: 'أرقام IMEI والتتبع', group: 'المبيعات والمخزون' },
  { id: 'maintenance', label: 'ورشة الصيانة', group: 'الصيانة والخدمات' },
  { id: 'installments', label: 'عقود التقسيط', group: 'العملاء والديون' },
  { id: 'collections', label: 'تحصيل الديون', group: 'العملاء والديون' },
  { id: 'parties', label: 'العملاء والموردون', group: 'العملاء والديون' },
  { id: 'accounting', label: 'الحسابات والسندات', group: 'المالية' },
  { id: 'statement', label: 'كشف الحساب التفصيلي', group: 'المالية' },
  { id: 'reports', label: 'التقارير المالية', group: 'المالية' },
  { id: 'downloads', label: 'المزامنة وتحميل APK / EXE', group: 'النظام' },
  { id: 'settings', label: 'الإعدادات والقوالب', group: 'النظام' },
];

export interface StaffPermissionPreset {
  id: string;
  label: string;
  navs: NavSection[];
  permissions: StaffActionPermissions;
}

export const STAFF_PERMISSION_PRESETS: StaffPermissionPreset[] = [
  {
    id: 'cashier',
    label: 'كاشير ومبيعات',
    navs: ['dashboard', 'invoices', 'inventory', 'imeis', 'parties'],
    permissions: {
      canDelete: false,
      canEditPosted: false,
      canViewCostAndProfit: false,
      canManageCashboxes: false,
    },
  },
  {
    id: 'technician',
    label: 'فني صيانة',
    navs: ['dashboard', 'maintenance', 'inventory', 'imeis', 'parties'],
    permissions: {
      canDelete: false,
      canEditPosted: false,
      canViewCostAndProfit: false,
      canManageCashboxes: false,
    },
  },
  {
    id: 'collector',
    label: 'محصّل ديون وأقساط',
    navs: ['dashboard', 'collections', 'installments', 'parties', 'accounting'],
    permissions: {
      canDelete: false,
      canEditPosted: false,
      canViewCostAndProfit: false,
      canManageCashboxes: false,
    },
  },
  {
    id: 'accountant',
    label: 'محاسب عام',
    navs: ['dashboard', 'smart_accountant', 'invoices', 'accounting', 'parties', 'reports', 'collections', 'installments'],
    permissions: {
      canDelete: false,
      canEditPosted: true,
      canViewCostAndProfit: true,
      canManageCashboxes: true,
    },
  },
  {
    id: 'full_employee',
    label: 'صلاحيات تشغيلية كاملة',
    navs: [
      'dashboard',
      'smart_accountant',
      'invoices',
      'inventory',
      'imeis',
      'maintenance',
      'installments',
      'collections',
      'parties',
      'accounting',
      'reports',
    ],
    permissions: {
      canDelete: true,
      canEditPosted: true,
      canViewCostAndProfit: true,
      canManageCashboxes: true,
    },
  },
];

const VALID_NAV_SET = new Set<NavSection>(ALL_NAV_SECTIONS);

export const MANAGER_ACCOUNT_ID = 'staff_manager';
export const DEFAULT_EMPLOYEE_1_ID = 'staff_emp_1';
export const DEFAULT_EMPLOYEE_OMAR_ID = 'staff_emp_omar';

export const OMAR_ALLOWED_NAVS: NavSection[] = [
  'dashboard',
  'smart_accountant',
  'invoices',
  'inventory',
  'imeis',
  'maintenance',
  'installments',
  'collections',
  'parties',
  'accounting',
];

export const OMAR_PERMISSIONS: StaffActionPermissions = {
  canDelete: false,
  canEditPosted: true,
  canViewCostAndProfit: false,
  canManageCashboxes: true,
};

export function createDefaultStaffAccounts(): StaffAccount[] {
  const now = new Date().toISOString().slice(0, 10);
  return [
    {
      id: MANAGER_ACCOUNT_ID,
      name: 'المدير',
      role: 'manager',
      passwordSalt: '',
      passwordHash: '',
      allowedNavs: [...ALL_NAV_SECTIONS],
      permissions: { ...FULL_MANAGER_PERMISSIONS },
      active: true,
      createdAt: now,
      lastLoginAt: '',
    },
    {
      id: DEFAULT_EMPLOYEE_1_ID,
      name: 'الموظف 1',
      role: 'employee',
      passwordSalt: '',
      passwordHash: '',
      allowedNavs: ['dashboard', 'invoices', 'inventory', 'imeis', 'maintenance', 'parties'],
      permissions: { ...DEFAULT_EMPLOYEE_PERMISSIONS },
      active: true,
      createdAt: now,
      lastLoginAt: '',
    },
    {
      id: DEFAULT_EMPLOYEE_OMAR_ID,
      name: 'عمر',
      role: 'employee',
      passwordSalt: '',
      passwordHash: '',
      allowedNavs: [...OMAR_ALLOWED_NAVS],
      permissions: { ...OMAR_PERMISSIONS },
      active: true,
      createdAt: now,
      lastLoginAt: '',
    },
  ];
}

export async function buildConfiguredManagerAndOmarAccounts(
  existingRaw?: StaffAccount[] | null
): Promise<StaffAccount[]> {
  const normalized = normalizeStaffAccounts(existingRaw);
  const today = new Date().toISOString().slice(0, 10);

  const mgrSalt = generateRandomSalt();
  const mgrHash = await hashStaffPassword('7744', mgrSalt);

  const omarSalt = generateRandomSalt();
  const omarHash = await hashStaffPassword('1234', omarSalt);

  let hasOmar = false;
  const updated = normalized.map((acc) => {
    if (acc.role === 'manager') {
      return {
        ...acc,
        passwordSalt: mgrSalt,
        passwordHash: mgrHash,
        allowedNavs: [...ALL_NAV_SECTIONS],
        permissions: { ...FULL_MANAGER_PERMISSIONS },
        active: true,
      };
    }
    if (acc.id === DEFAULT_EMPLOYEE_OMAR_ID || String(acc.name || '').trim() === 'عمر') {
      hasOmar = true;
      return {
        ...acc,
        name: 'عمر',
        passwordSalt: omarSalt,
        passwordHash: omarHash,
        allowedNavs: [...OMAR_ALLOWED_NAVS],
        permissions: { ...OMAR_PERMISSIONS },
        active: true,
      };
    }
    return acc;
  });

  if (!hasOmar) {
    updated.push({
      id: DEFAULT_EMPLOYEE_OMAR_ID,
      name: 'عمر',
      role: 'employee',
      passwordSalt: omarSalt,
      passwordHash: omarHash,
      allowedNavs: [...OMAR_ALLOWED_NAVS],
      permissions: { ...OMAR_PERMISSIONS },
      active: true,
      createdAt: today,
      lastLoginAt: '',
    });
  }

  return updated;
}

export function normalizeStaffAccounts(raw?: StaffAccount[] | null): StaffAccount[] {
  const defaults = createDefaultStaffAccounts();
  if (!Array.isArray(raw) || raw.length === 0) {
    return defaults;
  }

  const seen = new Set<string>();
  const cleaned: StaffAccount[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim().slice(0, 64);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const role = item.role === 'manager' ? 'manager' : 'employee';
    const rawNavs = Array.isArray(item.allowedNavs) ? item.allowedNavs : [];
    const safeNavs: NavSection[] =
      role === 'manager'
        ? [...ALL_NAV_SECTIONS]
        : Array.from(
            new Set(
              rawNavs.filter(
                (n): n is NavSection =>
                  typeof n === 'string' && VALID_NAV_SET.has(n as NavSection) && n !== 'staff'
              )
            )
          );

    if (role === 'employee' && safeNavs.length === 0) {
      safeNavs.push('dashboard');
    }

    const rawPerms = item.permissions && typeof item.permissions === 'object' ? item.permissions : null;
    const safePermissions: StaffActionPermissions =
      role === 'manager'
        ? { ...FULL_MANAGER_PERMISSIONS }
        : {
            canDelete: Boolean(rawPerms?.canDelete),
            canEditPosted: Boolean(rawPerms?.canEditPosted),
            canViewCostAndProfit: Boolean(rawPerms?.canViewCostAndProfit),
            canManageCashboxes: Boolean(rawPerms?.canManageCashboxes),
          };

    cleaned.push({
      id,
      name: String(item.name || (role === 'manager' ? 'المدير' : 'موظف')).trim().slice(0, 80) || 'موظف',
      role,
      passwordSalt: String(item.passwordSalt || '').trim().slice(0, 64),
      passwordHash: String(item.passwordHash || '').trim().slice(0, 128),
      allowedNavs: safeNavs,
      permissions: safePermissions,
      active: role === 'manager' ? true : item.active !== false,
      createdAt: String(item.createdAt || '').trim().slice(0, 32),
      lastLoginAt: String(item.lastLoginAt || '').trim().slice(0, 40),
    });
  }

  const managerIndex = cleaned.findIndex((a) => a.role === 'manager');
  if (managerIndex === -1) {
    cleaned.unshift(defaults[0]);
  } else if (managerIndex > 0) {
    const [mgr] = cleaned.splice(managerIndex, 1);
    cleaned.unshift(mgr);
  }

  return cleaned.slice(0, 30);
}

export function getEffectiveAllowedNavs(account: StaffAccount | null): NavSection[] {
  if (!account || account.role === 'manager') {
    return ALL_NAV_SECTIONS;
  }
  const filtered = account.allowedNavs.filter((n) => n !== 'staff' && VALID_NAV_SET.has(n));
  if (
    !filtered.includes('statement') &&
    (filtered.includes('accounting') || filtered.includes('reports') || filtered.includes('parties'))
  ) {
    filtered.push('statement');
  }
  return filtered.length > 0 ? filtered : ['dashboard'];
}

export function getEffectiveStaffPermissions(account: StaffAccount | null): StaffActionPermissions {
  if (!account || account.role === 'manager') {
    return { ...FULL_MANAGER_PERMISSIONS };
  }
  return {
    canDelete: Boolean(account.permissions?.canDelete),
    canEditPosted: Boolean(account.permissions?.canEditPosted),
    canViewCostAndProfit: Boolean(account.permissions?.canViewCostAndProfit),
    canManageCashboxes: Boolean(account.permissions?.canManageCashboxes),
  };
}

export function hasStaffPassword(account: StaffAccount): boolean {
  return Boolean(account.passwordSalt && account.passwordHash && account.passwordHash.length >= 32);
}

export function generateRandomSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Pure-JS SHA-256 fallback for non-HTTPS desktop contexts (e.g., local HTTP Electron/WebView)
 * where window.crypto.subtle may be unavailable.
 */
function sha256FallbackHex(input: string): string {
  const utf8Bytes =
    typeof TextEncoder !== 'undefined'
      ? Array.from(new TextEncoder().encode(input))
      : Array.from(input, (ch) => ch.charCodeAt(0) & 0xff);
  const msgLen = utf8Bytes.length;
  const words: number[] = [];
  for (let i = 0; i < msgLen; i++) {
    words[i >> 2] |= (utf8Bytes[i] & 0xff) << (24 - (i % 4) * 8);
  }
  words[msgLen >> 2] |= 0x80 << (24 - (msgLen % 4) * 8);
  words[(((msgLen + 8) >> 6) + 1) * 16 - 1] = msgLen * 8;

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const W = new Array<number>(64);

  for (let i = 0; i < words.length; i += 16) {
    for (let t = 0; t < 16; t++) W[t] = words[i + t] | 0;
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
      const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    H[0] = (H[0] + a) | 0;
    H[1] = (H[1] + b) | 0;
    H[2] = (H[2] + c) | 0;
    H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0;
    H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0;
    H[7] = (H[7] + h) | 0;
  }

  return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

async function hashLegacySha256(password: string, salt: string): Promise<string> {
  const normalized = `amh_staff_v1:${salt}:${password}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    try {
      const data = new TextEncoder().encode(normalized);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      return sha256FallbackHex(normalized);
    }
  }
  return sha256FallbackHex(normalized);
}

async function hashPbkdf2Sha256(password: string, salt: string, iterations = 100000): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle || typeof TextEncoder === 'undefined') {
    return null;
  }
  try {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(`amh_staff_v2:${password}`),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derived = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(`amh_salt:${salt}`),
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    const hex = Array.from(new Uint8Array(derived))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `pbkdf2$${iterations}$${hex}`;
  } catch {
    return null;
  }
}

export async function hashStaffPassword(password: string, salt: string): Promise<string> {
  const strong = await hashPbkdf2Sha256(password, salt, 100000);
  if (strong) return strong;
  return hashLegacySha256(password, salt);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyStaffPassword(
  password: string,
  salt: string | undefined,
  expectedHash: string | undefined
): Promise<boolean> {
  if (!salt || !expectedHash) return false;
  if (expectedHash.startsWith('pbkdf2$')) {
    const parts = expectedHash.split('$');
    const iterations = Number(parts[1]);
    if (parts.length === 3 && Number.isFinite(iterations) && iterations >= 10000 && iterations <= 1000000) {
      const computed = await hashPbkdf2Sha256(password, salt, iterations);
      return computed ? timingSafeEqualStr(computed, expectedHash) : false;
    }
    return false;
  }
  // Backward-compatible verification for existing v1 SHA-256 hashes stored in Firestore
  const computed = await hashLegacySha256(password, salt);
  return timingSafeEqualStr(computed, expectedHash);
}

const STAFF_SESSION_KEY_PREFIX = 'amh_active_staff_v1_';

export function loadActiveStaffSessionId(uid: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.sessionStorage.getItem(`${STAFF_SESSION_KEY_PREFIX}${uid}`);
    return val ? val.trim() : null;
  } catch {
    return null;
  }
}

export function saveActiveStaffSessionId(uid: string, staffId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const key = `${STAFF_SESSION_KEY_PREFIX}${uid}`;
    if (!staffId) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, staffId);
    }
  } catch {
    // Ignore storage restrictions
  }
}
