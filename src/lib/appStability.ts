import {
  normalizeExchangeRateValue,
  type CashboxType,
  type CurrencyCode,
  type InvoiceItem,
  type InvoiceType,
  type NavSection,
  type PaymentMethod,
  type WarehouseCode,
} from '../types/amh';

const VALID_NAV_SECTIONS: ReadonlySet<NavSection> = new Set<NavSection>([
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
]);

export interface PersistedUiSession {
  activeNav: NavSection;
  scrollByNav: Partial<Record<NavSection, number>>;
  updatedAt: number;
}

export interface PersistedInvoiceDraft {
  mode: 'list' | 'create';
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  partyId: string;
  partyName: string;
  partyPhone: string;
  warehouse: WarehouseCode;
  cashbox: CashboxType;
  currency: CurrencyCode;
  exchangeRate: number;
  date: string;
  discount: number;
  taxRate: number;
  paidAmount: number;
  notes: string;
  items: InvoiceItem[];
  savedAt: number;
}

function uiSessionKey(uid: string): string {
  return `amh_ui_session_v2_${uid || 'default'}`;
}

function invoiceDraftKey(uid: string): string {
  return `amh_invoice_draft_v2_${uid || 'default'}`;
}

function moduleSubKey(uid: string, moduleName: string): string {
  return `amh_mod_state_v1_${uid || 'default'}_${moduleName}`;
}

export function isValidNavSection(value: unknown): value is NavSection {
  return typeof value === 'string' && VALID_NAV_SECTIONS.has(value as NavSection);
}

/**
 * Reads the last active nav section from URL hash (#nav=...) or localStorage
 * so returning from background / home screen / reload always restores the exact screen.
 */
export function loadUiSessionState(uid: string): PersistedUiSession {
  const fallback: PersistedUiSession = {
    activeNav: 'dashboard',
    scrollByNav: {},
    updatedAt: 0,
  };
  if (typeof window === 'undefined') return fallback;

  let stored: PersistedUiSession = fallback;
  try {
    const raw = window.localStorage.getItem(uiSessionKey(uid));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedUiSession>;
      if (parsed && isValidNavSection(parsed.activeNav)) {
        stored = {
          activeNav: parsed.activeNav,
          scrollByNav:
            parsed.scrollByNav && typeof parsed.scrollByNav === 'object'
              ? parsed.scrollByNav
              : {},
          updatedAt: Number(parsed.updatedAt) || 0,
        };
      }
    }
  } catch {
    // Ignore storage parse failures
  }

  // Also check URL hash (useful when OS/WebView restores the tab URL directly)
  try {
    const hash = window.location.hash || '';
    const m = hash.match(/nav=([a-z]+)/i);
    if (m?.[1] && isValidNavSection(m[1])) {
      stored = { ...stored, activeNav: m[1] };
    }
  } catch {
    // Ignore hash parse failures
  }

  return stored;
}

export function saveUiSessionState(
  uid: string,
  patch: Partial<Pick<PersistedUiSession, 'activeNav'>> & {
    scrollYForNav?: { nav: NavSection; y: number };
  }
): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadUiSessionState(uid);
    const nextNav = patch.activeNav && isValidNavSection(patch.activeNav)
      ? patch.activeNav
      : current.activeNav;
    const nextScrollMap = { ...current.scrollByNav };
    if (patch.scrollYForNav && Number.isFinite(patch.scrollYForNav.y)) {
      nextScrollMap[patch.scrollYForNav.nav] = Math.max(0, Math.round(patch.scrollYForNav.y));
    }

    const next: PersistedUiSession = {
      activeNav: nextNav,
      scrollByNav: nextScrollMap,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(uiSessionKey(uid), JSON.stringify(next));

    // Keep lightweight URL hash synced without polluting browser back stack
    if (patch.activeNav && isValidNavSection(patch.activeNav)) {
      const targetHash = `#nav=${patch.activeNav}`;
      if (window.location.hash !== targetHash) {
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${window.location.search}${targetHash}`
        );
      }
    }
  } catch {
    // Ignore quota or history restrictions in sandboxed webviews
  }
}

export function loadInvoiceDraft(uid: string): PersistedInvoiceDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(invoiceDraftKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedInvoiceDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    // Expire very stale drafts older than 14 days
    if (parsed.savedAt && Date.now() - parsed.savedAt > 14 * 24 * 60 * 60 * 1000) {
      window.localStorage.removeItem(invoiceDraftKey(uid));
      return null;
    }
    if (parsed.mode !== 'create') return null;
    return {
      mode: 'create',
      invoiceType: parsed.invoiceType || 'sale',
      paymentMethod: parsed.paymentMethod || 'credit',
      partyId: parsed.partyId || '',
      partyName: parsed.partyName || 'عميل نقدي',
      partyPhone: parsed.partyPhone || '',
      warehouse: 'main',
      cashbox: parsed.cashbox || 'main',
      currency: parsed.currency || 'YER',
      exchangeRate: normalizeExchangeRateValue(
        Number(parsed.exchangeRate) || 1,
        parsed.currency || 'YER',
        'YER'
      ),
      date: parsed.date || '',
      discount: Number(parsed.discount) || 0,
      taxRate: Number(parsed.taxRate) || 0,
      paidAmount: Number(parsed.paidAmount) || 0,
      notes: parsed.notes || '',
      items: Array.isArray(parsed.items) ? parsed.items : [],
      savedAt: Number(parsed.savedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveInvoiceDraft(uid: string, draft: PersistedInvoiceDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(invoiceDraftKey(uid), JSON.stringify(draft));
  } catch {
    // Ignore quota errors
  }
}

export function clearInvoiceDraft(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(invoiceDraftKey(uid));
  } catch {
    // Ignore storage errors
  }
}

export function loadModuleSubState<T>(uid: string, moduleName: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(moduleSubKey(uid, moduleName));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveModuleSubState<T>(uid: string, moduleName: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(moduleSubKey(uid, moduleName), JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

let stabilityGuardsInstalled = false;

/**
 * Installs non-invasive runtime stability guards so background/resume transitions,
 * cancelled Web Share dialogs, aborted camera streams, or flaky offline requests
 * never throw uncaught errors that crash or reset the UI.
 */
export function installGlobalStabilityGuards(): void {
  if (typeof window === 'undefined' || stabilityGuardsInstalled) return;
  stabilityGuardsInstalled = true;

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? `${reason.name}: ${reason.message}`
        : typeof reason === 'string'
        ? reason
        : '';

    const isBenignLifecycleError =
      /AbortError|Target ID already exists|NotAllowedError.*share|WakeLock|ResizeObserver|ChunkLoadError|Failed to fetch dynamically imported module|NetworkError|The user aborted a request|Quota limit exceeded|resource[-_ ]?exhausted|ServiceWorker|workbox/i.test(
        msg
      );

    if (isBenignLifecycleError) {
      event.preventDefault();
      console.warn('[AMH Stability] Prevented transient lifecycle rejection:', msg);
    }
  });
}
