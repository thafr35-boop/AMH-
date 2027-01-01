import { useCallback, useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';

function isEmbeddedDesktopWindowHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLocal) return false;
  if (window.location.port === '45731') return true;
  if (typeof (window as { chrome?: { webview?: unknown } }).chrome?.webview !== 'undefined') {
    return true;
  }
  try {
    if (new URLSearchParams(window.location.search).get('embedded') === '1') return true;
    return window.sessionStorage.getItem('amh_embedded_exe_v1') === '1';
  } catch {
    return false;
  }
}

interface WindowControlState {
  supported: boolean;
  frameless: boolean;
  maximized: boolean;
}

const DEFAULT_STATE: WindowControlState = {
  supported: false,
  frameless: false,
  maximized: true,
};

let cachedProbe: Promise<WindowControlState> | null = null;

function probeDesktopWindowState(): Promise<WindowControlState> {
  if (typeof window === 'undefined' || !isEmbeddedDesktopWindowHost()) {
    return Promise.resolve(DEFAULT_STATE);
  }
  if (!cachedProbe) {
    cachedProbe = (async () => {
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 1200);
        try {
          const res = await fetch('/__amh_window/state', {
            cache: 'no-store',
            signal: ctrl.signal,
          });
          if (!res.ok) return DEFAULT_STATE;
          const data = (await res.json()) as {
            ok?: boolean;
            supported?: boolean;
            frameless?: boolean;
            maximized?: boolean;
          };
          return {
            supported: Boolean(data?.ok && data?.supported),
            frameless: Boolean(data?.ok && data?.frameless),
            maximized: Boolean(data?.maximized),
          };
        } finally {
          window.clearTimeout(timer);
        }
      } catch {
        return DEFAULT_STATE;
      }
    })();
  }
  return cachedProbe;
}

/**
 * Triggers native Win32 window drag on the frameless EXE window when the user
 * presses down on an empty area of the top toolbar.
 */
export function startDesktopWindowDrag(e: React.MouseEvent<HTMLElement>): void {
  if (e.button !== 0) return;
  if (typeof window === 'undefined' || !isEmbeddedDesktopWindowHost()) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, a, input, select, textarea, [role="button"], [data-no-drag]')) {
    return;
  }
  void fetch('/__amh_window/drag', { method: 'POST', cache: 'no-store' }).catch(() => {});
}

const WINDOW_STATE_EVENT = 'amh-window-state-change';

function emitWindowMaximized(maximized: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(WINDOW_STATE_EVENT, { detail: { maximized } }));
}

export function toggleDesktopWindowMaximize(): void {
  if (typeof window === 'undefined' || !isEmbeddedDesktopWindowHost()) return;
  void fetch('/__amh_window/maximize', { method: 'POST', cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as { maximized?: boolean } | null;
      if (typeof data?.maximized === 'boolean') {
        emitWindowMaximized(Boolean(data.maximized));
      }
    })
    .catch(() => {});
}

interface DesktopWindowControlsProps {
  /** Render slightly elevated capsule when overlaid on AuthGate corner */
  floating?: boolean;
}

let lastSyncedCropKey = '';

function measureChromiumCaptionPx(): number {
  if (typeof window === 'undefined') return 0;
  const diff = window.outerHeight - window.innerHeight;
  if (!Number.isFinite(diff) || diff < 18 || diff > 84) return 0;
  const dpr = window.devicePixelRatio || 1;
  return Math.min(96, Math.max(0, Math.round(diff * dpr)));
}

function syncChromiumTitlebarCrop(noSnap = false, force = false): void {
  if (typeof window === 'undefined' || !isEmbeddedDesktopWindowHost()) return;
  const cropPx = measureChromiumCaptionPx();
  const dpr = window.devicePixelRatio || 1;
  const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
  const availLeft = Math.round((scr.availLeft || 0) * dpr);
  const availTop = Math.round((scr.availTop || 0) * dpr);
  const availW = Math.round((scr.availWidth || window.innerWidth || 0) * dpr);
  const availH = Math.round((scr.availHeight || window.innerHeight || 0) * dpr);
  const key = `${cropPx}:${availLeft}:${availTop}:${availW}:${availH}:${noSnap ? 1 : 0}`;
  if (!force && key === lastSyncedCropKey) return;
  lastSyncedCropKey = key;
  const params = new URLSearchParams();
  if (cropPx > 0) params.set('topCrop', String(cropPx));
  if (availW > 400 && availH > 300) {
    params.set('availLeft', String(availLeft));
    params.set('availTop', String(availTop));
    params.set('availW', String(availW));
    params.set('availH', String(availH));
  }
  if (noSnap) params.set('noSnap', '1');
  const url = `/__amh_window/apply-frameless?${params.toString()}`;
  void fetch(url, { method: 'POST', cache: 'no-store' }).catch(() => {
    lastSyncedCropKey = '';
  });
}

