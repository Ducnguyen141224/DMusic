import { useEffect, useRef, useState, type ReactNode } from "react";
import { computeVirtualRange } from "../virtualList";

export function VirtualizedTrackTable({
  itemCount,
  itemHeight = 64,
  overscan = 10,
  virtualizeThreshold = 40,
  heading,
  renderRow,
}: {
  itemCount: number;
  itemHeight?: number;
  overscan?: number;
  virtualizeThreshold?: number;
  heading: ReactNode;
  renderRow: (index: number) => ReactNode;
}) {
  const tableRef = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState({ scrollTop: 0, viewportHeight: 720 });
  const shouldVirtualize = itemCount > virtualizeThreshold;

  useEffect(() => {
    if (!shouldVirtualize) return;
    const scrollEl = document.getElementById("main-content");
    if (!scrollEl) return;
    let rafId = 0;
    const measure = () => {
      rafId = 0;
      const tableEl = tableRef.current;
      if (!tableEl) return;
      const scrollRect = scrollEl.getBoundingClientRect();
      const tableRect = tableEl.getBoundingClientRect();
      // Offset inside the track table (skip ~44px heading height).
      const relTop = Math.max(0, scrollRect.top - tableRect.top - 44);
      const vh = Math.max(itemHeight * 4, scrollEl.clientHeight || window.innerHeight || 720);
      setWin((prev) =>
        Math.abs(prev.scrollTop - relTop) < itemHeight * 0.5 &&
        Math.abs(prev.viewportHeight - vh) < 8
          ? prev
          : { scrollTop: relTop, viewportHeight: vh },
      );
    };
    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(measure);
    };
    measure();
    scrollEl.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(scrollEl);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      ro?.disconnect();
    };
  }, [shouldVirtualize, itemCount, itemHeight]);

  const range = shouldVirtualize
    ? computeVirtualRange(itemCount, win.scrollTop, win.viewportHeight, itemHeight, overscan)
    : { start: 0, end: itemCount, topPad: 0, bottomPad: 0, totalHeight: itemCount * itemHeight };

  const rows: ReactNode[] = [];
  for (let i = range.start; i < range.end; i++) {
    rows.push(renderRow(i));
  }

  return (
    <div ref={tableRef} className="track-table" data-virtualized={shouldVirtualize ? "true" : "false"} data-total-rows={itemCount}>
      {heading}
      {range.topPad > 0 && <div aria-hidden="true" style={{ height: range.topPad }} />}
      {rows}
      {range.bottomPad > 0 && <div aria-hidden="true" style={{ height: range.bottomPad }} />}
    </div>
  );
}
