import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * Interactive Top-Docked Horizontal Scroll Progress Bar (بروقراس عرضي أعلى الشاشة).
 * - Positioned at the top of the screen (full-width top edge interactive rail + sleek top capsule dock).
 * - Automatically prioritizes active item-selection screens (`[data-amh-scroll-target]`),
 *   scrollable dropdowns/modals (`capture: true` scroll listener), or the main window.
 * - Supports click/drag scrubbing on both the top edge rail and the capsule track,
 *   GPU-composited scaleX fill, live tabular percentage, and 1-tap return-to-top.
 */
export function SideScrollProgressBar() {
  const [progress, setProgress] = useState(0);
  const [scrollable, setScrollable] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [targetMode, setTargetMode] = useState<'window' | 'modal' | 'dropdown'>('window');
  const [targetLabel, setTargetLabel] = useState<string>('');

  const topEdgeRailRef = useRef<HTMLDivElement | null>(null);
  const dockRailRef = useRef<HTMLDivElement | null>(null);
  const activeDragRailRef = useRef<'edge' | 'dock' | null>(null);
  const rafRef = useRef<number | null>(null);

  // Holds the most recently scrolled inner container (e.g. item picker dropdowns/modals)
  const activeInnerElRef = useRef<HTMLElement | null>(null);
  // Currently resolved element for scrubbing / back-to-top (`null` means `window`)
  const resolvedElRef = useRef<HTMLElement | null>(null);
  const observedTargetRef = useRef<HTMLElement | null>(null);

  const isElementVisible = (el: HTMLElement): boolean => {
    if (!document.contains(el)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const resolvePriorityTarget = useCallback((): {
    el: HTMLElement | null;
    mode: 'window' | 'modal' | 'dropdown';
    label: string;
    lockedModal: boolean;
  } => {
    // 1. Explicit priority targets (e.g. Onyx Item Selection screen [data-amh-scroll-target])
    const priorityNodes = Array.from(
      document.querySelectorAll<HTMLElement>('[data-amh-scroll-target]')
    );
    for (let i = priorityNodes.length - 1; i >= 0; i -= 1) {
      const node = priorityNodes[i];
      if (isElementVisible(node)) {
        const label = node.getAttribute('data-amh-scroll-label') || 'الأصناف';
        return { el: node, mode: 'modal', label, lockedModal: true };
      }
    }

    // 2. Most recently scrolled scrollable inner container (dropdowns, modal lists, etc.)
    const inner = activeInnerElRef.current;
    if (inner && isElementVisible(inner) && inner.scrollHeight - inner.clientHeight > 12) {
      const isModal = Boolean(inner.closest('[role="dialog"], .fixed'));
      const label = inner.getAttribute('data-amh-scroll-label') || (isModal ? 'القائمة' : '');
      return { el: inner, mode: isModal ? 'modal' : 'dropdown', label, lockedModal: false };
    }

    // 3. Fallback to main document window
    return { el: null, mode: 'window', label: '', lockedModal: false };
  }, []);

  const computeScrollMetrics = useCallback(() => {
    const resolved = resolvePriorityTarget();
    resolvedElRef.current = resolved.el;
    setTargetMode(resolved.mode);
    setTargetLabel(resolved.label);

    if (resolved.el) {
      const el = resolved.el;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll <= 12) {
        setScrollable(false);
        setProgress(0);
        return;
      }
      setScrollable(true);
      const pct = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
      setProgress(pct);
      return;
    }

    const doc = document.documentElement;
    const body = document.body;
    const scrollTop = window.scrollY || doc.scrollTop || body.scrollTop || 0;
    const scrollHeight = Math.max(doc.scrollHeight, body.scrollHeight);
    const clientHeight = window.innerHeight || doc.clientHeight || 1;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);

    if (maxScroll < 64) {
      setScrollable(false);
      setProgress(0);
      return;
    }

    setScrollable(true);
    const pct = Math.min(1, Math.max(0, scrollTop / maxScroll));
    setProgress(pct);
  }, [resolvePriorityTarget]);

  useEffect(() => {
    let targetResizeObserver: ResizeObserver | null = null;

    const syncTargetObserver = () => {
      const current = resolvedElRef.current;
      if (observedTargetRef.current === current) return;
      observedTargetRef.current = current;
      if (targetResizeObserver) {
        targetResizeObserver.disconnect();
        targetResizeObserver = null;
      }
      if (current && typeof ResizeObserver !== 'undefined') {
        targetResizeObserver = new ResizeObserver(scheduleUpdate);
        targetResizeObserver.observe(current);
        if (current.firstElementChild) {
          targetResizeObserver.observe(current.firstElementChild);
        }
      }
    };

    const scheduleUpdate = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        computeScrollMetrics();
        syncTargetObserver();
      });
    };

    const handleCaptureScroll = (e: Event) => {
      const rawTarget = e.target;
      if (rawTarget === document || rawTarget === window) {
        activeInnerElRef.current = null;
      } else if (rawTarget instanceof HTMLElement) {
        const canScrollY = rawTarget.scrollHeight - rawTarget.clientHeight > 12;
        if (canScrollY && isElementVisible(rawTarget)) {
          activeInnerElRef.current = rawTarget;
        }
      }
      scheduleUpdate();
    };

    computeScrollMetrics();
    syncTargetObserver();

    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    document.addEventListener('scroll', handleCaptureScroll, { capture: true, passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });

    const bodyResizeObserver = new ResizeObserver(scheduleUpdate);
    bodyResizeObserver.observe(document.body);

    const mutationObserver = new MutationObserver(scheduleUpdate);
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });

    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      document.removeEventListener('scroll', handleCaptureScroll, { capture: true });
      window.removeEventListener('resize', scheduleUpdate);
      bodyResizeObserver.disconnect();
      mutationObserver.disconnect();
      if (targetResizeObserver) targetResizeObserver.disconnect();
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [computeScrollMetrics]);

  const scrollToClientX = useCallback(
    (clientX: number, railSource: 'edge' | 'dock', smooth = false) => {
      const rail = railSource === 'edge' ? topEdgeRailRef.current : dockRailRef.current;
      if (!rail) return;
      const rect = rail.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));

      const targetEl = resolvedElRef.current;
      if (targetEl && document.contains(targetEl)) {
        const maxScroll = Math.max(0, targetEl.scrollHeight - targetEl.clientHeight);
        targetEl.scrollTo({
          top: Math.round(ratio * maxScroll),
          behavior: smooth ? 'smooth' : 'auto',
        });
        return;
      }

      const doc = document.documentElement;
      const maxScroll = Math.max(
        0,
        Math.max(doc.scrollHeight, document.body.scrollHeight) - window.innerHeight
      );
      window.scrollTo({
        top: Math.round(ratio * maxScroll),
        behavior: smooth ? 'smooth' : 'auto',
      });
    },
    []
  );

  const handleBackToTop = () => {
    const targetEl = resolvedElRef.current;
    if (targetEl && document.contains(targetEl)) {
      targetEl.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const makePointerHandlers = (source: 'edge' | 'dock') => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      activeDragRailRef.current = source;
      setIsDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      scrollToClientX(e.clientX, source, false);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (activeDragRailRef.current !== source) return;
      scrollToClientX(e.clientX, source, false);
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (activeDragRailRef.current !== source) return;
      activeDragRailRef.current = null;
      setIsDragging(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    },
  });

  if (!scrollable) return null;

  const percent = Math.round(progress * 100);
  const showBackToTop = progress > 0.08;
  const edgeHandlers = makePointerHandlers('edge');
  const dockHandlers = makePointerHandlers('dock');

  return (
    <div
      dir="ltr"
      className="no-print hidden lg:block fixed top-0 left-0 right-0 z-[95] select-none pointer-events-none"
      aria-label={`مؤشر تقدم التمرير ${percent}%`}
    >
      {/* Full-Width Interactive Top Edge Horizontal Progress Rail */}
      <div
        ref={topEdgeRailRef}
        role="slider"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="شريط تقدم التمرير العرضي أعلى الشاشة"
        {...edgeHandlers}
        onPointerCancel={edgeHandlers.onPointerUp}
        title={`التقدم: ${percent}% — اضغط أو اسحب للانتقال السريع`}
        className="pointer-events-auto relative w-full h-[6px] hover:h-[9px] transition-[height] duration-150 cursor-pointer touch-none group amh-top-edge-rail"
      >
        <div className="amh-scroll-rail relative w-full h-full overflow-hidden">
          <div
            className="amh-scroll-fill-h absolute inset-y-0 left-0 w-full origin-left will-change-transform"
            style={{ transform: `scaleX(${Math.max(0.015, progress)})` }}
          />
        </div>
        <div
          className="absolute top-1/2 -translate-y-1/2 pointer-events-none will-change-transform"
          style={{
            left: `${Math.min(99.2, Math.max(0.8, progress * 100))}%`,
            transform: 'translate(-50%, -50%)',
          }}
        >
          <div
            className={`amh-scroll-thumb rounded-full transition-transform duration-150 ${
              isDragging ? 'w-3.5 h-3.5 scale-110' : 'w-2.5 h-2.5 group-hover:scale-125'
            }`}
          />
        </div>
      </div>

      {/* Top-Floating Compact Capsule Dock (below top bar on pages, top-center above modals) */}
      <div
        className={`fixed pointer-events-none transition-all duration-150 ${
          targetMode === 'modal'
            ? 'top-[10px] left-1/2 -translate-x-1/2'
            : 'top-[62px] lg:top-[84px] left-3'
        }`}
      >
        <div className="amh-hscroll-dock pointer-events-auto flex items-center gap-2 px-2.5 py-1 rounded-xl border w-48 sm:w-56">
          {showBackToTop && (
            <button
              type="button"
              onClick={handleBackToTop}
              title="العودة إلى أعلى القائمة"
              aria-label="العودة إلى أعلى القائمة"
              className="amh-scroll-top-btn w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-transform active:scale-95"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
          )}

          {targetLabel && (
            <span
              dir="rtl"
              className="text-[10px] font-bold opacity-85 whitespace-nowrap shrink-0"
            >
              {targetLabel}
            </span>
          )}

          {/* Capsule Horizontal Slider Track */}
          <div
            ref={dockRailRef}
            role="slider"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="شريط التمرير العرضي العلوي"
            {...dockHandlers}
            onPointerCancel={dockHandlers.onPointerUp}
            title={`التقدم: ${percent}% — اسحب أو اضغط للانتقال السريع`}
            className="relative flex-1 h-4 flex items-center cursor-pointer touch-none group"
          >
            <div className="amh-scroll-rail relative w-full h-[5px] rounded-full overflow-hidden">
              <div
                className="amh-scroll-fill-h absolute inset-y-0 left-0 w-full origin-left rounded-full will-change-transform"
                style={{ transform: `scaleX(${Math.max(0.03, progress)})` }}
              />
            </div>

            <div
              className="absolute top-1/2 -translate-y-1/2 pointer-events-none will-change-transform"
              style={{
                left: `${Math.min(97, Math.max(3, progress * 100))}%`,
                transform: 'translate(-50%, -50%)',
              }}
            >
              <div
                className={`amh-scroll-thumb rounded-full transition-transform duration-150 ${
                  isDragging ? 'w-3 h-3 scale-110' : 'w-2.5 h-2.5 group-hover:scale-110'
                }`}
              />
            </div>
          </div>

          <span
            className="amh-scroll-percent font-mono-num text-[11px] font-extrabold tabular-nums shrink-0 min-w-[32px] text-right"
            dir="ltr"
          >
            {percent}%
          </span>
        </div>
      </div>
    </div>
  );
}
