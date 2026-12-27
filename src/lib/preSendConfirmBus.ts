export type SendChannelBadge =
  | 'whatsapp'
  | 'whatsapp_group'
  | 'sms'
  | 'whatsapp_pdf'
  | 'whatsapp_image';

export interface SendConfirmationRequest {
  channel: SendChannelBadge;
  channelLabel: string;
  title: string;
  recipientLabel: string;
  recipientPhone?: string;
  recipientCount?: number;
  recipientsPreview?: string[];
  previewText: string;
  attachmentLabel?: string;
  isAutomatic?: boolean;
  /** Only scheduled messages show the pre-send confirmation modal ("نعم / لا"). All other notifications send silently. */
  isScheduled?: boolean;
  dedupeKey?: string;
}

export interface QueuedSendConfirmation {
  id: number;
  request: SendConfirmationRequest;
}

type QueueItem = {
  id: number;
  request: SendConfirmationRequest;
  waiters: Array<(approved: boolean) => void>;
};

let nextId = 1;
const queue: QueueItem[] = [];
const listeners = new Set<(snapshot: { current: QueuedSendConfirmation | null; pendingCount: number }) => void>();

function notifyListeners(): void {
  const current = queue[0] ? { id: queue[0].id, request: queue[0].request } : null;
  const snapshot = { current, pendingCount: queue.length };
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // ignore subscriber errors
    }
  });
}

/**
 * Prompts the user via the unified AMH Pre-Send React modal ("هل تريد الإرسال؟ نعم / لا")
 * strictly for scheduled messages (`isScheduled: true`).
 * All other notifications (inputs/outputs, vouchers, invoices, returns, immediate sends)
 * are auto-approved silently without interrupting the user.
 * Fail-closed for scheduled messages: returns `false` if no UI listener is mounted or if cancelled.
 */
export function requestSendConfirmation(request: SendConfirmationRequest): Promise<boolean> {
  if (request.isScheduled !== true) {
    return Promise.resolve(true);
  }
  if (typeof window === 'undefined' || listeners.size === 0) {
    return Promise.resolve(false);
  }

  const dedupeKey = request.dedupeKey?.trim();
  if (dedupeKey) {
    const existing = queue.find((item) => item.request.dedupeKey === dedupeKey);
    if (existing) {
      return new Promise<boolean>((resolve) => {
        existing.waiters.push(resolve);
      });
    }
  }

  return new Promise<boolean>((resolve) => {
    const item: QueueItem = {
      id: nextId++,
      request,
      waiters: [resolve],
    };
    queue.push(item);
    notifyListeners();
  });
}

export function resolveCurrentSendConfirmation(id: number, approved: boolean): void {
  const idx = queue.findIndex((item) => item.id === id);
  if (idx === -1) return;
  const [item] = queue.splice(idx, 1);
  notifyListeners();
  for (const resolve of item.waiters) {
    try {
      resolve(Boolean(approved));
    } catch {
      // ignore waiter errors
    }
  }
}

export function subscribeSendConfirmationQueue(
  listener: (snapshot: { current: QueuedSendConfirmation | null; pendingCount: number }) => void
): () => void {
  listeners.add(listener);
  listener({
    current: queue[0] ? { id: queue[0].id, request: queue[0].request } : null,
    pendingCount: queue.length,
  });
  return () => {
    listeners.delete(listener);
  };
}
