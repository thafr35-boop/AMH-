import { useCallback, useEffect, useRef, useState } from 'react';
import { suppressBeforeUnloadTemporarily } from '../lib/navigationSafety';

export type SequentialContactMode = 'whatsapp' | 'sms' | 'call';

export interface SequentialContactItem {
  id: string;
  name: string;
  phone: string;
  href: string;
  message?: string;
  preferredApp?: 'whatsapp' | 'whatsapp_business';
}

export interface ActiveSequentialQueue {
  mode: SequentialContactMode;
  items: SequentialContactItem[];
  index: number;
  awaitingReturn: boolean;
}

export const SEQUENTIAL_MODE_LABELS: Record<SequentialContactMode, string> = {
  whatsapp: 'واتساب متسلسل',
  sms: 'رسالة نصية متسلسلة',
  call: 'مكالمة متسلسلة',
};

function triggerExternalLinkSafely(item: SequentialContactItem, mode: SequentialContactMode): void {
  const href = item.href;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  suppressBeforeUnloadTemporarily(3000);

  if (mode === 'whatsapp') {
    const w = window as Window & {
      AMHNativeSms?: {
        openWhatsAppDirect?: (phone: string, message: string, preferredPackage: string) => boolean;
      };
    };
    if (w.AMHNativeSms && typeof w.AMHNativeSms.openWhatsAppDirect === 'function') {
      try {
        const pkg = item.preferredApp === 'whatsapp_business' ? 'com.whatsapp.w4b' : 'com.whatsapp';
        if (w.AMHNativeSms.openWhatsAppDirect(item.phone || '', item.message || '', pkg)) {
          return;
        }
      } catch {
        // Fall through to link click
      }
    }
  }

  if (!href) return;
  try {
    const a = document.createElement('a');
    a.href = href;
    // Never use target="_blank" for native custom schemes (whatsapp://, intent://, sms:, tel:)
    if (mode === 'whatsapp' && /^https?:\/\//i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      try {
        a.remove();
      } catch {
        // ignore cleanup error
      }
    }, 100);
  } catch {
    try {
      suppressBeforeUnloadTemporarily(3000);
      window.location.href = href;
    } catch {
      // ignore navigation error
    }
  }
}

