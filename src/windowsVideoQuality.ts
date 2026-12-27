export const WINDOWS_LIVE_MAX_HEIGHT = 1440;
const qualityHeights = [240, 360, 480, 720, 1080, WINDOWS_LIVE_MAX_HEIGHT];

export function windowsAutoVideoHeight({
  renderedHeight,
  pixelRatio,
  minimized,
  fullscreen,
  windowVisible,
  live = false,
}: {
  renderedHeight: number;
  pixelRatio: number;
  minimized: boolean;
  fullscreen: boolean;
  windowVisible: boolean;
  live?: boolean;
}) {
  if (!windowVisible) return 240;
  const fullscreenLimit = live ? WINDOWS_LIVE_MAX_HEIGHT : 1080;
  const ceiling = minimized ? 360 : fullscreen ? fullscreenLimit : 720;
  if (renderedHeight < 16) return Math.min(1080, ceiling);
  const target = renderedHeight * (live && fullscreen ? pixelRatio : Math.min(pixelRatio, 1.25));
  return Math.min(ceiling, qualityHeights.find((height) => height >= target) ?? ceiling);
}

export function windowsHlsAutoLevel(
  levels: ReadonlyArray<{ height: number }>,
  maxHeight: number,
) {
  if (!levels.length) return -1;
  const firstOverBudget = levels.findIndex(({ height }) => height > maxHeight);
  // hls.js caps a range of level indices. Keep its first level playable
  // when the server only offers variants above the budget.
  return firstOverBudget < 0 ? levels.length - 1 : Math.max(0, firstOverBudget - 1);
}

export function windowsDashAutoRestrictions(maxHeight: number) {
  return { maxHeight };
}

export type VideoQualityOption = {
  id: number;
  height: number;
  bandwidth: number;
  frameRate?: number;
  codec?: string;
};

function videoCodecLabel(codec?: string | null) {
  const profile = codec?.split(".")[0].toLowerCase();
  switch (profile) {
    case "vp9":
    case "vp09": return "VP9";
    case "avc1":
    case "avc3": return "H.264";
    case "av01": return "AV1";
    case "hvc1":
    case "hev1": return "HEVC";
  }
}

export function videoQualityOptions(
  variants: ReadonlyArray<{
    id: number;
    height?: number | null;
    bandwidth: number;
    frameRate?: number | null;
    videoCodec?: string | null;
  }>,
  showStreamDetails: boolean,
) {
  const options = new Map<string, VideoQualityOption>();
  for (const { id, height, bandwidth, frameRate, videoCodec } of variants) {
    if (!height) continue;
    const fps = showStreamDetails && frameRate ? Math.round(frameRate) : undefined;
    const codec = showStreamDetails ? videoCodecLabel(videoCodec) : undefined;
    const key = `${height}:${fps ?? 0}:${codec ?? ""}`;
    const previous = options.get(key);
    if (!previous || bandwidth > previous.bandwidth) {
      options.set(key, { id, height, bandwidth, frameRate: fps, codec });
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
  videoCodec?: string | null;
};

export function windowsDashAutoTrack(tracks: readonly WindowsDashTrack[], maxHeight: number) {
  const active = tracks.find((track) => track.active);
  if (!active || (active.height ?? 0) <= maxHeight) return undefined;

  const compatible = tracks.filter((track) => track.height && track.audioId === active.audioId);
  const preferred = compatible.filter((track) => (track.height ?? 0) <= maxHeight).sort(
    (a, b) => (b.height ?? 0) - (a.height ?? 0)
      || (b.frameRate ?? 0) - (a.frameRate ?? 0) || a.bandwidth - b.bandwidth,
  );
  const target = preferred[0] ?? compatible.sort((a, b) => a.bandwidth - b.bandwidth)[0];
  if (target?.id !== active.id) return target;
}
