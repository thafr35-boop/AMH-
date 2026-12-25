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
 * Prompts the user via the unified AMH Pre-Send React modal ("هل تريد الإرسال؟ نعم / لا").
 * Fail-closed: returns `false` if no UI listener is mounted or if the user clicks "لا، إلغاء" / closes the modal.
 */
export function requestSendConfirmation(request: SendConfirmationRequest): Promise<boolean> {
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