export function useSequentialContactQueue() {
  const [queue, setQueue] = useState<ActiveSequentialQueue | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const queueRef = useRef<ActiveSequentialQueue | null>(null);
  queueRef.current = queue;

  const leftAppRef = useRef(false);
  const lastLaunchAtRef = useRef(0);
  const lastAdvanceAtRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const launchIndex = useCallback(
    (q: ActiveSequentialQueue, idx: number) => {
      const target = q.items[idx];
      if (!target) {
        setQueue(null);
        leftAppRef.current = false;
        showNotice(`اكتملت قائمة ${SEQUENTIAL_MODE_LABELS[q.mode]} (${q.items.length} حساب)`);
        return;
      }
      leftAppRef.current = false;
      lastLaunchAtRef.current = Date.now();
      const nextState: ActiveSequentialQueue = {
        ...q,
        index: idx,
        awaitingReturn: true,
      };
      setQueue(nextState);
      queueRef.current = nextState;
      triggerExternalLinkSafely(target, q.mode);
    },
    [showNotice]
  );

  const startQueue = useCallback(
    (mode: SequentialContactMode, items: SequentialContactItem[], skippedNoPhone = 0) => {
      if (items.length === 0) {
        showNotice('لا توجد أرقام هاتف صالحة بين الحسابات المحددة.');
        return false;
      }
      if (skippedNoPhone > 0) {
        showNotice(
          `بدأ ${SEQUENTIAL_MODE_LABELS[mode]} لـ ${items.length} حساب (تم تخطي ${skippedNoPhone} بدون رقم)`
        );
      }
      const nextQueue: ActiveSequentialQueue = {
        mode,
        items,
        index: 0,
        awaitingReturn: true,
      };
      launchIndex(nextQueue, 0);
      return true;
    },
    [launchIndex, showNotice]
  );

  const advanceNext = useCallback(() => {
    const cur = queueRef.current;
    if (!cur) return;
    const now = Date.now();
    if (now - lastAdvanceAtRef.current < 450) return;
    lastAdvanceAtRef.current = now;
    const nextIdx = cur.index + 1;
    if (nextIdx >= cur.items.length) {
      setQueue(null);
      queueRef.current = null;
      leftAppRef.current = false;
      showNotice(`اكتملت قائمة ${SEQUENTIAL_MODE_LABELS[cur.mode]} (${cur.items.length} حساب)`);
      return;
    }
    launchIndex(cur, nextIdx);
  }, [launchIndex, showNotice]);

  const reopenCurrent = useCallback(() => {
    const cur = queueRef.current;
    if (!cur) return;
    launchIndex(cur, cur.index);
  }, [launchIndex]);

  const stopQueue = useCallback(() => {
    setQueue(null);
    queueRef.current = null;
    leftAppRef.current = false;
  }, []);

  useEffect(() => {
    if (!queue) return;

    const markLeft = () => {
      if (queueRef.current?.awaitingReturn) {
        leftAppRef.current = true;
      }
    };

    const handleReturn = () => {
      const cur = queueRef.current;
      if (!cur || !cur.awaitingReturn || !leftAppRef.current) return;
      const now = Date.now();
      if (now - lastLaunchAtRef.current < 700) return;
      if (now - lastAdvanceAtRef.current < 900) return;
      leftAppRef.current = false;
      window.setTimeout(() => {
        if (!queueRef.current || !queueRef.current.awaitingReturn) return;
        const idx = queueRef.current.index + 1;
        lastAdvanceAtRef.current = Date.now();
        if (idx >= queueRef.current.items.length) {
          const total = queueRef.current.items.length;
          const modeLabel = SEQUENTIAL_MODE_LABELS[queueRef.current.mode];
          setQueue(null);
          queueRef.current = null;
          showNotice(`اكتملت قائمة ${modeLabel} (${total} حساب)`);
          return;
        }
        launchIndex(queueRef.current, idx);
      }, 280);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        markLeft();
      } else if (document.visibilityState === 'visible') {
        handleReturn();
      }
    };

    const onBlur = () => markLeft();
    const onFocus = () => handleReturn();

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [queue, launchIndex, showNotice]);

  return {
    queue,
    notice,
    dismissNotice: () => setNotice(null),
    startQueue,
    advanceNext,
    reopenCurrent,
    stopQueue,
  };
}

/**
 * Returns pointer handlers that trigger onLongPress after ~480ms without moving >10px.
 */
export function useLongPressHandlers(onLongPress: () => void, delayMs = 480) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const triggeredRef = useRef(false);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Ignore right-clicks or interactive nested buttons/links/inputs
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea')) return;
      triggeredRef.current = false;
      startPosRef.current = { x: e.clientX, y: e.clientY };
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        triggeredRef.current = true;
        timerRef.current = null;
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(25);
          }
        } catch {
          // ignore vibration errors
        }
        onLongPress();
      }, delayMs);
    },
    [onLongPress, delayMs]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!startPosRef.current) return;
      const dx = Math.abs(e.clientX - startPosRef.current.x);
      const dy = Math.abs(e.clientY - startPosRef.current.y);
      if (dx > 10 || dy > 10) {
        clear();
      }
    },
    [clear]
  );

  const consumeTriggered = useCallback(() => {
    if (triggeredRef.current) {
      triggeredRef.current = false;
      return true;
    }
    return false;
  }, []);

  useEffect(() => clear, [clear]);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: React.MouseEvent) => {
      if (triggeredRef.current) e.preventDefault();
    },
    consumeTriggered,
  };
}
