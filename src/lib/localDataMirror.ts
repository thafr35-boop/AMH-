import type {
  Account,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  Party,
  Product,
  RepairCard,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

export interface LocalDataMirrorPayload {
  uid: string;
  updatedAt: number;
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  settings: WorkspaceSettings | null;
}

const DB_NAME = 'AMH_Local_UI_Mirror_v1';
const STORE_NAME = 'workspace_mirrors';
const DB_VERSION = 1;

function openMirrorDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function scoreMirrorPayload(p: LocalDataMirrorPayload | null | undefined): number {
  if (!p) return 0;
  return (
    (p.products?.length || 0) * 10 +
    (p.parties?.length || 0) * 10 +
    (p.invoices?.length || 0) * 10 +
    (p.vouchers?.length || 0) * 10 +
    (p.repairs?.length || 0) * 10 +
    (p.imeis?.length || 0) * 5 +
    (p.installments?.length || 0) * 5
  );
}

export async function loadLocalDataMirror(uid: string): Promise<LocalDataMirrorPayload | null> {
  if (!uid) return null;
  const db = await openMirrorDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const all = (req.result || []) as LocalDataMirrorPayload[];
        const exact = all.find((item) => item && item.uid === uid) || null;
        if (exact && scoreMirrorPayload(exact) > 0) {
          resolve(exact);
          return;
        }
        // Fallback: if exact uid mirror is empty/missing, find the richest mirror on this device
        let best: LocalDataMirrorPayload | null = exact;
        let bestScore = scoreMirrorPayload(exact);
        for (const candidate of all) {
          const s = scoreMirrorPayload(candidate);
          if (s > bestScore) {
            bestScore = s;
            best = candidate;
          }
        }
        resolve(best);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalDataMirror(payload: LocalDataMirrorPayload): Promise<void> {
  if (!payload.uid) return;
  const incomingScore = scoreMirrorPayload(payload);
  // Never overwrite an existing mirror that has real user records with an empty state
  if (incomingScore === 0) {
    const existing = await loadLocalDataMirror(payload.uid);
    if (existing && scoreMirrorPayload(existing) > 0) {
      return;
    }
  }
  const db = await openMirrorDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
