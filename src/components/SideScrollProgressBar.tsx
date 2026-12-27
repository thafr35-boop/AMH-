import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * Sleek Auto-Hiding Vertical Scroll Progress Bar (بروقرس بار عمودي أنيق ومخفي).
 * - Whisper-thin vertical rail docked along the left edge of the desktop viewport.
 * - Stays subtly hidden at rest (`opacity-0` / faint hover edge) and smoothly fades
 *   into view while scrolling, hovering, or dragging.
 * - Prioritizes active item-selection screens (`[data-amh-scroll-target]`),
 *   scrollable dropdowns/modals (`capture: true` scroll listener), or the main window.
 * - Supports click/drag vertical scrubbing, GPU-composited `scaleY` fill, live tabular
 *   percentage, and 1-tap return-to-top button on hover/drag.
 */
export function SideScrollProgressBar() {
  const [progress, setProgress] = useState(0);
  const [scrollable, setScrollable] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);
  const [targetLabel, setTargetLabel] = useState<string>('');

  const railRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const activeInnerElRef = useRef<HTMLElement | null>(null);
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
    label: string;
  } => {
    const priorityNodes = Array.from(
      document.querySelectorAll<HTMLElement>('[data-amh-scroll-target]')
    );
    for (let i = priorityNodes.length - 1; i >= 0; i -= 1) {
      const node = priorityNodes[i];
      if (isElementVisible(node)) {
        const label = node.getAttribute('data-amh-scroll-label') || 'الأصناف';
        return { el: node, label };
      }
    }

    const inner = activeInnerElRef.current;
    if (inner && isElementVisible(inner) && inner.scrollHeight - inner.clientHeight > 12) {
      const isModal = Boolean(inner.closest('[role="dialog"], .fixed'));
      const label = inner.getAttribute('data-amh-scroll-label') || (isModal ? 'القائمة' : '');
      return { el: inner, label };
    }

    return { el: null, label: '' };
  }, []);

  const computeScrollMetrics = useCallback(() => {
    const resolved = resolvePriorityTarget();
    resolvedElRef.current = resolved.el;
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
      setProgress(Math.min(1, Math.max(0, el.scrollTop / maxScroll)));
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
    setProgress(Math.min(1, Math.max(0, scrollTop / maxScroll)));
  }, [resolvePriorityTarget]);

  const pulseScrollReveal = useCallback(() => {
    setIsScrolling(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setIsScrolling(false);
      hideTimerRef.current = null;
    }, 1150);
  }, []);

  useEffect(() => {
    let targetResizeObserver: ResizeObserver | null = null;

    const scheduleUpdate = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        computeScrollMetrics();
        syncTargetObserver();
      });
    };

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

    const handleWindowScroll = () => {
      pulseScrollReveal();
      scheduleUpdate();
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
      pulseScrollReveal();
      scheduleUpdate();
    };

    computeScrollMetrics();
    syncTargetObserver();

    window.addEventListener('scroll', handleWindowScroll, { passive: true });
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
      window.removeEventListener('scroll', handleWindowScroll);
      document.removeEventListener('scroll', handleCaptureScroll, { capture: true });
      window.removeEventListener('resize', scheduleUpdate);
      bodyResizeObserver.disconnect();
      mutationObserver.disconnect();
      if (targetResizeObserver) targetResizeObserver.disconnect();
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, [computeScrollMetrics, pulseScrollReveal]);

  const scrollToClientY = useCallback((clientY: number, smooth = false) => {
    const rail = railRef.current;
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));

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
  }, []);

  const handleBackToTop = (e: React.MouseEvent) => {
    e.stopPropagation();
    const targetEl = resolvedElRef.current;
    if (targetEl && document.contains(targetEl)) {
      targetEl.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    scrollToClientY(e.clientY, false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    scrollToClientY(e.clientY, false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    pulseScrollReveal();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (!scrollable) return null;

  const percent = Math.round(progress * 100);
  const revealed = isScrolling || isHovered || isDragging;
  const showFloatingHint = isHovered || isDragging;
  const showBackToTop = progress > 0.08 && showFloatingHint;
  const thumbTopPct = Math.min(97, Math.max(3, progress * 100));

  return (
    <div
      dir="ltr"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="no-print hidden lg:flex fixed left-0 top-1/2 -translate-y-1/2 z-[95] h-[38vh] min-h-[160px] max-h-[340px] w-6 items-center justify-start pl-1.5 select-none pointer-events-auto group"
      aria-label={`مؤشر تقدم التمرير ${percent}%`}
    >
      {/* Sleek Auto-Hiding Vertical Track */}
      <div
        ref={railRef}
        role="slider"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="شريط تقدم التمرير العمودي"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title={`التقدم: ${percent}% — اسحب أو اضغط للانتقال السريع`}
        className={`relative h-full flex items-center justify-center cursor-pointer touch-none transition-all duration-300 ease-out ${
          revealed ? 'opacity-100 w-3' : 'opacity-0 w-2'
        }`}
      >
        <div
          className={`amh-scroll-rail relative h-full rounded-full overflow-hidden transition-[width,opacity] duration-200 ${
            showFloatingHint ? 'w-[5px]' : 'w-[3px]'
          }`}
        >
          <div
            className="amh-scroll-fill-v absolute inset-x-0 top-0 h-full origin-top rounded-full will-change-transform"
            style={{ transform: `scaleY(${Math.max(0.03, progress)})` }}
          />
        </div>

        {/* Minimal Glowing Vertical Pill Thumb */}
        <div
          className="absolute left-1/2 pointer-events-none will-change-transform"
          style={{
            top: `${thumbTopPct}%`,
            transform: 'translate(-50%, -50%)',
          }}
        >
          <div
            className={`amh-scroll-thumb rounded-full transition-all duration-150 ${
              isDragging
                ? 'w-2.5 h-5 scale-105'
                : showFloatingHint
                ? 'w-2 h-4'
                : 'w-1.5 h-3 opacity-90'
            }`}
          />
        </div>

        {/* Ultra-Minimal Floating Tooltip Badge (only on hover/drag) */}
        <div
          className={`absolute left-5 pointer-events-none transition-all duration-200 ${
            showFloatingHint ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-1'
          }`}
          style={{
            top: `${thumbTopPct}%`,
            transform: 'translateY(-50%)',
          }}
        >
          <div className="amh-vscroll-badge flex items-center gap-1.5 px-2 py-1 rounded-lg border whitespace-nowrap">
            <span
              className="amh-scroll-percent font-mono-num text-[10.5px] font-extrabold tabular-nums leading-none"
              dir="ltr"
            >
              {percent}%
            </span>
            {targetLabel && (
              <span dir="rtl" className="text-[10px] font-bold opacity-80 leading-none">
                {targetLabel}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Tiny 1-Tap Return-to-Top Dot (only on hover/drag when scrolled down) */}
      {showBackToTop && (
        <button
          type="button"
          onClick={handleBackToTop}
          title="العودة إلى الأعلى"
          aria-label="العودة إلى الأعلى"
          className="amh-scroll-top-btn absolute -top-7 left-1 w-5 h-5 rounded-full border flex items-center justify-center shadow-lg transition-transform hover:scale-110 active:scale-95"
        >
          <ArrowUp className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}
