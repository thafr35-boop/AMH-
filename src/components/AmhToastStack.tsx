import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import {
  subscribeSystemNotifications,
  type SystemBarNotificationItem,
} from '../lib/systemNotifications';

interface ActiveToast {
  id: string;
  item: SystemBarNotificationItem;
}

const TOAST_TTL_MS = 4200;

export function AmhToastStack() {
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const mountedAtRef = useRef<number>(Date.now());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    const unsub = subscribeSystemNotifications((items) => {
      const fresh = items
        .filter((item) => {
          if (seenIdsRef.current.has(item.id)) return false;
          // Show only notifications generated after shell mounted to avoid re-toasting stale history
          return item.timestampMs >= mountedAtRef.current - 500;
        })
        .slice(0, 2);

      if (fresh.length === 0) return;

      fresh.forEach((item) => seenIdsRef.current.add(item.id));

      setToasts((prev) => {
        const next = [...fresh.map((item) => ({ id: item.id, item })), ...prev].slice(0, 3);
        return next;
      });

      fresh.forEach((item) => {
        const tid = window.setTimeout(() => {
          timers.delete(item.id);
          setToasts((prev) => prev.filter((t) => t.id !== item.id));
        }, TOAST_TTL_MS);
        timers.set(item.id, tid);
      });
    });

    return () => {
      unsub();
      timers.forEach((tid) => window.clearTimeout(tid));
      timers.clear();
    };
  }, []);

  if (toasts.length === 0) return null;

  const dismiss = (id: string) => {
    const tid = timersRef.current.get(id);
    if (tid !== undefined) {
      window.clearTimeout(tid);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <div
      className="no-print fixed top-16 left-4 z-[85] pointer-events-none flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]"
      dir="rtl"
      aria-live="polite"
    >
      {toasts.map(({ id, item }) => {
        const accent =
          item.kind === 'success'
            ? {
                border: 'border-emerald-500/40',
                bar: 'bg-emerald-400',
                icon: <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />,
              }
            : item.kind === 'error'
            ? {
                border: 'border-rose-500/45',
                bar: 'bg-rose-400',
                icon: <XCircle className="w-4 h-4 text-rose-400 shrink-0" />,
              }
            : item.kind === 'warning'
            ? {
                border: 'border-amber-400/45',
                bar: 'bg-amber-400',
                icon: <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />,
              }
            : item.kind === 'reminder'
            ? {
                border: 'border-[#D4AF37]/45',
                bar: 'bg-[#E5C158]',
                icon: <BellRing className="w-4 h-4 text-[#E5C158] shrink-0" />,
              }
            : {
                border: 'border-[#D4AF37]/35',
                bar: 'bg-[#D4AF37]',
                icon: <Info className="w-4 h-4 text-[#E5C158] shrink-0" />,
              };

        return (
          <div
            key={id}
            className={`amh-toast-in pointer-events-auto relative overflow-hidden rounded-xl bg-[#12161F]/95 border ${accent.border} text-[#F8F9FA] shadow-2xl backdrop-blur-md`}
          >
            <div className="px-3.5 py-2.5 flex items-start gap-2.5">
              <div className="mt-0.5">{accent.icon}</div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-[#F8F9FA] leading-snug truncate">
                  {item.title}
                </div>
                {item.body && (
                  <p className="text-[11px] text-slate-300 leading-relaxed mt-0.5 line-clamp-2">
                    {item.body}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(id)}
                aria-label="إغلاق الإشعار"
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="h-[2px] w-full bg-white/[0.06] overflow-hidden">
              <div className={`h-full w-full ${accent.bar} amh-toast-progress`} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
