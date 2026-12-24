import { useEffect, useRef } from 'react';

interface RegisteredBackHandler {
  id: number;
  priority: number;
  seq: number;
  onBack: () => void;
}

const BACK_SLOT_KEY = 'amhBackSlot';
type BackSlotKind = 'base' | 'guard';

let nextHandlerId = 1;
let nextSeq = 1;
const activeHandlers = new Map<number, RegisteredBackHandler>();
const subscribers = new Set<() => void>();

let suppressAutoArmUntil = 0;

function notifySubscribers(): void {
  subscribers.forEach((cb) => {
    try {
      cb();
    } catch {
      // Ignore subscriber failures
    }
  });
}

function getCurrentBackSlot(): BackSlotKind | null {
  if (typeof window === 'undefined') return null;
  const st = window.history.state as Record<string, unknown> | null;
  if (!st || typeof st !== 'object') return null;
  return st[BACK_SLOT_KEY] === 'base' || st[BACK_SLOT_KEY] === 'guard'
    ? (st[BACK_SLOT_KEY] as BackSlotKind)
    : null;
}

/**
 * Ensures the browser history stack always has a safe `[base, guard]` pair
 * so pressing the phone's hardware/gesture Back button fires `popstate` inside
 * the app instead of closing the browser tab or exiting the APK WebView.
 */
export function ensureMobileBackGuard(force = false): void {
  if (typeof window === 'undefined') return;
  if (!force && Date.now() < suppressAutoArmUntil) return;
  try {
    const slot = getCurrentBackSlot();
    if (slot === 'guard') return;

    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const existingState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};

    if (slot !== 'base') {
      window.history.replaceState({ ...existingState, [BACK_SLOT_KEY]: 'base' }, '', currentUrl);
    }
    window.history.pushState({ ...existingState, [BACK_SLOT_KEY]: 'guard' }, '', currentUrl);
  } catch {
    // Ignore history restrictions in sandboxed frames
  }
}

export function suspendMobileBackGuardBriefly(durationMs: number): void {
  suppressAutoArmUntil = Date.now() + Math.max(0, durationMs);
}

export function clearMobileBackGuardSuspension(): void {
  suppressAutoArmUntil = 0;
}

export function getActiveMobileBackHandlerCount(): number {
  return activeHandlers.size;
}

export function subscribeMobileBackHandlers(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

/**
 * Invokes the highest-priority (and most recently opened) registered overlay/sub-view
 * back handler. Returns `true` if a handler consumed the back action.
 */
export function triggerTopMobileBackHandler(minPriority = 0): boolean {
  let top: RegisteredBackHandler | null = null;
  activeHandlers.forEach((entry) => {
    if (entry.priority < minPriority) return;
    if (
      !top ||
      entry.priority > top.priority ||
      (entry.priority === top.priority && entry.seq > top.seq)
    ) {
      top = entry;
    }
  });
  if (!top) return false;
  try {
    (top as RegisteredBackHandler).onBack();
  } catch {
    // Ignore handler errors so back navigation never crashes
  }
  return true;
}

/**
 * Registers an overlay, drawer, modal, or full-screen sub-view to intercept
 * the phone's Back button (and top-bar Back arrow) while `isActive` is true.
 *
 * Suggested priorities:
 * - 35+: Nested dropdowns / pickers inside modals
 * - 25-30: Top-level drawers, preview modals, WhatsApp/Scanner modals
 * - 20: Module modals (create/edit/statement/print)
 * - 10-14: Full-screen sub-views (e.g. mobile party ledger, cashbox ledger, list/quotes mode)
 * - 5: Secondary inner tabs
 */
export function useMobileBackHandler(
  isActive: boolean,
  onBack: () => void,
  priority = 20
): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!isActive) return;
    const id = nextHandlerId++;
    const seq = nextSeq++;
    activeHandlers.set(id, {
      id,
      priority,
      seq,
      onBack: () => onBackRef.current(),
    });
    ensureMobileBackGuard(true);
    notifySubscribers();
    return () => {
      activeHandlers.delete(id);
      notifySubscribers();
    };
  }, [isActive, priority]);
}
