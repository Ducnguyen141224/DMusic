export interface VirtualRange {
  start: number;
  end: number;
  topPad: number;
  bottomPad: number;
  totalHeight: number;
}

/**
 * Pure fixed-height virtualization range calculator.
 * Preserves exact array indices and full backing list length.
 */
export function computeVirtualRange(
  total: number,
  scrollTop: number,
  viewportHeight: number,
  itemHeight: number,
  overscan = 8,
): VirtualRange {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeItem = Math.max(1, itemHeight);
  const totalHeight = safeTotal * safeItem;
  if (safeTotal === 0) {
    return { start: 0, end: 0, topPad: 0, bottomPad: 0, totalHeight: 0 };
  }
  const safeScroll = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0);
  const safeViewport = Math.max(safeItem, Number.isFinite(viewportHeight) ? viewportHeight : 600);
  const safeOverscan = Math.max(0, Math.floor(overscan));

  const firstVisible = Math.floor(safeScroll / safeItem);
  const visibleCount = Math.ceil(safeViewport / safeItem);
  const start = Math.max(0, Math.min(safeTotal - 1, firstVisible - safeOverscan));
  const end = Math.max(start, Math.min(safeTotal, firstVisible + visibleCount + safeOverscan));

  return {
    start,
    end,
    topPad: start * safeItem,
    bottomPad: Math.max(0, (safeTotal - end) * safeItem),
    totalHeight,
  };
}
