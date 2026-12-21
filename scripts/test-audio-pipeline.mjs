import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import {
  computeStableVolumeGain,
  getMusicRoutingMode,
  hasEqBoost,
  isEqFlat,
  MUSIC_LIMITER_CONFIG,
  YOUTUBE_LIMITER_CONFIG,
} from "../src/audioPipeline.ts";

// 1. Unit tests for pure routing & Stable Volume math
assert.equal(isEqFlat({ bass: 0, mid: 0, treble: 0 }), true);
assert.equal(isEqFlat({ bass: 0.04, mid: -0.04, treble: 0 }), true);
assert.equal(isEqFlat({ bass: 0.1, mid: 0, treble: 0 }), false);

assert.equal(hasEqBoost({ bass: 0, mid: 0, treble: 0 }), false);
assert.equal(hasEqBoost({ bass: -4, mid: 0, treble: -2 }), false);
assert.equal(hasEqBoost({ bass: 7, mid: -1, treble: 2 }), true);

assert.equal(getMusicRoutingMode({ bass: 0, mid: 0, treble: 0 }), "bypass");
assert.equal(getMusicRoutingMode({ bass: -3, mid: 0, treble: -2 }), "eq-cut");
assert.equal(getMusicRoutingMode({ bass: 7, mid: -1, treble: 2 }), "eq-limited");

// Missing / non-finite loudness -> 1.0x unity (no blind kick)
assert.equal(computeStableVolumeGain(null), 1.0);
assert.equal(computeStableVolumeGain(undefined), 1.0);
assert.equal(computeStableVolumeGain(Number.NaN), 1.0);
// -14 LUFS normal -> 1.0x unity
assert.ok(Math.abs(computeStableVolumeGain(-14) - 1.0) < 1e-6);
// Quiet -20 LUFS -> capped at +4 dB (~1.58489x)
assert.ok(Math.abs(computeStableVolumeGain(-20) - Math.pow(10, 4 / 20)) < 1e-6);
// Loud -5 LUFS -> capped at -6 dB (~0.50119x)
assert.ok(Math.abs(computeStableVolumeGain(-5) - Math.pow(10, -6 / 20)) < 1e-6);

// 2. Real Chromium OfflineAudioContext DSP verification (48 kHz, 0.5 s bursts)
const browser = await chromium.launch({
  channel: process.env.DMUSIC_BROWSER || "chrome",
  headless: true,
});

