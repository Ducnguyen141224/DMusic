const qualityHeights = [240, 360, 480, 720, 1080];
const autoFrameRate = 30;

export function windowsAutoVideoHeight({
  renderedHeight,
  pixelRatio,
  minimized,
  fullscreen,
  windowVisible,
}: {
  renderedHeight: number;
  pixelRatio: number;
  minimized: boolean;
  fullscreen: boolean;
  windowVisible: boolean;
}) {
  if (!windowVisible) return 240;
  const ceiling = minimized ? 360 : fullscreen ? 1080 : 720;
  if (renderedHeight < 16) return ceiling;
  const target = renderedHeight * Math.min(pixelRatio, 1.25);
  return Math.min(ceiling, qualityHeights.find((height) => height >= target) ?? ceiling);
}

export function windowsHlsAutoLevel(
  levels: ReadonlyArray<{ width: number; height: number; frameRate: number }>,
  maxHeight: number,
) {
  if (!levels.length) return -1;
  const pixelBudget = maxHeight * maxHeight * (16 / 9) * autoFrameRate;
  const firstOverBudget = levels.findIndex(({ width, height, frameRate }) =>
    height > maxHeight ||
    (width || height * (16 / 9)) * height * (frameRate || autoFrameRate) > pixelBudget,
  );
  // hls.js caps a range of level indices. Keep its first level playable
  // when the server only offers variants above the budget.
  const cap = firstOverBudget < 0 ? levels.length - 1 : Math.max(0, firstOverBudget - 1);
  const firstHighFrameRate = levels.findIndex(({ frameRate }) => frameRate > autoFrameRate);
  // Once the ladder offers HD at 30 fps, avoid paying for extra frames in Auto.
  // Keep the pixel budget as the fallback for ladders that offer HD only at 60 fps.
  if (firstHighFrameRate > 0 && firstHighFrameRate <= cap &&
      levels[firstHighFrameRate - 1].height >= 720) {
    return firstHighFrameRate - 1;
  }
  return cap;
}

export function windowsDashAutoRestrictions(maxHeight: number) {
  return { maxHeight, maxFrameRate: autoFrameRate };
}

export type VideoQualityOption = {
  id: number;
  height: number;
  bandwidth: number;
  frameRate?: number;
};

export function videoQualityOptions(
  variants: ReadonlyArray<{
    id: number;
    height?: number | null;
    bandwidth: number;
    frameRate?: number | null;
  }>,
  showFrameRates: boolean,
) {
  const options = new Map<string, VideoQualityOption>();
  for (const { id, height, bandwidth, frameRate } of variants) {
    if (!height) continue;
    const fps = showFrameRates && frameRate ? Math.round(frameRate) : undefined;
    const key = `${height}:${fps ?? 0}`;
    const previous = options.get(key);
    if (!previous || bandwidth > previous.bandwidth) {
      options.set(key, { id, height, bandwidth, frameRate: fps });
    }
  }
  return [...options.values()].sort(
    (a, b) => b.height - a.height || (a.frameRate ?? 0) - (b.frameRate ?? 0),
  );
}

export type WindowsDashTrack = {
  id: number;
  active: boolean;
  bandwidth: number;
  audioId?: number | null;
  height?: number | null;
  frameRate?: number | null;
};

export function windowsDashAutoTrack(tracks: readonly WindowsDashTrack[], maxHeight: number) {
  const active = tracks.find((track) => track.active);
  function fitsBudget(track: WindowsDashTrack) {
    return (track.height ?? 0) <= maxHeight && (track.frameRate ?? 0) <= autoFrameRate;
  }
  if (!active || fitsBudget(active)) return undefined;

  const compatible = tracks.filter((track) => track.height && track.audioId === active.audioId);
  const preferred = compatible.filter(fitsBudget).sort(
    (a, b) => (b.height ?? 0) - (a.height ?? 0) || a.bandwidth - b.bandwidth,
  );
  const target = preferred[0] ?? compatible.sort((a, b) => a.bandwidth - b.bandwidth)[0];
  if (target?.id !== active.id) return target;
}
