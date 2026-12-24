/**
 * Lightweight global registry tracking open unsaved forms/drafts (Invoices, Vouchers, etc.)
 * so closing the browser tab warns the user even before any cloud sync is pending.
 */

const activeDirtyKeys = new Map<string, string>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function setUnsavedDraft(key: string, label: string | null): void {
  const prev = activeDirtyKeys.get(key) ?? null;
  if (label) {
    if (prev === label) return;
    activeDirtyKeys.set(key, label);
    notify();
  } else if (prev !== null) {
    activeDirtyKeys.delete(key);
    notify();
  }
}

export function hasUnsavedDrafts(): boolean {
  return activeDirtyKeys.size > 0;
}

export function getUnsavedDraftLabels(): string[] {
  return Array.from(activeDirtyKeys.values());
}

export function subscribeUnsavedDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
