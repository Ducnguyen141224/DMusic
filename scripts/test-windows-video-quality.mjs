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

test("HLS excludes expensive variants even at the same resolution", () => {
  const levels = [
    { width: 640, height: 360, frameRate: 30 },
    { width: 1280, height: 720, frameRate: 30 },
    { width: 1280, height: 720, frameRate: 60 },
    { width: 1920, height: 1080, frameRate: 60 },
  ];
  assert.equal(windowsHlsAutoLevel(levels, 720), 1);
  assert.equal(windowsHlsAutoLevel(levels, 1080), 1);
  assert.equal(windowsHlsAutoLevel([levels[0], levels[2], levels[3]], 1080), 1);
  assert.equal(windowsHlsAutoLevel(levels, 360), 0);
  assert.equal(windowsHlsAutoLevel(levels.slice(-1), 240), 0);
  assert.equal(windowsHlsAutoLevel([], 720), -1);
});

test("DASH restricts automatic track selection by height and frame rate", () => {
  assert.deepEqual(windowsDashAutoRestrictions(720), { maxHeight: 720, maxFrameRate: 30 });
});

test("Returning to DASH Auto keeps the audio track and picks the lowest available quality if needed", () => {
  const sameAudio = { id: 1, height: 720, frameRate: 30, audioId: 1, bandwidth: 2500, active: false };
  const otherAudio = { ...sameAudio, id: 2, height: 360, audioId: 2, bandwidth: 800 };
  const manual = { ...sameAudio, id: 3, height: 1080, frameRate: 60, active: true, bandwidth: 5500 };
  assert.equal(windowsDashAutoTrack([manual, otherAudio, sameAudio], 480), sameAudio);
  assert.equal(windowsDashAutoTrack([manual, otherAudio], 480), undefined);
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
