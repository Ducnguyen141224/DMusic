export type MiniCorner = "br" | "bl" | "tr" | "tl";

export interface MiniBoundsInput {
  viewportWidth: number;
  viewportHeight: number;
  width: number;
  height: number;
  safeTop: number;
  safeBottom: number;
  isNarrow: boolean;
}

export function miniSafeInsets(input: MiniBoundsInput) {
  const dragMarginX = input.isNarrow ? 10 : 12;
  const snapMarginX = input.isNarrow ? 10 : 18;
  const minX = dragMarginX;
  const maxX = Math.max(minX, input.viewportWidth - input.width - dragMarginX);
  const minY = input.isNarrow ? input.safeTop + 58 : 12;
  const maxY = Math.max(
    minY,
    input.viewportHeight - input.height - (input.isNarrow ? input.safeBottom + 144 : 98),
  );
  const snapTop = input.isNarrow ? input.safeTop + 58 : 76;
  return { minX, maxX, minY, maxY, snapMarginX, snapTop };
}

export function clampMiniPosition(x: number, y: number, input: MiniBoundsInput) {
  const { minX, maxX, minY, maxY } = miniSafeInsets(input);
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

export function miniCornerPosition(corner: MiniCorner, input: MiniBoundsInput) {
  const { maxY, snapMarginX, snapTop } = miniSafeInsets(input);
  const horiz = corner.endsWith("l") ? "l" : "r";
  const vert = corner.startsWith("t") ? "t" : "b";
  const x = horiz === "l" ? snapMarginX : Math.max(snapMarginX, input.viewportWidth - input.width - snapMarginX);
  const y = vert === "t" ? snapTop : maxY;
  return clampMiniPosition(x, y, input);
}

export function pickNearestMiniCorner(
  x: number,
  y: number,
  input: MiniBoundsInput,
): MiniCorner {
  const corners: MiniCorner[] = ["tl", "tr", "bl", "br"];
  let best: MiniCorner = "br";
  let bestDist = Infinity;
  for (const c of corners) {
    const pos = miniCornerPosition(c, input);
    const dist = Math.hypot(x - pos.x, y - pos.y);
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}