try {
  const page = await browser.newPage();
  const report = await page.evaluate(
    async ({ ytLimiter, musicLimiter, ytGainQuiet, ytGainNormal, ytGainLoud, ytGainLive }) => {
      const sampleRate = 48000;
      const length = 24000; // 0.5 s

      function makeSineBuffer(ctx, freqHz, amplitude, fadeSamples = 0) {
        const buf = ctx.createBuffer(1, length, sampleRate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < length; i++) {
          const env =
            fadeSamples > 0 && i < fadeSamples
              ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples))
              : 1;
          ch[i] =
            env * amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
        }
        return buf;
      }

      function measureStats(samples, refSamples = null) {
        let maxAbs = 0;
        let maxDiff = 0;
        let steadyMaxAbs = 0;
        for (let i = 0; i < samples.length; i++) {
          const a = Math.abs(samples[i]);
          if (a > maxAbs) maxAbs = a;
          if (i >= 4800 && a > steadyMaxAbs) steadyMaxAbs = a;
          if (refSamples) {
            const d = Math.abs(samples[i] - refSamples[i]);
            if (d > maxDiff) maxDiff = d;
          }
        }
        return { maxAbs, steadyMaxAbs, maxDiff };
      }

      function applyLimiter(node, cfg) {
        node.threshold.value = cfg.threshold;
        node.knee.value = cfg.knee;
        node.ratio.value = cfg.ratio;
        node.attack.value = cfg.attack;
        node.release.value = cfg.release;
      }

      async function runMusicBypass(freqHz, amplitude) {
        const ctx = new OfflineAudioContext(1, length, sampleRate);
        const dry = makeSineBuffer(ctx, freqHz, amplitude);
        const src = ctx.createBufferSource();
        src.buffer = dry;
        const deckGain = ctx.createGain();
        deckGain.gain.value = 1;
        const bus = ctx.createGain();
        bus.gain.value = 1;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        src.connect(deckGain);
        deckGain.connect(bus);
        bus.connect(analyser);
        analyser.connect(ctx.destination);
        src.start(0);
        const rendered = await ctx.startRendering();
        return measureStats(rendered.getChannelData(0), dry.getChannelData(0));
      }

      async function runMusicEqCut(freqHz, amplitude, bands) {
        const ctx = new OfflineAudioContext(1, length, sampleRate);
        // Use a 5 ms Hann ramp so IIR shelf phase dispersion doesn't inject a synthetic t=0 step spike
        const dry = makeSineBuffer(ctx, freqHz, amplitude, 240);
        const src = ctx.createBufferSource();
        src.buffer = dry;
        const bus = ctx.createGain();
        bus.gain.value = 1;
        const bass = ctx.createBiquadFilter();
        bass.type = "lowshelf";
        bass.frequency.value = 120;
        bass.gain.value = bands.bass;
        const mid = ctx.createBiquadFilter();
        mid.type = "peaking";
        mid.frequency.value = 1200;
        mid.Q.value = 0.9;
        mid.gain.value = bands.mid;
        const treble = ctx.createBiquadFilter();
        treble.type = "highshelf";
        treble.frequency.value = 7200;
        treble.gain.value = bands.treble;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(bus);
        bus.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(analyser);
        analyser.connect(ctx.destination);
        src.start(0);
        const rendered = await ctx.startRendering();
        return measureStats(rendered.getChannelData(0));
      }

      async function runMusicEqLimited(freqHz, amplitude, bands) {
        const ctx = new OfflineAudioContext(1, length, sampleRate);
        const dry = makeSineBuffer(ctx, freqHz, amplitude);
        const src = ctx.createBufferSource();
        src.buffer = dry;
        const bus = ctx.createGain();
        bus.gain.value = 1;
        const bass = ctx.createBiquadFilter();
        bass.type = "lowshelf";
        bass.frequency.value = 120;
        bass.gain.value = bands.bass;
        const mid = ctx.createBiquadFilter();
        mid.type = "peaking";
        mid.frequency.value = 1200;
        mid.Q.value = 0.9;
        mid.gain.value = bands.mid;
        const treble = ctx.createBiquadFilter();
        treble.type = "highshelf";
        treble.frequency.value = 7200;
        treble.gain.value = bands.treble;
        const limiter = ctx.createDynamicsCompressor();
        applyLimiter(limiter, musicLimiter);
        const postTrim = ctx.createGain();
        postTrim.gain.value = musicLimiter.postTrimGain;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(bus);
        bus.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(limiter);
        limiter.connect(postTrim);
        postTrim.connect(analyser);
        analyser.connect(ctx.destination);
        src.start(0);
        const rendered = await ctx.startRendering();
        return measureStats(rendered.getChannelData(0));
      }

      async function runYoutubeBypass(freqHz, amplitude) {
        const ctx = new OfflineAudioContext(1, length, sampleRate);
        const dry = makeSineBuffer(ctx, freqHz, amplitude);
        const src = ctx.createBufferSource();
        src.buffer = dry;
        src.connect(ctx.destination);
        src.start(0);
        const rendered = await ctx.startRendering();
        return measureStats(rendered.getChannelData(0), dry.getChannelData(0));
      }

      async function runYoutubeStable(freqHz, amplitude, linearGain) {
        const ctx = new OfflineAudioContext(1, length, sampleRate);
        const dry = makeSineBuffer(ctx, freqHz, amplitude);
        const src = ctx.createBufferSource();
        src.buffer = dry;
        const gain = ctx.createGain();
        gain.gain.value = linearGain;
        const limiter = ctx.createDynamicsCompressor();
        applyLimiter(limiter, ytLimiter);
        const postTrim = ctx.createGain();
        postTrim.gain.value = ytLimiter.postTrimGain;
        src.connect(gain);
        gain.connect(limiter);
        limiter.connect(postTrim);
        postTrim.connect(ctx.destination);
        src.start(0);
        const rendered = await ctx.startRendering();
        return measureStats(rendered.getChannelData(0));
      }

      return {
        musicBypass1k: await runMusicBypass(1000, 0.98),
        musicBypass100: await runMusicBypass(100, 0.98),
        musicCut: await runMusicEqCut(1000, 0.98, { bass: -3, mid: 0, treble: -2 }),
        musicBassDeep100: await runMusicEqLimited(100, 0.95, { bass: 7, mid: -1, treble: 2 }),
        musicBassDeep1k: await runMusicEqLimited(1000, 0.95, { bass: 7, mid: -1, treble: 2 }),
        ytBypass: await runYoutubeBypass(1000, 0.98),
        ytStableQuiet: await runYoutubeStable(1000, 0.95, ytGainQuiet),
        ytStableQuietBass: await runYoutubeStable(100, 0.95, ytGainQuiet),
        ytStableNormal: await runYoutubeStable(1000, 0.95, ytGainNormal),
        ytStableLoud: await runYoutubeStable(1000, 0.95, ytGainLoud),
        ytStableLive: await runYoutubeStable(1000, 0.95, ytGainLive),
      };
    },
    {
      ytLimiter: YOUTUBE_LIMITER_CONFIG,
      musicLimiter: MUSIC_LIMITER_CONFIG,
      ytGainQuiet: computeStableVolumeGain(-20),
      ytGainNormal: computeStableVolumeGain(-14),
      ytGainLoud: computeStableVolumeGain(-8),
      ytGainLive: computeStableVolumeGain(null),
    },
  );

  console.log("Audio DSP Report:", JSON.stringify(report, null, 2));

  // Strict bit-exact bypass assertions
  assert.equal(report.musicBypass1k.maxDiff, 0, "Music bypass 1kHz must be bit-exact original");
  assert.equal(report.musicBypass100.maxDiff, 0, "Music bypass 100Hz must be bit-exact original");
  assert.equal(report.ytBypass.maxDiff, 0, "YouTube bypass must be bit-exact original");

  // EQ cut-only must never clip
  assert.ok(report.musicCut.maxAbs <= 0.985, `Music eq-cut peaked at ${report.musicCut.maxAbs}`);

  // EQ boosted (+7 dB Bass sâu) must never clip (> 1.0)
  assert.ok(report.musicBassDeep100.maxAbs <= 1.0, `Music Bass sâu 100Hz clipped at ${report.musicBassDeep100.maxAbs}`);
  assert.ok(report.musicBassDeep1k.maxAbs <= 1.0, `Music Bass sâu 1kHz clipped at ${report.musicBassDeep1k.maxAbs}`);

  // YouTube Stable Volume must never clip (> 1.0) across all loudness levels
  for (const key of ["ytStableQuiet", "ytStableQuietBass", "ytStableNormal", "ytStableLoud", "ytStableLive"]) {
    assert.ok(report[key].maxAbs <= 1.0, `${key} clipped at ${report[key].maxAbs}`);
  }

  // Normal -14 LUFS shouldn't be squashed below 0.65 steady-state
  assert.ok(
    report.ytStableNormal.steadyMaxAbs >= 0.65,
    `ytStableNormal steady volume too quiet: ${report.ytStableNormal.steadyMaxAbs}`,
  );

  console.log("PASS: test-audio-pipeline (unit + real Chromium OfflineAudioContext DSP)");
} finally {
  await browser.close();
}