export function DesktopWindowControls({ floating = false }: DesktopWindowControlsProps) {
  const [state, setState] = useState<WindowControlState>(DEFAULT_STATE);

  useEffect(() => {
    let active = true;
    let cropTimer: number | undefined;
    void probeDesktopWindowState().then((next) => {
      if (!active) return;
      setState(next);
      if (next.supported && next.frameless) {
        cropTimer = window.setTimeout(() => {
          syncChromiumTitlebarCrop(!next.maximized, true);
        }, 140);
      }
    });
    const onStateEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ maximized?: boolean }>).detail;
      if (typeof detail?.maximized === 'boolean') {
        setState((prev) => ({ ...prev, maximized: Boolean(detail.maximized) }));
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        window.setTimeout(() => {
          setState((prev) => {
            if (prev.supported && prev.frameless) {
              syncChromiumTitlebarCrop(!prev.maximized, true);
            }
            return prev;
          });
        }, 120);
      }
    };
    window.addEventListener(WINDOW_STATE_EVENT, onStateEvent);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      if (cropTimer !== undefined) window.clearTimeout(cropTimer);
      window.removeEventListener(WINDOW_STATE_EVENT, onStateEvent);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const handleMinimize = useCallback(() => {
    void fetch('/__amh_window/minimize', { method: 'POST', cache: 'no-store' }).catch(() => {});
  }, []);

  const handleMaximize = useCallback(async () => {
    try {
      const res = await fetch('/__amh_window/maximize', { method: 'POST', cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { maximized?: boolean } | null;
        if (typeof data?.maximized === 'boolean') {
          emitWindowMaximized(Boolean(data.maximized));
        }
      }
    } catch {
      // Ignore outside EXE host
    }
  }, []);

  const handleClose = useCallback(() => {
    void fetch('/__amh_window/close', { method: 'POST', cache: 'no-store' }).catch(() => {
      window.close();
    });
  }, []);

  if (!state.supported || !state.frameless) return null;

  return (
    <div
      dir="ltr"
      data-no-drag
      className={`no-print inline-flex items-center gap-0.5 shrink-0 select-none ${
        floating
          ? 'p-0.5 rounded-lg bg-[#12161F]/92 border border-[#D4AF37]/25 shadow-lg backdrop-blur-sm'
          : 'ms-1 ps-1.5 border-s border-white/[0.1]'
      }`}
      aria-label="أزرار التحكم بالنافذة"
    >
      <button
        type="button"
        onClick={handleMinimize}
        title="تصغير النافذة إلى شريط المهام"
        aria-label="تصغير النافذة"
        className="w-8 h-7 rounded-md inline-flex items-center justify-center text-slate-300 hover:text-[#F4D87B] hover:bg-white/[0.09] active:bg-white/[0.14] transition-colors"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => void handleMaximize()}
        title={state.maximized ? 'تصغير / استعادة الحجم' : 'ملء الشاشة / تكبير النافذة'}
        aria-label={state.maximized ? 'استعادة الحجم' : 'تكبير النافذة'}
        className="w-8 h-7 rounded-md inline-flex items-center justify-center text-slate-300 hover:text-[#F4D87B] hover:bg-white/[0.09] active:bg-white/[0.14] transition-colors"
      >
        {state.maximized ? (
          <Copy className="w-3 h-3 rotate-90" />
        ) : (
          <Square className="w-3 h-3" />
        )}
      </button>
      <button
        type="button"
        onClick={handleClose}
        title="إغلاق البرنامج"
        aria-label="إغلاق البرنامج"
        className="w-8 h-7 rounded-md inline-flex items-center justify-center text-slate-300 hover:text-white hover:bg-rose-600 active:bg-rose-700 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
