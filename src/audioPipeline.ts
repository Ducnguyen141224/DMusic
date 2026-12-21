export interface EqBands {
  bass: number;
  mid: number;
  treble: number;
}

export type MusicRoutingMode = "bypass" | "eq-cut" | "eq-limited";

export interface LimiterConfig {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
  postTrimGain: number;
}

export const EQ_FLAT_EPSILON = 0.05;

export function isEqFlat(bands: EqBands): boolean {
  return (
    Math.abs(bands.bass) < EQ_FLAT_EPSILON &&
    Math.abs(bands.mid) < EQ_FLAT_EPSILON &&
    Math.abs(bands.treble) < EQ_FLAT_EPSILON
  );
}

export function hasEqBoost(bands: EqBands): boolean {
  return (
    bands.bass > EQ_FLAT_EPSILON ||
    bands.mid > EQ_FLAT_EPSILON ||
    bands.treble > EQ_FLAT_EPSILON
  );
}

export function getMusicRoutingMode(bands: EqBands): MusicRoutingMode {
  if (isEqFlat(bands)) return "bypass";
  return hasEqBoost(bands) ? "eq-limited" : "eq-cut";
}

/**
 * Computes linear gain for YouTube Stable Volume targeting -14 LUFS.
 * Returns 1.0 (0 dB) when loudness metadata is unavailable (e.g. livestreams)
 * so quiet/unmeasured streams are never blindly boosted.
 */
export function computeStableVolumeGain(loudnessDb?: number | null): number {
  if (typeof loudnessDb !== "number" || !Number.isFinite(loudnessDb)) {
    return 1.0;
  }
  const deltaDb = -14 - loudnessDb;
  const clampedDb = Math.max(-6, Math.min(4, deltaDb));
  return Math.pow(10, clampedDb / 20);
}

export const YOUTUBE_LIMITER_CONFIG: LimiterConfig = {
  threshold: -3,
  knee: 6,
  ratio: 12,
  attack: 0.002,
  release: 0.12,
  postTrimGain: 0.82,
};

export const MUSIC_LIMITER_CONFIG: LimiterConfig = {
  threshold: -3,
  knee: 6,
  ratio: 12,
  attack: 0.002,
  release: 0.12,
  postTrimGain: 0.82,
};

export function configureLimiterNode(
  limiter: DynamicsCompressorNode,
  postTrim: GainNode,
  config: LimiterConfig,
): void {
  limiter.threshold.value = config.threshold;
  limiter.knee.value = config.knee;
  limiter.ratio.value = config.ratio;
  limiter.attack.value = config.attack;
  limiter.release.value = config.release;
  postTrim.gain.value = config.postTrimGain;
}
