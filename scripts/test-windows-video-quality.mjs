import assert from "node:assert/strict";
import { test } from "node:test";
import {
  videoQualityOptions,
  windowsAutoVideoHeight,
  windowsDashAutoRestrictions,
  windowsDashAutoTrack,
  windowsHlsAutoLevel,
} from "../src/windowsVideoQuality.ts";

const largeStage = {
  renderedHeight: 1440,
  pixelRatio: 2,
  minimized: false,
  fullscreen: false,
  windowVisible: true,
};

test("Windows Auto budgets each presentation mode", () => {
  assert.equal(windowsAutoVideoHeight(largeStage), 720);
  assert.equal(windowsAutoVideoHeight({ ...largeStage, fullscreen: true }), 1080);
  assert.equal(windowsAutoVideoHeight({ ...largeStage, minimized: true }), 360);
  assert.equal(windowsAutoVideoHeight({ ...largeStage, windowVisible: false }), 240);
  assert.equal(windowsAutoVideoHeight({ ...largeStage, renderedHeight: 320 }), 480);
});

test("Only a sufficiently large visible live fullscreen stage raises Auto to 1440p", () => {
  const live = { ...largeStage, live: true, fullscreen: true };
  assert.equal(windowsAutoVideoHeight(live), 1440);
  assert.equal(windowsAutoVideoHeight({ ...live, renderedHeight: 2160 }), 1440);
  assert.equal(windowsAutoVideoHeight({ ...live, renderedHeight: 720, pixelRatio: 1.5 }), 1080);
  assert.equal(windowsAutoVideoHeight({ ...live, fullscreen: false }), 720);
  assert.equal(windowsAutoVideoHeight({ ...live, minimized: true }), 360);
  assert.equal(windowsAutoVideoHeight({ ...live, windowVisible: false }), 240);
  const levels = [720, 1080, 1440, 2160].map(height => ({ height }));
  assert.equal(windowsHlsAutoLevel(levels, windowsAutoVideoHeight(live)), 2);
  assert.equal(windowsHlsAutoLevel(levels.slice(0, 2), windowsAutoVideoHeight(live)), 1);
});

test("HLS caps resolution and keeps every available frame rate within that height", () => {
  const levels = [
    { width: 640, height: 360, frameRate: 30 },
    { width: 1280, height: 720, frameRate: 30 },
    { width: 1280, height: 720, frameRate: 60 },
    { width: 1920, height: 1080, frameRate: 60 },
  ];
  assert.equal(windowsHlsAutoLevel(levels, 720), 2);
  assert.equal(windowsHlsAutoLevel(levels, 1080), 3);
  assert.equal(windowsHlsAutoLevel([levels[0], levels[2], levels[3]], 1080), 2);
  assert.equal(windowsHlsAutoLevel(levels, 360), 0);
  assert.equal(windowsHlsAutoLevel(levels.slice(-1), 240), 0);
  assert.equal(windowsHlsAutoLevel([], 720), -1);
});

test("DASH restricts automatic track selection by height", () => {
  assert.deepEqual(windowsDashAutoRestrictions(720), { maxHeight: 720 });
});

test("Returning to DASH Auto keeps the audio track and picks the lowest available quality if needed", () => {
  const sameAudio = { id: 1, height: 720, frameRate: 30, audioId: 1, bandwidth: 2500, active: false };
  const otherAudio = { ...sameAudio, id: 2, height: 360, audioId: 2, bandwidth: 800 };
  const manual = { ...sameAudio, id: 3, height: 1080, frameRate: 60, active: true, bandwidth: 5500 };
  const faster = { ...sameAudio, id: 4, frameRate: 60, bandwidth: 3500 };
  assert.equal(windowsDashAutoTrack([manual, sameAudio, faster], 1080), undefined);
  assert.equal(windowsDashAutoTrack([manual, otherAudio, sameAudio], 480), sameAudio);
  assert.equal(windowsDashAutoTrack([manual, otherAudio], 480), undefined);
  assert.equal(windowsDashAutoTrack([manual, sameAudio, faster], 720), faster);
});

test("Windows quality options preserve 30 and 60 fps at the same resolution", () => {
  const tracks = [
    { id: 1, height: 1080, frameRate: 29.97, bandwidth: 5000 },
    { id: 2, height: 1080, frameRate: 30, bandwidth: 4000 },
    { id: 3, height: 1080, frameRate: 59.94, bandwidth: 8000 },
    { id: 4, height: 720, bandwidth: 2500 },
  ];
  const options = videoQualityOptions(tracks, true);
  assert.deepEqual(options.map(({ id, frameRate }) => [id, frameRate]), [
    [1, 30], [3, 60], [4, undefined],
  ]);
  assert.deepEqual(videoQualityOptions(tracks, false).map(({ id }) => id), [3, 4]);
});

test("Windows keeps alternative codecs at the same resolution and frame rate", () => {
  const avc = { id: 1, height: 1080, frameRate: 60, bandwidth: 8000, videoCodec: "avc1.64002a" };
  const vp9 = { ...avc, id: 2, bandwidth: 6000, videoCodec: "vp09.00.41.08" };
  assert.deepEqual(videoQualityOptions([avc, vp9], true).map(({ id, codec }) => [id, codec]), [
    [1, "H.264"], [2, "VP9"],
  ]);
  assert.deepEqual(videoQualityOptions([avc, vp9], false).map(({ id }) => id), [1]);
});
