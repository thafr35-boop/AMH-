import { useEffect, useMemo, useRef, useState } from 'react';

export interface VirtualWindowResult {
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  totalHeightPx: number;
}

/**
 * Zero-dependency lightweight virtual windowing hook designed for 50,000+ rows
 * inside RTL tables and scrollable card lists without breaking sticky headers or layout.
 */
export function useVirtualWindow(params: {
  itemCount: number;
  estimatedRowHeight: number;
  overscan?: number;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
}): VirtualWindowResult {
  const { itemCount, estimatedRowHeight, overscan = 12, scrollContainerRef } = params;
  const [scrollState, setScrollState] = useState<{ scrollTop: number; viewportHeight: number }>({
    scrollTop: 0,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight || 800 : 800,
  });
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const target = scrollContainerRef?.current;
    const readState = () => {
      if (target) {
        setScrollState({
          scrollTop: target.scrollTop || 0,
          viewportHeight: target.clientHeight || 800,
        });
      } else if (typeof window !== 'undefined') {
        setScrollState({
          scrollTop: window.scrollY || 0,
          viewportHeight: window.innerHeight || 800,
        });
      }
    };

    const scheduleRead = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        readState();
      });
    };

    readState();

    const scrollEl: EventTarget | null = target || (typeof window !== 'undefined' ? window : null);
    scrollEl?.addEventListener('scroll', scheduleRead, { passive: true });
    window.addEventListener('resize', scheduleRead, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (target && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleRead);
      resizeObserver.observe(target);
    }

    return () => {
      scrollEl?.removeEventListener('scroll', scheduleRead);
      window.removeEventListener('resize', scheduleRead);
      resizeObserver?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scrollContainerRef, itemCount]);

  return useMemo(() => {
    if (itemCount <= 0) {
      return {
        startIndex: 0,
        endIndex: 0,
        topSpacerPx: 0,
        bottomSpacerPx: 0,
        totalHeightPx: 0,
      };
    }
    const rowH = Math.max(24, estimatedRowHeight);
    const totalHeightPx = itemCount * rowH;
    // If container holds fewer than 80 items, mount all directly for zero-flicker printing/search.
    if (itemCount <= 80) {
      return {
        startIndex: 0,
        endIndex: itemCount,
        topSpacerPx: 0,
        bottomSpacerPx: 0,
        totalHeightPx,
      };
    }
    const rawStart = Math.floor(scrollState.scrollTop / rowH) - overscan;
    const rawEnd = Math.ceil((scrollState.scrollTop + scrollState.viewportHeight) / rowH) + overscan;
    const startIndex = Math.max(0, Math.min(itemCount - 1, rawStart));
    const endIndex = Math.max(startIndex + 1, Math.min(itemCount, rawEnd));
    return {
      startIndex,
      endIndex,
      topSpacerPx: startIndex * rowH,
      bottomSpacerPx: Math.max(0, (itemCount - endIndex) * rowH),
      totalHeightPx,
    };
  }, [itemCount, estimatedRowHeight, overscan, scrollState.scrollTop, scrollState.viewportHeight]);
}

export function VirtualTableSpacerRow({
  heightPx,
  colSpan,
}: {
  heightPx: number;
  colSpan: number;
}) {
  if (heightPx <= 0) return null;
  return (
    <tr aria-hidden="true" className="pointer-events-none border-0">
      <td colSpan={colSpan} style={{ height: `${Math.round(heightPx)}px`, padding: 0, border: 0 }} />
    </tr>
  );
}
